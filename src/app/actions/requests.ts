"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireOnboardedUser } from "@/lib/auth";
import { normalizeRol } from "@/lib/rol";
import { formatRut, isValidRut } from "@/lib/rut";
import { computeTotals, resolveRequirements } from "@/lib/requirements";
import { bloqueado, disponibilidadSolicitud } from "@/lib/disponibilidad";
import { getOwnedRequest, markRequestPaid, withRequestNumber } from "@/lib/requests";
import { getPaymentProvider } from "@/lib/payments";
import type { FormState } from "./auth";

const newRequestSchema = z.object({
  procedure: z.enum(["INFORME_TITULO", "SANEAMIENTO"], { message: "Selecciona un trámite" }),
  regionId: z.coerce.number({ message: "Selecciona una región" }).int().positive("Selecciona una región"),
  comunaId: z.coerce.number({ message: "Selecciona una comuna" }).int().positive("Selecciona una comuna"),
  rol: z.string().trim().transform((v, ctx) => {
    const rol = normalizeRol(v);
    if (!rol) {
      ctx.addIssue({ code: "custom", message: "Formato de rol inválido, usa manzana-predio (ej. 1234-56)" });
      return z.NEVER;
    }
    return rol;
  }),
  foja: z.string().trim().max(10).optional().transform((v) => v || null),
  inscripcionNumero: z.string().trim().max(10).optional().transform((v) => v || null),
  inscripcionAnio: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const year = Number(v);
      if (!Number.isInteger(year) || year < 1850 || year > new Date().getFullYear()) {
        ctx.addIssue({ code: "custom", message: "Año inválido" });
        return z.NEVER;
      }
      return year;
    }),
  propietarioNombre: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => v || null),
  propietarioRun: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      if (!isValidRut(v)) {
        ctx.addIssue({ code: "custom", message: "RUN inválido" });
        return z.NEVER;
      }
      return formatRut(v);
    }),
});

/** Pasos 4 a 8: crea la solicitud con todos los documentos requeridos marcados. */
export async function createRequest(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireOnboardedUser();
  const parsed = newRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { procedure: code, regionId, comunaId, rol, foja, inscripcionNumero, inscripcionAnio, propietarioRun, propietarioNombre } = parsed.data;

  const comuna = await prisma.comuna.findUnique({ where: { id: comunaId } });
  if (!comuna || comuna.regionId !== regionId) return { fieldErrors: { comunaId: ["Comuna inválida"] } };

  const procedure = await prisma.procedure.findUniqueOrThrow({
    where: { code },
    include: { requirements: { include: { documentType: true } } },
  });
  const activeRows = procedure.requirements.filter((r) => r.documentType.active);
  const docIds = resolveRequirements(activeRows, regionId, comunaId);
  if (docIds.length === 0) return { error: "No hay documentos configurados para este trámite en esa comuna." };
  const docById = new Map(activeRows.map((r) => [r.documentTypeId, r.documentType]));

  // Los documentos que no se pueden obtener por internet en esta comuna quedan en la lista, pero bloqueados.
  const items = docIds.map((id, sortOrder) => ({
    documentTypeId: id,
    price: docById.get(id)?.price ?? 0,
    selected: !bloqueado(
      disponibilidadSolicitud(docById.get(id)?.code ?? "", comuna.name, { foja, inscripcionNumero, inscripcionAnio, propietarioNombre }),
    ),
    sortOrder,
  }));
  const totals = computeTotals(items, false, procedure.reportPrice);

  const request = await withRequestNumber((number) =>
    prisma.request.create({
      data: {
        number,
        userId: user.id,
        procedureId: procedure.id,
        comunaId,
        rol,
        foja,
        inscripcionNumero,
        inscripcionAnio,
        propietarioRun,
        propietarioNombre,
        ...totals,
        items: { create: items },
        events: { create: { type: "CREADA", message: "Solicitud creada." } },
      },
    }),
  );

  redirect(`/app/solicitudes/${request.id}/documentos`);
}

/** Pasos 9 a 12: guarda la selección de documentos e informe, y envía a pagar. */
export async function checkout(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireOnboardedUser();
  const requestId = String(formData.get("requestId") ?? "");
  const request = await getOwnedRequest(requestId, user.id);
  if (request.status !== "BORRADOR" && request.status !== "PENDIENTE_PAGO") {
    redirect(`/app/solicitudes/${request.id}`);
  }

  const selectedIds = new Set(formData.getAll("documents").map(String));
  const includeReport = formData.get("includeReport") === "on";
  const blocked = request.items
    .map((i) => ({ i, d: disponibilidadSolicitud(i.documentType.code, request.comuna.name, request) }))
    .filter(({ d }) => bloqueado(d));
  const blockedSelected = blocked.find(({ i }) => selectedIds.has(i.id));
  if (blockedSelected) {
    return { error: `"${blockedSelected.i.documentType.name}": ${blockedSelected.d.motivo}` };
  }
  const items = request.items.map((i) => ({ id: i.id, price: i.price, selected: selectedIds.has(i.id) }));
  if (!items.some((i) => i.selected) && !includeReport) {
    return { error: "Selecciona al menos un documento." };
  }
  const totals = computeTotals(items, includeReport, request.procedure.reportPrice);

  await prisma.$transaction([
    ...items.map((i) => prisma.requestItem.update({ where: { id: i.id }, data: { selected: i.selected } })),
    prisma.request.update({
      where: { id: request.id },
      data: { includeReport, ...totals, status: "PENDIENTE_PAGO" },
    }),
  ]);

  // Todo gratuito: no pasa por la pasarela.
  if (totals.total === 0) {
    await markRequestPaid(request.id);
    redirect(`/app/solicitudes/${request.id}?confirmada=1`);
  }

  const provider = getPaymentProvider();
  const payment = await prisma.payment.create({
    data: { requestId: request.id, provider: provider.name, amount: totals.total },
  });
  const { redirectUrl, externalId } = await provider.createCheckout({
    paymentId: payment.id,
    amount: totals.total,
    description: `Solicitud #${request.number} - ${request.procedure.name}`,
    customerEmail: user.email,
  });
  await prisma.payment.update({ where: { id: payment.id }, data: { externalId } });
  redirect(redirectUrl);
}

/**
 * Elimina una solicitud del cliente. Se marca como eliminada (no se borra) para no reutilizar su número ni su
 * carpeta, y se cancela: el motor descarta sus trabajos pendientes y no toma más documentos de ella.
 */
export async function deleteRequest(formData: FormData): Promise<void> {
  const user = await requireOnboardedUser();
  const request = await getOwnedRequest(String(formData.get("requestId") ?? ""), user.id);

  await prisma.$transaction([
    prisma.request.update({ where: { id: request.id }, data: { deletedAt: new Date(), status: "CANCELADA" } }),
    prisma.job.updateMany({
      where: { requestId: request.id, status: { in: ["PENDIENTE", "EN_CURSO"] } },
      data: { status: "LISTO", lockedAt: null, lastError: "Solicitud eliminada por el cliente" },
    }),
    prisma.requestEvent.create({
      data: { requestId: request.id, type: "ELIMINADA", message: "Solicitud eliminada por el cliente." },
    }),
  ]);

  revalidatePath("/app");
  redirect("/app");
}

const inscripcionSchema = newRequestSchema.pick({ foja: true, inscripcionNumero: true, inscripcionAnio: true, propietarioNombre: true });

/** Completa la inscripción (o el nombre del propietario) de una solicitud aún sin pagar y desbloquea sus documentos. */
export async function updateInscripcion(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireOnboardedUser();
  const request = await getOwnedRequest(String(formData.get("requestId") ?? ""), user.id);
  if (request.status !== "BORRADOR" && request.status !== "PENDIENTE_PAGO") redirect(`/app/solicitudes/${request.id}`);
  const parsed = inscripcionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const datos = parsed.data;
  const partial = [datos.foja, datos.inscripcionNumero, datos.inscripcionAnio].filter(Boolean).length;
  if (partial > 0 && partial < 3) return { error: "Completa la foja, el número y el año, o deja los tres vacíos." };
  if (partial === 0 && !datos.propietarioNombre) return { error: "Ingresa la foja, número y año, o el nombre del propietario." };

  const before = request.items.filter((i) => bloqueado(disponibilidadSolicitud(i.documentType.code, request.comuna.name, request)));
  const unlocked = before.filter((i) => !bloqueado(disponibilidadSolicitud(i.documentType.code, request.comuna.name, datos)));
  await prisma.$transaction([
    prisma.request.update({ where: { id: request.id }, data: datos }),
    prisma.requestItem.updateMany({ where: { id: { in: unlocked.map((i) => i.id) } }, data: { selected: true } }),
  ]);
  revalidatePath(`/app/solicitudes/${request.id}/documentos`);
  return undefined;
}

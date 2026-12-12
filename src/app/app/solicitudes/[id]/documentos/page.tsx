import { redirect } from "next/navigation";
import { requireOnboardedUser } from "@/lib/auth";
import { getOwnedRequest } from "@/lib/requests";
import { Steps } from "@/components/Steps";
import { bloqueado, disponibilidadSolicitud, faltanDatos } from "@/lib/disponibilidad";
import { InscripcionForm } from "./InscripcionForm";
import { DocumentSelection } from "./DocumentSelection";

export default async function DocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireOnboardedUser();
  const request = await getOwnedRequest(id, user.id);
  if (request.status !== "BORRADOR" && request.status !== "PENDIENTE_PAGO") redirect(`/app/solicitudes/${id}`);

  return (
    <>
      <Steps current={1} />
      <h1 className="title">Documentos requeridos</h1>
      <p className="mt-2 text-slate-600">
        {request.procedure.name} · Rol {request.rol}, {request.comuna.name}, {request.comuna.region.name}
      </p>
      {request.items.some((i) => faltanDatos(disponibilidadSolicitud(i.documentType.code, request.comuna.name, request))) && (
        <InscripcionForm requestId={request.id} />
      )}
      <DocumentSelection
        // Al completar la inscripción cambian los bloqueados: se rearma la selección con los recién desbloqueados.
        key={[request.foja, request.inscripcionNumero, request.inscripcionAnio, request.propietarioNombre].join("|")}
        requestId={request.id}
        items={request.items.map((i) => {
          const d = disponibilidadSolicitud(i.documentType.code, request.comuna.name, request);
          return {
            id: i.id,
            name: i.documentType.name,
            description: i.documentType.description,
            issuer: i.documentType.issuer,
            price: i.price,
            selected: i.selected,
            blocked: bloqueado(d) ? d.motivo : null,
          };
        })}
        report={{ name: request.procedure.reportName, price: request.procedure.reportPrice, included: request.includeReport }}
      />
    </>
  );
}

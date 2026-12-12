"use client";

import { useActionState } from "react";
import { updateInscripcion } from "@/app/actions/requests";
import { Field, FormError, SubmitButton } from "@/components/ui";

/** Completa la foja, número y año (o el nombre del propietario) para desbloquear los documentos del Conservador. */
export function InscripcionForm({ requestId }: { requestId: string }) {
  const [state, action] = useActionState(updateInscripcion, undefined);
  const e = state?.fieldErrors;
  return (
    <form action={action} className="card mt-6 grid gap-4 sm:grid-cols-3">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="sm:col-span-3">
        <h2 className="font-semibold text-brand-900">Datos de la inscripción en el Conservador</h2>
        <p className="mt-1 text-sm text-slate-600">
          Los documentos del Conservador se piden con la foja, número y año de la inscripción de dominio (están en la
          escritura o en una copia de dominio anterior). En las comunas del Conservador de Santiago también sirve el
          nombre o razón social del propietario: con él la buscamos nosotros.
        </p>
      </div>
      <Field label="Foja" name="foja" placeholder="12345" error={e?.foja} />
      <Field label="Número" name="inscripcionNumero" placeholder="6789" error={e?.inscripcionNumero} />
      <Field label="Año" name="inscripcionAnio" placeholder="2015" inputMode="numeric" error={e?.inscripcionAnio} />
      <div className="sm:col-span-3">
        <Field label="Nombre o razón social del propietario" name="propietarioNombre" placeholder="Juan Pérez Soto" error={e?.propietarioNombre} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-3">
        <FormError message={state?.error} />
        <SubmitButton>Desbloquear documentos</SubmitButton>
      </div>
    </form>
  );
}

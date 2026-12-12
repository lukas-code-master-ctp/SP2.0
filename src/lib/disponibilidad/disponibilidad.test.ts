import { describe, expect, it } from "vitest";
import { REGIONES } from "../../../prisma/data/chile";
import { DOCUMENTOS } from "../../../prisma/data/catalogo";
import { CONSERVADORES } from "./conservadores";
import { MUNICIPAL } from "./municipal";
import { bloqueado, disponibilidad } from ".";

const COMUNAS = REGIONES.flatMap((r) => r.comunas);

describe("disponibilidad", () => {
  it("cada comuna del catálogo tiene al menos un conservador", () => {
    const cubiertas = new Set(CONSERVADORES.flatMap((c) => c.comunas));
    expect(COMUNAS.filter((c) => !cubiertas.has(c))).toEqual([]);
  });

  it("los datos solo nombran comunas del catálogo", () => {
    const todas = new Set(COMUNAS);
    expect(CONSERVADORES.flatMap((c) => c.comunas).filter((c) => !todas.has(c))).toEqual([]);
    expect(Object.keys(MUNICIPAL).filter((c) => !todas.has(c))).toEqual([]);
  });

  it("todo documento del catálogo tiene regla", () => {
    for (const d of DOCUMENTOS) {
      expect(disponibilidad(d.code, "Las Condes").motivo).not.toBe("Documento sin regla de disponibilidad.");
    }
  });

  it("Las Condes: se puede pedir todo", () => {
    expect(DOCUMENTOS.filter((d) => bloqueado(disponibilidad(d.code, "Las Condes"))).map((d) => d.code)).toEqual([]);
  });

  it("solo hay dos estados", () => {
    for (const comuna of COMUNAS) {
      for (const d of DOCUMENTOS) expect(["DISPONIBLE", "NO_DISPONIBLE"]).toContain(disponibilidad(d.code, comuna).estado);
    }
  });

  it("los emisores nacionales están disponibles en todas partes", () => {
    for (const comuna of ["Putre", "Isla de Pascua", "Cabo de Hornos"]) {
      expect(disponibilidad("DEUDA_CONTRIBUCIONES", comuna).estado).toBe("DISPONIBLE");
      expect(disponibilidad("MATRIMONIO", comuna).estado).toBe("DISPONIBLE");
    }
  });

  it("el conservador que recibe pedidos por correo queda disponible", () => {
    expect(disponibilidad("DOMINIO_VIGENTE", "Yungay").estado).toBe("DISPONIBLE");
  });

  it("bloquea el conservador sin canal digital", () => {
    const d = disponibilidad("DOMINIO_VIGENTE", "Isla de Pascua");
    expect(d.estado).toBe("NO_DISPONIBLE");
    expect(bloqueado(d)).toBe(true);
  });

  it("SERVIU no cubre la Antártica", () => {
    expect(disponibilidad("NO_EXPROPIACION_SERVIU", "Antártica").estado).toBe("NO_DISPONIBLE");
    expect(disponibilidad("NO_EXPROPIACION_SERVIU", "Marchigüe").estado).toBe("DISPONIBLE");
  });

  it("ignora tildes y mayúsculas en la comuna", () => {
    expect(disponibilidad("GP_30", "NUNOA")).toEqual(disponibilidad("GP_30", "Ñuñoa"));
  });
});

import { disponibilidadSolicitud, faltanDatos } from "./index";

describe("documentos del Conservador según los datos de la solicitud", () => {
  const vacio = { foja: null, inscripcionNumero: null, inscripcionAnio: null, propietarioNombre: null };

  it("bloquea el dominio vigente sin foja ni nombre, con aviso para completarlos", () => {
    const d = disponibilidadSolicitud("DOMINIO_VIGENTE", "Las Condes", vacio);
    expect(d.estado).toBe("NO_DISPONIBLE");
    expect(faltanDatos(d)).toBe(true);
  });

  it("lo desbloquea con la foja completa, o con el nombre en el Conservador de Santiago", () => {
    const conFoja = { ...vacio, foja: "123", inscripcionNumero: "456", inscripcionAnio: 2010 };
    expect(disponibilidadSolicitud("GP_30", "Las Condes", conFoja).estado).toBe("DISPONIBLE");
    expect(disponibilidadSolicitud("GP_30", "Las Condes", { ...vacio, propietarioNombre: "Juan Pérez" }).estado).toBe("DISPONIBLE");
  });

  it("no toca los demás documentos", () => {
    expect(disponibilidadSolicitud("AVALUO_DETALLADO", "Las Condes", vacio).estado).toBe("DISPONIBLE");
  });
});

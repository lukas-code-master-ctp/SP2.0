import { describe, expect, it } from "vitest";
import {
  caratulasFromHrefs,
  compraFromUrl,
  endOfSantiagoDay,
  estadoCompra,
  inCbrsJurisdiction,
  msUntilMorning,
  parseTotal,
  santiagoHour,
} from "./conservador-util";

describe("conservador", () => {
  it("reconoce las comunas del CBR de Santiago sin importar tildes ni mayúsculas", () => {
    expect(inCbrsJurisdiction("LAS CONDES")).toBe(true);
    expect(inCbrsJurisdiction("NUNOA")).toBe(true);
    expect(inCbrsJurisdiction("Til Til")).toBe(true);
    expect(inCbrsJurisdiction("Puente Alto")).toBe(false);
    expect(inCbrsJurisdiction("San Miguel")).toBe(false);
  });

  it("la compra vence a las 23:59 de Chile del mismo día", () => {
    // 11-dic-2026 15:00 UTC = 12:00 en Santiago (verano, UTC-3)
    expect(endOfSantiagoDay(new Date("2026-12-11T15:00:00Z")).toISOString()).toBe("2026-12-12T02:59:00.000Z");
    // 2:00 UTC del 12 = 23:00 del 11 en Santiago: sigue siendo el día 11
    expect(endOfSantiagoDay(new Date("2026-12-12T02:00:00Z")).toISOString()).toBe("2026-12-12T02:59:00.000Z");
    // invierno (UTC-4)
    expect(endOfSantiagoDay(new Date("2026-07-01T15:00:00Z")).toISOString()).toBe("2026-07-02T03:59:00.000Z");
  });

  it("calcula la hora de Chile y cuánto falta para las 8:00", () => {
    expect(santiagoHour(new Date("2026-12-11T15:00:00Z"))).toBe(12);
    // 3:00 de Chile → faltan 5 h
    expect(msUntilMorning(new Date("2026-12-11T06:00:00Z"))).toBe(5 * 3600_000);
    // 23:00 de Chile → faltan 9 h
    expect(msUntilMorning(new Date("2026-12-12T02:00:00Z"))).toBe(9 * 3600_000);
  });

  it("lee el estado de la compra", () => {
    expect(estadoCompra("Compra 11235082 Pago pendiente", true)).toBe("PENDIENTE");
    expect(estadoCompra("Compra 11235082 Expirada", false)).toBe("EXPIRADA");
    expect(estadoCompra("Compra 11235082 Pagada Carátula 1234", false)).toBe("PAGADA");
  });

  it("lee el total, el número de compra y las carátulas", () => {
    expect(parseTotal("Subtotal $4.600\nTotal $4.600")).toBe(4600);
    expect(parseTotal("Total a pagar $ 13.500")).toBe(13500);
    expect(parseTotal("sin monto")).toBeNull();
    expect(compraFromUrl("https://conservador.cl/usuario/mi-cuenta/compras/11235082")).toBe("11235082");
    expect(caratulasFromHrefs(["/usuario/mi-cuenta/caratulas/987", "/x", "/usuario/mi-cuenta/caratulas/987"])).toEqual(["987"]);
  });
});

import { candidatas, mismaDireccion } from "./conservador-util";

describe("búsqueda en el Índice", () => {
  it("compara la dirección del SII con la del Conservador", () => {
    expect(mismaDireccion("AV.APOQUINDO 4501 LC 1 SB 1/PISO 1", "AVENIDA APOQUINDO 4501 LOCAL 1")).toBe(true);
    expect(mismaDireccion("AV.APOQUINDO 4501 LC 1", "AVENIDA APOQUINDO 4511 LOCAL 1")).toBe(false);
    expect(mismaDireccion("LATADIA 4277 DP 403", "LATADIA 4277 DEPARTAMENTO 403")).toBe(true);
    expect(mismaDireccion("SIN NUMERO", "LATADIA 4277")).toBe(false);
  });

  it("descarta las ventas del propietario y las repetidas", () => {
    const base = { nombre: "X", anio: 2023, direccion: "LATADIA 4277 DEPARTAMENTO 403" };
    const filas = [
      { ...base, foja: "1", numero: "2", naturaleza: "COMPRAVENTA Comprador" },
      { ...base, foja: "1", numero: "2", naturaleza: "COMPRAVENTA Comprador" },
      { ...base, foja: "3", numero: "4", naturaleza: "COMPRAVENTA Vendedor" },
    ];
    expect(candidatas(filas, "LATADIA 4277 DP 403").map((f) => f.foja)).toEqual(["1"]);
  });
});

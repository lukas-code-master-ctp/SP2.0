// Partes sin navegador del conector del Conservador de Bienes Raíces de Santiago (conservador.cl), para probarlas.

/** Comunas de la jurisdicción del CBR de Santiago, tal como las lista conservador.cl (dic. 2026). */
export const CBRS_COMUNAS = [
  "Cerrillos", "Cerro Navia", "Colina", "Conchalí", "Estación Central", "Huechuraba", "Independencia", "La Florida",
  "La Reina", "Lampa", "Las Condes", "Lo Barnechea", "Lo Prado", "Macul", "Maipú", "Ñuñoa", "Peñalolén",
  "Providencia", "Pudahuel", "Quilicura", "Quinta Normal", "Recoleta", "Renca", "Santiago", "Tiltil", "Vitacura",
];

const plain = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/gi, "").toLowerCase();

export function inCbrsJurisdiction(comuna: string): boolean {
  const c = plain(comuna);
  return CBRS_COMUNAS.some((x) => plain(x) === c);
}

const TZ = "America/Santiago";

function santiagoParts(d: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", timeZoneName: "longOffset",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(parts.timeZoneName ?? "");
  const offsetMin = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day), h: Number(parts.hour), offsetMin };
}

/** Las compras del Conservador vencen a las 23:59 (hora de Chile) del día en que se crean. */
export function endOfSantiagoDay(now: Date): Date {
  const { y, mo, d, offsetMin } = santiagoParts(now);
  return new Date(Date.UTC(y, mo - 1, d, 23, 59, 0) - offsetMin * 60_000);
}

/** Hora de Chile (0-23). Las compras nuevas se crean de día para no mandarle correos de madrugada al cliente. */
export function santiagoHour(now: Date): number {
  return santiagoParts(now).h;
}

/** Milisegundos hasta las 8:00 de Chile siguientes. */
export function msUntilMorning(now: Date): number {
  const { y, mo, d, h, offsetMin } = santiagoParts(now);
  const dayOffset = h >= 8 ? 1 : 0;
  const target = Date.UTC(y, mo - 1, d + dayOffset, 8, 0, 0) - offsetMin * 60_000;
  return Math.max(60_000, target - now.getTime());
}

export type EstadoCompra = "PENDIENTE" | "EXPIRADA" | "PAGADA";

/**
 * Estado de la compra según su página en "Mis compras". Pendiente muestra el botón "Pagar en Tesorería";
 * vencida dice "Expirada"; si no hay ni lo uno ni lo otro, la Tesorería ya acreditó el pago.
 */
export function estadoCompra(text: string, hasPayButton: boolean): EstadoCompra {
  if (hasPayButton) return "PENDIENTE";
  if (/\bExpirada\b/i.test(text)) return "EXPIRADA";
  if (/pago pendiente/i.test(text)) return "PENDIENTE";
  return "PAGADA";
}

/** "Total a pagar $4.600" → 4600. */
export function parseTotal(text: string): number | null {
  const m = /Total(?: a pagar)?\s*\$\s?([\d.]+)/i.exec(text);
  return m ? Number(m[1].replace(/\./g, "")) : null;
}

export function compraFromUrl(url: string): string | null {
  return /\/compras\/(\d+)/.exec(url)?.[1] ?? null;
}

export function caratulasFromHrefs(hrefs: string[]): string[] {
  const out = new Set<string>();
  for (const h of hrefs) {
    const m = /\/caratulas\/(\d+)/.exec(h);
    if (m) out.add(m[1]);
  }
  return [...out];
}

export type FilaIndice = { foja: string; numero: string; anio: number; nombre: string; direccion: string; naturaleza: string };

const STOP = new Set(["AV", "AVDA", "AVENIDA", "CALLE", "PASAJE", "PSJE", "PJE", "CAMINO", "LOS", "LAS", "DEL", "DE", "LA", "EL"]);
const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);

/**
 * ¿La dirección del Índice es la del rol? El SII abrevia ("AV.APOQUINDO 4501 LC 1") y el Conservador escribe
 * completo ("AVENIDA APOQUINDO 4501 LOCAL 1"): basta con el número de calle y una palabra del nombre de la calle.
 */
export function mismaDireccion(sii: string, indice: string): boolean {
  const a = words(sii);
  const numIdx = a.findIndex((w) => /^\d+$/.test(w));
  if (numIdx < 1) return false;
  const numero = a[numIdx];
  const calle = a.slice(0, numIdx).filter((w) => w.length >= 3 && !STOP.has(w));
  const b = words(indice);
  return b.includes(numero) && calle.some((w) => b.includes(w));
}

/** Inscripciones del Índice que corresponden al rol: misma dirección y el propietario no figura como vendedor. */
export function candidatas(filas: FilaIndice[], direccionSii: string): FilaIndice[] {
  const out = filas.filter((f) => mismaDireccion(direccionSii, f.direccion) && !/vendedor|tradente/i.test(f.naturaleza));
  const seen = new Set<string>();
  return out.filter((f) => {
    const k = `${f.foja}-${f.numero}-${f.anio}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

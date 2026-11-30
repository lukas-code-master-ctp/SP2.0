import { createHmac, timingSafeEqual } from "node:crypto";

// Webhook de códigos de verificación de Cardda (docs.cardda.com/docs/plh-verification-codes).
// Cardda recibe el SMS con el código 3-D Secure de cada tarjeta virtual y lo reenvía por POST JSON,
// firmado con HMAC-SHA256 (hex) de "<X-Cardda-Timestamp>.<body crudo>" usando el webhook_secret.

export const MAX_SKEW_SECONDS = 5 * 60;

export interface CarddaCodePayload {
  id: string;
  from_phone?: string | null;
  to_phone?: string | null;
  body: string;
  vendor_card_id: string | number;
  created_at: string;
}

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

export function signCardda(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function verifyCarddaSignature(opts: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowSeconds?: number;
}): SignatureCheck {
  const { secret, timestamp, signature, rawBody } = opts;
  if (!timestamp || !signature) return { ok: false, reason: "faltan headers de firma" };
  if (!/^\d+$/.test(timestamp)) return { ok: false, reason: "timestamp inválido" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return { ok: false, reason: "timestamp fuera de plazo" };
  const expected = Buffer.from(signCardda(secret, timestamp, rawBody), "hex");
  const given = Buffer.from(signature.trim().toLowerCase().replace(/^sha256=/, ""), "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "firma no coincide" };
  return { ok: true };
}

export function parseCarddaPayload(raw: string): CarddaCodePayload | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const p = data as Record<string, unknown>;
  const cardId = p.vendor_card_id;
  if (typeof p.id !== "string" && typeof p.id !== "number") return null;
  if (typeof p.body !== "string") return null;
  if (typeof cardId !== "string" && typeof cardId !== "number") return null;
  return {
    id: String(p.id),
    from_phone: typeof p.from_phone === "string" ? p.from_phone : null,
    to_phone: typeof p.to_phone === "string" ? p.to_phone : null,
    body: p.body,
    vendor_card_id: String(cardId),
    created_at: typeof p.created_at === "string" ? p.created_at : new Date().toISOString(),
  };
}

// Saca el código del SMS. Prefiere los dígitos que siguen a "código/clave/OTP"; si no, un número suelto
// de 4 a 8 dígitos que no sea un monto ($4.600) ni parte de una tarjeta (****1234).
export function extractVerificationCode(sms: string): string | null {
  const labeled = sms.match(/(?:c[oó]digo|clave|otp|pin|token)[^0-9$]{0,40}?(\d{4,8})(?!\d)/i);
  if (labeled) return labeled[1];
  const candidates = [...sms.matchAll(/(?<![\d$.,*])(\d{4,8})(?![\d.,])/g)].map((m) => m[1]);
  return candidates.find((c) => c.length === 6) ?? candidates[0] ?? null;
}

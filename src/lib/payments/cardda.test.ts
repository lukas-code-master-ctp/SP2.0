import { describe, expect, it } from "vitest";
import { extractVerificationCode, parseCarddaPayload, signCardda, verifyCarddaSignature } from "./cardda";

const secret = "whsec_prueba";
const body = JSON.stringify({ id: "msg_1", from_phone: "+56900000000", to_phone: "+56911111111", body: "Tu código es 482913", vendor_card_id: 42, created_at: "2026-11-30T12:00:00Z" });

describe("verifyCarddaSignature", () => {
  const ts = "1764504000";
  const sig = signCardda(secret, ts, body);
  it("acepta una firma válida", () => {
    expect(verifyCarddaSignature({ secret, timestamp: ts, signature: sig, rawBody: body, nowSeconds: 1764504010 })).toEqual({ ok: true });
  });
  it("rechaza si el body cambió", () => {
    expect(verifyCarddaSignature({ secret, timestamp: ts, signature: sig, rawBody: body + " ", nowSeconds: 1764504010 }).ok).toBe(false);
  });
  it("rechaza mensajes de más de 5 minutos", () => {
    expect(verifyCarddaSignature({ secret, timestamp: ts, signature: sig, rawBody: body, nowSeconds: 1764504000 + 301 }).ok).toBe(false);
  });
  it("rechaza sin headers o con firma de otro largo", () => {
    expect(verifyCarddaSignature({ secret, timestamp: null, signature: sig, rawBody: body }).ok).toBe(false);
    expect(verifyCarddaSignature({ secret, timestamp: ts, signature: "abcd", rawBody: body, nowSeconds: 1764504000 }).ok).toBe(false);
  });
});

describe("parseCarddaPayload", () => {
  it("normaliza el id de tarjeta a texto", () => {
    expect(parseCarddaPayload(body)).toMatchObject({ id: "msg_1", vendor_card_id: "42", body: "Tu código es 482913" });
  });
  it("rechaza JSON roto o sin campos", () => {
    expect(parseCarddaPayload("{")).toBeNull();
    expect(parseCarddaPayload(JSON.stringify({ id: "x" }))).toBeNull();
  });
});

describe("extractVerificationCode", () => {
  it.each([
    ["Tu código de verificación es 482913", "482913"],
    ["Clave dinámica: 7731. No la compartas.", "7731"],
    ["Compra por $4.600 en CONSERVADOR SANTIAGO con tarjeta ****1234. Código 559102", "559102"],
    ["Ingresa 830551 para confirmar tu compra de $13.500", "830551"],
    ["Hola, sin código", null],
  ])("%s", (sms, code) => {
    expect(extractVerificationCode(sms)).toBe(code);
  });
});

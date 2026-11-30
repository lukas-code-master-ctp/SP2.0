import { NextResponse } from "next/server";
import { parseCarddaPayload, verifyCarddaSignature } from "@/lib/payments/cardda";
import { saveCarddaCode } from "@/lib/payments/cardda-codes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Recibe de Cardda el SMS con el código de verificación de una tarjeta virtual. Cardda reintenta si no
// respondemos 2xx en 10 s, así que se responde rápido y los reintentos se deduplican por id.
export async function POST(req: Request) {
  const secret = process.env.CARDDA_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "webhook no configurado" }, { status: 503 });

  const rawBody = await req.text();
  const check = verifyCarddaSignature({
    secret,
    timestamp: req.headers.get("x-cardda-timestamp"),
    signature: req.headers.get("x-cardda-signature"),
    rawBody,
  });
  if (!check.ok) {
    console.warn(`[cardda] webhook rechazado: ${check.reason}`);
    return NextResponse.json({ error: "firma inválida" }, { status: 401 });
  }

  const payload = parseCarddaPayload(rawBody);
  if (!payload) return NextResponse.json({ error: "payload inválido" }, { status: 400 });

  const nuevo = await saveCarddaCode(payload);
  console.log(`[cardda] código ${nuevo ? "recibido" : "duplicado"} id=${payload.id} tarjeta=${payload.vendor_card_id}`);
  return NextResponse.json({ ok: true });
}

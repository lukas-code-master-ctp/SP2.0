import { prisma } from "@/lib/db";
import { extractVerificationCode, type CarddaCodePayload } from "./cardda";

// Guarda el código; si Cardda reintenta con el mismo id no se duplica. Devuelve false si ya existía.
export async function saveCarddaCode(p: CarddaCodePayload): Promise<boolean> {
  const sentAt = new Date(p.created_at);
  const res = await prisma.cardVerificationCode.createMany({
    data: [
      {
        id: p.id,
        vendorCardId: String(p.vendor_card_id),
        fromPhone: p.from_phone ?? null,
        toPhone: p.to_phone ?? null,
        body: p.body,
        code: extractVerificationCode(p.body),
        sentAt: Number.isNaN(sentAt.getTime()) ? new Date() : sentAt,
      },
    ],
    skipDuplicates: true,
  });
  return res.count > 0;
}

// Para el motor: después de pedir el pago, espera el primer código sin usar de la tarjeta que llegó
// desde `since`, lo marca usado (de forma atómica, por si hay dos pagos en paralelo) y lo devuelve.
export async function waitForCarddaCode(opts: {
  vendorCardId: string;
  since: Date;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<string | null> {
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  const pollMs = opts.pollMs ?? 2_000;
  while (Date.now() < deadline) {
    const rows = await prisma.cardVerificationCode.findMany({
      where: { vendorCardId: opts.vendorCardId, usedAt: null, code: { not: null }, receivedAt: { gte: opts.since } },
      orderBy: { receivedAt: "asc" },
      take: 5,
    });
    for (const row of rows) {
      const claimed = await prisma.cardVerificationCode.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 1) return row.code;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return null;
}

// Envío de correos. En desarrollo se imprimen en consola.
// Fase 2: proveedor real (Resend, SES, SendGrid) según EMAIL_PROVIDER.

export type Email = { to: string; subject: string; text: string };

export async function sendEmail(email: Email): Promise<void> {
  const provider = process.env.EMAIL_PROVIDER ?? "console";
  if (provider === "console") {
    console.log(`\n[email] Para: ${email.to}\n[email] Asunto: ${email.subject}\n${email.text}\n`);
    return;
  }
  throw new Error(`Proveedor de correo no soportado: ${provider}`);
}

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

export function requestReceivedEmail(to: string, number: number, requestId: string): Email {
  return {
    to,
    subject: `Recibimos tu solicitud #${number}`,
    text:
      `Tu pago fue confirmado y la solicitud #${number} está en proceso.\n` +
      `Te avisaremos por este medio apenas tengamos todos los documentos.\n\n` +
      `Puedes revisar el avance en ${appUrl()}/app/solicitudes/${requestId}`,
  };
}

export function requestReadyEmail(to: string, number: number, requestId: string): Email {
  return {
    to,
    subject: `Tu solicitud #${number} está lista`,
    text: `Ya puedes ver y descargar los documentos de tu solicitud en ${appUrl()}/app/solicitudes/${requestId}`,
  };
}

const clp = (n: number) => `$${n.toLocaleString("es-CL")}`;

export function issuerPaymentEmail(
  to: string,
  number: number,
  requestId: string,
  docName: string,
  amount: number | null,
  expiresAt: Date,
): Email {
  const hasta = expiresAt.toLocaleString("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" });
  return {
    to,
    subject: `Solicitud #${number}: falta pagar los derechos del Conservador`,
    text:
      `Para obtener "${docName}" el Conservador cobra sus derechos${amount ? ` (${clp(amount)})` : ""} solo con transferencia ` +
      `desde una cuenta bancaria, por el portal de la Tesorería.\n` +
      `Págalos con el botón de tu solicitud antes del ${hasta}: ${appUrl()}/app/solicitudes/${requestId}\n` +
      `Apenas se acredite el pago seguimos solos con el trámite.`,
  };
}

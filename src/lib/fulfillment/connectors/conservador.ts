import { readFile } from "node:fs/promises";
import { contextOptions } from "../browser";
import { proxyFor } from "../proxy";
import type { Connector, ConnectorContext, ConnectorResult } from "../types";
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

// Conservador de Bienes Raíces de Santiago (https://conservador.cl). Solo cobra por el portal de la Tesorería
// (pagos.tgr.cl), que acepta únicamente botones de pago de bancos: el motor arma la compra, el cliente la paga con
// el enlace de la TGR desde su solicitud y el motor vuelve cada tanto a revisar hasta descargar el documento.
// Cuenta del motor en CBRS_EMAIL / CBRS_PASSWORD (la de documentos@smartprop.io).
const BASE = "https://conservador.cl";
const TRAMITES: Record<string, { slug: string; nombre: string }> = {
  DOMINIO_VIGENTE: { slug: "copia-con-vigencia-propiedad", nombre: "Copia con vigencia" },
  GP_30: { slug: "certificado-gp", nombre: "Certificado de hipotecas y gravámenes" },
};
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Cuántos días se renueva el enlace vencido antes de dejarlo para revisión. */
const MAX_DIAS_PAGO = 7;
/** Cuántos días se espera al Conservador después del pago. */
const MAX_DIAS_EMISOR = 10;

// Una sola compra a la vez: el carro es de la cuenta y el motor corre varios trabajos en paralelo.
let lock: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.catch(() => undefined);
  return run;
}

function conservador(documentCode: keyof typeof TRAMITES): Connector {
  const tramite = TRAMITES[documentCode];
  return {
    documentCode,
    name: `Conservador de Santiago · ${tramite.nombre}`,
    timeoutMs: 8 * MIN,
    noAgent: true,
    obtain: (ctx) => serialized(() => obtain(documentCode, ctx)),
  };
}

export const conservadorDominio = conservador("DOMINIO_VIGENTE");
export const conservadorGp = conservador("GP_30");

async function obtain(documentCode: string, { property, previous, save, log }: ConnectorContext): Promise<ConnectorResult> {
  const tramite = TRAMITES[documentCode];
  if (!inCbrsJurisdiction(property.comuna)) {
    return { status: "REQUIERE_ACCION", detail: `${property.comuna} no es del Conservador de Santiago: se pide en el conservador de esa comuna.` };
  }
  const { CBRS_EMAIL, CBRS_PASSWORD } = process.env;
  if (!CBRS_EMAIL || !CBRS_PASSWORD) {
    return { status: "REQUIERE_ACCION", detail: "Faltan las credenciales del Conservador (CBRS_EMAIL y CBRS_PASSWORD)." };
  }
  const now = new Date();
  if (!previous && (!property.foja || !property.inscripcionNumero || !property.inscripcionAnio)) {
    return { status: "REQUIERE_ACCION", detail: "Falta la foja, el número o el año de la inscripción para pedirlo al Conservador." };
  }
  // Una compra nueva vence a medianoche y le manda un correo al cliente para que pague: de noche se deja para las 8:00.
  const night = santiagoHour(now) < 8 || santiagoHour(now) >= 22;
  const waitMorning = (ref: string, detail: string): ConnectorResult => ({ status: "EN_EMISOR", detail, externalRef: ref, recheckMs: msUntilMorning(now) });
  if (!previous && night) {
    return waitMorning("", "El Conservador cobra por el día: la compra se arma a las 8:00 para que alcances a pagarla.");
  }

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return { status: "REQUIERE_ACCION", detail: "Falta instalar el navegador automático (npx playwright install chromium)." };
  }
  const browser = await playwright.chromium
    .launch({
      headless: process.env.CONNECTORS_HEADLESS !== "false",
      executablePath: process.env.CHROMIUM_PATH || undefined,
      proxy: proxyFor(documentCode),
    })
    .catch(() => null);
  if (!browser) return { status: "REQUIERE_ACCION", detail: "Falta instalar el navegador automático (npx playwright install chromium)." };

  try {
    const context = await browser.newContext({ ...contextOptions(browser), acceptDownloads: true });
    const page = await context.newPage();
    const bodyText = () => page.locator("body").innerText().catch(() => "");
    const snap = async (name: string) => save(`_exploracion/cbrs-${name}.png`, await page.screenshot({ fullPage: true }).catch(() => Buffer.from("")));

    // Ingreso. El sitio usa reCAPTCHA invisible: si no deja entrar, queda para revisión.
    log("Conservador: iniciando sesión");
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator("input[type=email], input[autocomplete=username], input[name*=mail i]").first().fill(CBRS_EMAIL, { timeout: 30_000 });
    await page.locator("input[type=password]").first().fill(CBRS_PASSWORD);
    await page.locator("button[type=submit], button:has-text('Iniciar sesión'), button:has-text('Ingresar')").first().click();
    const loggedIn = await page
      .waitForFunction(() => !!localStorage.getItem("auth_cbrs_token"), null, { timeout: 45_000 })
      .then(() => true)
      .catch(() => false);
    if (!loggedIn) {
      await snap("login");
      return { status: "REQUIERE_ACCION", detail: "El Conservador no dejó iniciar sesión con la cuenta del motor (revisa la clave o el captcha)." };
    }

    let ref = previous?.externalRef || null;
    let expiredBefore = false;
    if (ref) {
      await page.goto(`${BASE}/usuario/mi-cuenta/compras/${ref}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.getByText(`Compra ${ref}`).first().waitFor({ timeout: 45_000 }).catch(() => undefined);
      await page.waitForTimeout(2_000);
      const text = await bodyText();
      const payButton = page.getByRole("button", { name: /Pagar en Tesorer/i });
      const estado = estadoCompra(text, await payButton.isVisible().catch(() => false));
      log(`Conservador: compra ${ref} ${estado.toLowerCase()}`);

      if (estado === "PENDIENTE" && previous?.paymentUrl && previous.paymentExpiresAt && previous.paymentExpiresAt > now) {
        return {
          status: "ESPERANDO_PAGO",
          detail: `Compra ${ref} en el Conservador: falta pagar los derechos con el enlace de la Tesorería.`,
          externalRef: ref,
          payment: { url: previous.paymentUrl, amount: parseTotal(text), expiresAt: previous.paymentExpiresAt },
          recheckMs: 10 * MIN,
        };
      }
      if (estado === "PAGADA") return await afterPayment(ref, previous!.since);
      // Vencida (o pendiente sin enlace guardado): se arma una compra nueva con un enlace nuevo.
      expiredBefore = estado === "EXPIRADA";
      if (previous && now.getTime() - previous.since.getTime() > MAX_DIAS_PAGO * DAY) {
        return { status: "REQUIERE_ACCION", detail: `Nadie pagó la compra del Conservador en ${MAX_DIAS_PAGO} días. Pídela de nuevo si aún la necesitas.` };
      }
      if (!property.foja || !property.inscripcionNumero || !property.inscripcionAnio) {
        return { status: "REQUIERE_ACCION", detail: "Falta la foja, el número o el año de la inscripción para pedirlo al Conservador." };
      }
      if (estado === "PENDIENTE") {
        // Sigue vigente pero no guardamos el enlace: se toma de esta misma compra.
        const url = await captureTgrUrl();
        return waitingPayment(ref, url, parseTotal(text));
      }
      if (night) return waitMorning(ref, "El enlace de pago del Conservador venció. A las 8:00 te mandamos uno nuevo.");
      ref = null;
    }

    // Compra nueva. Primero se vacía el carro por si quedó algo de un intento cortado.
    await page.goto(`${BASE}/carro`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForTimeout(3_000);
    const vaciar = page.getByRole("button", { name: /Vaciar carro/i }).first();
    if (await vaciar.isVisible().catch(() => false)) {
      await vaciar.click();
      await page.getByRole("button", { name: /Vaciar carro/i }).last().click({ timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(2_000);
    }

    log(`Conservador: pidiendo ${tramite.nombre} foja ${property.foja} n° ${property.inscripcionNumero} año ${property.inscripcionAnio}`);
    await page.goto(`${BASE}/tramites-en-linea/propiedad-hipotecas-prohibiciones/${tramite.slug}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByText("Comunas CBRS").first().click({ timeout: 45_000 });
    await page.fill("#input-fojas-2", String(property.foja));
    await page.fill("#input-numero-2", String(property.inscripcionNumero));
    await page.fill("#input-ano-2", String(property.inscripcionAnio));
    await page.getByRole("button", { name: /Agregar al carro/i }).click();
    const added = await Promise.race([
      page.getByText(/no ha sido encontrada/i).first().waitFor({ timeout: 45_000 }).then(() => "no-existe" as const),
      page.waitForURL(/\/carro/, { timeout: 45_000 }).then(() => "carro" as const),
      page.getByText(/agregad[oa] al carro/i).first().waitFor({ timeout: 45_000 }).then(() => "carro" as const),
    ]).catch(() => null);
    if (added === "no-existe") {
      return {
        status: "REQUIERE_ACCION",
        detail: `El Conservador no encuentra la inscripción foja ${property.foja} n° ${property.inscripcionNumero} año ${property.inscripcionAnio}. Revisa los datos.`,
      };
    }
    if (!added) {
      await snap("agregar");
      throw new Error("El Conservador no confirmó el trámite en el carro");
    }

    await page.goto(`${BASE}/carro`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByRole("button", { name: /^Siguiente/i }).first().click({ timeout: 45_000 });
    await page.waitForURL(/\/carro\/finalizar/, { timeout: 45_000 });
    await page.getByRole("button", { name: /Confirmar y continuar al pago/i }).click({ timeout: 45_000 });
    await page.waitForURL(/\/compras\/\d+/, { timeout: 60_000 });
    ref = compraFromUrl(page.url());
    if (!ref) throw new Error(`El Conservador no mostró el número de compra (${page.url()})`);
    await page.getByRole("button", { name: /Pagar en Tesorer/i }).waitFor({ timeout: 45_000 });
    const total = parseTotal(await bodyText());
    log(`Conservador: compra ${ref} creada${total ? ` por $${total}` : ""}${expiredBefore ? " (la anterior venció)" : ""}`);
    return waitingPayment(ref, await captureTgrUrl(), total);

    /** "Pagar en Tesorería" pide el enlace a la API y redirige a pagos.tgr.cl; se toma la URL sin cargar la TGR. */
    async function captureTgrUrl(): Promise<string> {
      const tgr = page.waitForRequest((r) => r.url().startsWith("https://pagos.tgr.cl/"), { timeout: 45_000 });
      await page.route("https://pagos.tgr.cl/**", (route) => route.abort());
      await page.getByRole("button", { name: /Pagar en Tesorer/i }).click();
      const url = (await tgr).url();
      await page.unroute("https://pagos.tgr.cl/**");
      return url;
    }

    function waitingPayment(compra: string, url: string, amount: number | null): ConnectorResult {
      return {
        status: "ESPERANDO_PAGO",
        detail: `Compra ${compra} en el Conservador: falta pagar los derechos con el enlace de la Tesorería.`,
        externalRef: compra,
        payment: { url, amount, expiresAt: endOfSantiagoDay(new Date()) },
        recheckMs: 10 * MIN,
      };
    }

    /** Pagada: el Conservador genera la carátula y, días después, sube el documento firmado. */
    async function afterPayment(compra: string, since: Date): Promise<ConnectorResult> {
      const tooLong = now.getTime() - since.getTime() > MAX_DIAS_EMISOR * DAY;
      const hrefs = await page.$$eval("a[href*='/caratulas/']", (as) => as.map((a) => a.getAttribute("href") ?? ""));
      const caratulas = caratulasFromHrefs(hrefs);
      if (!caratulas.length) {
        if (tooLong) return { status: "REQUIERE_ACCION", detail: `El Conservador no generó la carátula de la compra ${compra}.` };
        return { status: "EN_EMISOR", detail: `Pago recibido (compra ${compra}). El Conservador está generando la carátula.`, externalRef: compra, recheckMs: 30 * MIN };
      }
      const files: string[] = [];
      for (const c of caratulas) {
        await page.goto(`${BASE}/usuario/mi-cuenta/caratulas/${c}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.getByText(/Documentos electr/i).first().waitFor({ timeout: 45_000 }).catch(() => undefined);
        await page.waitForTimeout(2_000);
        const buttons = page.getByRole("button", { name: /^Descargar/i });
        const n = await buttons.count();
        for (let i = 0; i < n; i++) {
          const b = buttons.nth(i);
          if (!(await b.isEnabled().catch(() => false))) continue;
          const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), b.click()]);
          const pdf = await readFile(await download.path());
          if (pdf.subarray(0, 5).toString() !== "%PDF-") continue;
          const name = files.length ? `conservador-${documentCode.toLowerCase()}-${files.length + 1}.pdf` : `conservador-${documentCode.toLowerCase()}.pdf`;
          files.push(await save(name, pdf));
        }
      }
      if (!files.length) {
        if (tooLong) {
          await snap("caratula");
          return { status: "REQUIERE_ACCION", detail: `El Conservador aún no entrega el documento (carátula ${caratulas.join(", ")}).` };
        }
        return {
          status: "EN_EMISOR",
          detail: `Pago recibido. El Conservador está preparando el documento (carátula ${caratulas.join(", ")}).`,
          externalRef: compra,
          recheckMs: 60 * MIN,
        };
      }
      log(`Conservador: ${files.length} documento(s) descargado(s) de la carátula ${caratulas.join(", ")}`);
      return { status: "OBTENIDO", filePath: files[0], detail: `Documento firmado del Conservador (carátula ${caratulas.join(", ")}).` };
    }
  } finally {
    await browser.close();
  }
}

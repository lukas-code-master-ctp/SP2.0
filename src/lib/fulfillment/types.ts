export type PropertyRef = {
  requestNumber: number;
  rol: string; // "502-259"
  manzana: string;
  predio: string;
  comuna: string;
  region: string;
  /** Número oficial de la región (13 = Metropolitana), igual que Region.id. */
  regionId: number;
  foja: string | null;
  inscripcionNumero: string | null;
  inscripcionAnio: number | null;
  propietarioRun: string | null;
  /** Nombre o razón social del propietario: con él se busca la inscripción en el Índice del Conservador. */
  propietarioNombre?: string | null;
};

/** Trámite que quedó abierto en el emisor en un intento anterior (p. ej., una compra del Conservador). */
export type PendingExternal = {
  externalRef: string;
  paymentUrl: string | null;
  paymentExpiresAt: Date | null;
  /** Cuándo se creó el primer trámite de este documento. */
  since: Date;
};

export type ConnectorContext = {
  property: PropertyRef;
  previous?: PendingExternal | null;
  /** Guarda un archivo en la carpeta de la solicitud y devuelve su ruta relativa. */
  save: (name: string, content: Uint8Array | string) => Promise<string>;
  log: (message: string) => void;
  /** Guarda en la solicitud la inscripción encontrada (foja, número y año), para los demás documentos. */
  saveInscripcion?: (i: { foja: string; numero: string; anio: number }) => Promise<void>;
};

export type ConnectorResult =
  | { status: "OBTENIDO"; filePath: string; detail?: string }
  // Falta un dato, hay captcha o la ruta aún no está grabada: queda para revisión humana.
  | { status: "REQUIERE_ACCION"; detail: string }
  // El emisor no tiene ese registro para estos datos (p. ej., sin matrimonio inscrito): no hay nada que obtener.
  | { status: "NO_APLICA"; detail: string }
  // El emisor solo cobra por botón de pago bancario: el cliente paga con el enlace y el motor vuelve a revisar.
  | {
      status: "ESPERANDO_PAGO";
      detail: string;
      externalRef: string;
      payment: { url: string; amount: number | null; expiresAt: Date };
      recheckMs: number;
    }
  // Ya pagado: el emisor está preparando el documento.
  | { status: "EN_EMISOR"; detail: string; externalRef: string; recheckMs: number };

export type WaitingResult = Extract<ConnectorResult, { status: "ESPERANDO_PAGO" | "EN_EMISOR" }>;
export const isWaiting = (r: ConnectorResult): r is WaitingResult => r.status === "ESPERANDO_PAGO" || r.status === "EN_EMISOR";

export type Connector = {
  /** Código del DocumentType que resuelve. */
  documentCode: string;
  name: string;
  /** Tope de tiempo del intento; por defecto el del motor. Para sitios lentos (el SERVIU tarda minutos). */
  timeoutMs?: number;
  /** El agente de IA no entra como respaldo (p. ej., el Conservador: tampoco puede pagar y taparía el motivo real). */
  noAgent?: boolean;
  /** Lanza un error si falla de forma reintentable (sitio caído, timeout, respuesta inesperada). */
  obtain: (ctx: ConnectorContext) => Promise<ConnectorResult>;
};

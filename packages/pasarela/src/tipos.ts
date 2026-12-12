// Contrato de la pasarela de pago (docs/modulos/pago-web.md, sección 3). Las reglas (qué hacer
// con cada aviso, cuándo devolver) viven en `@aspire/core` (`core/tienda/pago-web.ts`); este
// paquete solo transporta y verifica firmas. Montos siempre en céntimos enteros (S/ 289.80 =
// 28980), convertidos con `aCentimos` de core: nunca un `float` de soles.

export type Proveedor = "simulador" | "izipay";

/** Solo PEN (sección 4, regla 3). */
export type Moneda = "PEN";

export interface PedidoFormulario {
  /** Número del pedido web, `PW-000001`: es el `orderId` de la pasarela. */
  orden: string;
  /** El total que guardó el pedido, en céntimos (P3: nunca un monto que mande la tienda). */
  montoCentimos: number;
  moneda: Moneda;
  /** P17: el único dato de la clienta que va a la pasarela. */
  correo: string;
}

/** Lo que la tienda necesita para mostrar el formulario incrustado. */
export interface FormularioPago {
  formToken: string;
  /** Pública por diseño (`kr-public-key`). */
  llavePublica: string;
}

/**
 * Quién firmó: la IPN de servidor a servidor (firmada con la contraseña) o la respuesta del
 * navegador que reenvía la tienda (firmada con la clave HMAC).
 */
export type OrigenAviso = "ipn" | "navegador";

/** Campos tal como llegan en el POST (`kr-answer`, `kr-hash`, `kr-hash-key`…). */
export type CamposAviso = Readonly<Record<string, unknown>>;

/** Un aviso con firma válida. Sin datos personales: ni correo, ni nombre, ni número de tarjeta. */
export interface AvisoVerificado {
  tipo: "verificado";
  /** `orderDetails.orderId`: el número del pedido. */
  orden: string;
  /** `PAID` → aprobado, `UNPAID` → rechazado. */
  estado: "aprobado" | "rechazado";
  /** `transactions[0].uuid`. */
  transaccionId: string;
  montoCentimos: number;
  moneda: string;
  /** P8: solo la marca y los 4 últimos dígitos, si vienen. */
  marcaTarjeta: string | null;
  ultimosDigitos: string | null;
}

export interface FirmaInvalida {
  tipo: "firma_invalida";
}

export type ResultadoAviso = AvisoVerificado | FirmaInvalida;

export interface PedidoDevolucion {
  /** La transacción del cobro a devolver. */
  transaccionId: string;
  montoCentimos: number;
}

export interface DevolucionPedida {
  /** Identificador de la operación de devolución en la pasarela, si lo da. */
  devolucionId: string | null;
}

export interface Pasarela {
  readonly proveedor: Proveedor;
  crearFormulario(pedido: PedidoFormulario): Promise<FormularioPago>;
  verificarAviso(campos: CamposAviso, origen: OrigenAviso): ResultadoAviso;
  devolver(pedido: PedidoDevolucion): Promise<DevolucionPedida>;
}

export type CodigoErrorPasarela =
  /** Datos de entrada que no se pueden mandar (monto, moneda, correo, orden). */
  | "pedido_invalido"
  | "red"
  | "timeout"
  /** La pasarela respondió un HTTP que no es 2xx. */
  | "http"
  /** La pasarela respondió algo que no se entiende. */
  | "respuesta_invalida"
  /** La pasarela respondió con su propio error (`status: ERROR`). */
  | "rechazada";

/**
 * Fallo al hablar con la pasarela. El mensaje nunca trae llaves, la contraseña, el `kr-answer`
 * ni el correo: se puede registrar tal cual.
 */
export class ErrorPasarela extends Error {
  override readonly name: string = "ErrorPasarela";
  readonly codigo: CodigoErrorPasarela;
  /** El worker reintenta (red, timeout, 5xx); lo demás no mejora reintentando. */
  readonly reintentable: boolean;
  readonly estadoHttp: number | null;

  constructor(
    codigo: CodigoErrorPasarela,
    mensaje: string,
    opciones: { reintentable?: boolean; estadoHttp?: number } = {},
  ) {
    super(mensaje);
    this.codigo = codigo;
    this.reintentable = opciones.reintentable ?? false;
    this.estadoHttp = opciones.estadoHttp ?? null;
  }
}

/**
 * Un aviso con firma válida que no se puede leer (JSON roto, sin transacción, o un estado que
 * no es `PAID` ni `UNPAID`). El mensaje dice qué campo falla, nunca su contenido.
 */
export class AvisoIlegible extends Error {
  override readonly name: string = "AvisoIlegible";
}

/** Error de configuración (variables de entorno). Nombra la variable, nunca su valor. */
export class ConfigPasarelaInvalida extends Error {
  override readonly name: string = "ConfigPasarelaInvalida";
}

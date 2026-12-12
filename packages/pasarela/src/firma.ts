// Firma del aviso de pago con el esquema de Izipay (REST V4, docs/modulos/pago-web.md sección 3):
// `kr-hash` = HMAC-SHA-256 en hex de la cadena `kr-answer`, tal cual llegó. La IPN se firma con
// la contraseña; la respuesta del navegador, con la clave HMAC. El simulador firma igual.
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  AvisoIlegible,
  ErrorPasarela,
  type AvisoVerificado,
  type CamposAviso,
  type OrigenAviso,
  type PedidoFormulario,
  type ResultadoAviso,
} from "./tipos";

export interface LlavesFirma {
  /** Firma la IPN (en Izipay, la contraseña de la API). */
  contrasena: string;
  /** Firma la respuesta del navegador (en Izipay, la clave HMAC-SHA-256). */
  claveHmac: string;
}

/** `kr-hash-key` que manda Izipay para cada origen. */
const LLAVE_DECLARADA: Record<OrigenAviso, string> = {
  ipn: "password",
  navegador: "sha256_hmac",
};
const ALGORITMO = "sha256_hmac";
const HEX_SHA256 = /^[0-9a-f]{64}$/i;

export function firmar(krAnswer: string, llave: string): string {
  return createHmac("sha256", llave).update(krAnswer, "utf8").digest("hex");
}

export function llaveDe(llaves: LlavesFirma, origen: OrigenAviso): string {
  return origen === "ipn" ? llaves.contrasena : llaves.claveHmac;
}

/** Comprueba `kr-hash` en tiempo constante. Cualquier duda es firma inválida. */
export function firmaValida(
  campos: CamposAviso,
  origen: OrigenAviso,
  llaves: LlavesFirma,
): boolean {
  const answer = campos["kr-answer"];
  const hash = campos["kr-hash"];
  if (typeof answer !== "string" || typeof hash !== "string" || !HEX_SHA256.test(hash)) {
    return false;
  }
  // Si declaran con qué llave o algoritmo firmaron, debe ser lo que corresponde al origen.
  const llaveDeclarada = campos["kr-hash-key"];
  if (llaveDeclarada !== undefined && llaveDeclarada !== LLAVE_DECLARADA[origen]) return false;
  const algoritmo = campos["kr-hash-algorithm"];
  if (algoritmo !== undefined && algoritmo !== ALGORITMO) return false;

  const llave = llaveDe(llaves, origen);
  if (llave === "") return false;
  const esperada = Buffer.from(firmar(answer, llave), "hex");
  const recibida = Buffer.from(hash, "hex");
  return recibida.length === esperada.length && timingSafeEqual(recibida, esperada);
}

const esquemaRespuesta = z.object({
  orderStatus: z.string(),
  orderDetails: z.object({ orderId: z.string().min(1).max(64) }),
  transactions: z
    .array(
      z.object({
        uuid: z.string().min(1).max(64),
        amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        currency: z.string().regex(/^[A-Z]{3}$/),
        transactionDetails: z
          .object({
            cardDetails: z
              .object({ effectiveBrand: z.string().nullish(), pan: z.string().nullish() })
              .nullish(),
          })
          .nullish(),
      }),
    )
    .min(1),
});

const ESTADOS: Record<string, AvisoVerificado["estado"]> = {
  PAID: "aprobado",
  UNPAID: "rechazado",
};

const MARCA = /^[A-Z0-9_ -]{1,30}$/i;

/**
 * Lee un `kr-answer` ya verificado. Zod descarta lo que no se pide (correo, nombre, documento,
 * número enmascarado): de la tarjeta solo quedan la marca y los 4 últimos dígitos (P8).
 */
export function leerRespuesta(krAnswer: string): AvisoVerificado {
  let datos: unknown;
  try {
    datos = JSON.parse(krAnswer);
  } catch {
    // El mensaje de JSON.parse cita el texto: no se usa.
    throw new AvisoIlegible("El kr-answer no es JSON.");
  }
  const r = esquemaRespuesta.safeParse(datos);
  if (!r.success) {
    const campos = [...new Set(r.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new AvisoIlegible(`El kr-answer no trae lo necesario: ${campos}.`);
  }
  const estado = ESTADOS[r.data.orderStatus];
  if (estado === undefined) {
    throw new AvisoIlegible("El kr-answer trae un orderStatus que no es PAID ni UNPAID.");
  }
  const [transaccion] = r.data.transactions as [(typeof r.data.transactions)[number]];
  const tarjeta = transaccion.transactionDetails?.cardDetails;
  const marca = tarjeta?.effectiveBrand?.trim() ?? "";
  const pan = tarjeta?.pan?.trim() ?? "";
  const ultimos = pan.slice(-4);
  return {
    tipo: "verificado",
    orden: r.data.orderDetails.orderId,
    estado,
    transaccionId: transaccion.uuid,
    montoCentimos: transaccion.amount,
    moneda: transaccion.currency,
    marcaTarjeta: MARCA.test(marca) ? marca : null,
    ultimosDigitos: /^\d{4}$/.test(ultimos) ? ultimos : null,
  };
}

/** Firma primero (regla 1); solo si es válida se lee el contenido. */
export function verificarConLlaves(
  campos: CamposAviso,
  origen: OrigenAviso,
  llaves: LlavesFirma,
): ResultadoAviso {
  if (!firmaValida(campos, origen, llaves)) return { tipo: "firma_invalida" };
  return leerRespuesta(campos["kr-answer"] as string);
}

const ORDEN = /^[A-Za-z0-9_-]{1,64}$/;
const correo = z.email();

/** Lo que se manda a la pasarela: céntimos enteros positivos, PEN, orden y correo válidos. */
export function validarPedidoFormulario(pedido: PedidoFormulario): void {
  if (!ORDEN.test(pedido.orden)) {
    throw new ErrorPasarela("pedido_invalido", "El número de orden no es válido.");
  }
  validarCentimos(pedido.montoCentimos);
  if (pedido.moneda !== "PEN") {
    throw new ErrorPasarela("pedido_invalido", "Solo se cobra en PEN.");
  }
  if (!correo.safeParse(pedido.correo).success) {
    throw new ErrorPasarela("pedido_invalido", "El correo de la clienta no es válido.");
  }
}

export function validarCentimos(montoCentimos: number): void {
  if (!Number.isSafeInteger(montoCentimos) || montoCentimos <= 0) {
    throw new ErrorPasarela(
      "pedido_invalido",
      "El monto debe ser una cantidad entera y positiva de céntimos.",
    );
  }
}

export function validarTransaccion(transaccionId: string): void {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(transaccionId)) {
    throw new ErrorPasarela("pedido_invalido", "El identificador de la transacción no es válido.");
  }
}

// Adaptador de Izipay, formulario incrustado, API REST V4 (docs/modulos/pago-web.md, sección 3;
// guía `secure.micuentaweb.pe/doc/es-PE/rest/V4.0/` y el ejemplo oficial
// `github.com/izipay-pe/Embedded-PaymentForm-NodeJS`). Solo transporte: arma el cuerpo, llama
// por HTTPS con Basic usuario:contraseña, valida la respuesta con Zod y lanza `ErrorPasarela`.
//
// Seguridad: la contraseña, la clave HMAC, el `kr-answer` y el correo nunca salen en un mensaje
// de error ni en un log. A Izipay solo va el correo de la clienta (P17).
import { z } from "zod";
import {
  validarCentimos,
  validarPedidoFormulario,
  validarTransaccion,
  verificarConLlaves,
} from "./firma";
import {
  ErrorPasarela,
  type DevolucionPedida,
  type FormularioPago,
  type Pasarela,
  type PedidoDevolucion,
  type PedidoFormulario,
} from "./tipos";

export const URL_IZIPAY_POR_DEFECTO = "https://api.micuentaweb.pe";
export const TIMEOUT_IZIPAY_MS = 15_000;
/** Una respuesta de la API pesa unos KB; más de 1 MB no es una respuesta válida. */
const LARGO_MAXIMO_RESPUESTA = 1_000_000;

export interface ConfigIzipay {
  /** `IZIPAY_USUARIO`: identificador de la tienda en el Back Office. */
  usuario: string;
  /** `IZIPAY_CLAVE`: contraseña de la API (de prueba o de producción). Firma la IPN. */
  contrasena: string;
  /** `IZIPAY_LLAVE_PUBLICA`: va a la tienda para mostrar el formulario. */
  llavePublica: string;
  /** `IZIPAY_CLAVE_HMAC`: firma la respuesta del navegador. */
  claveHmac: string;
  /** `IZIPAY_URL`, sin la barra final. */
  url: string;
  timeoutMs?: number;
  /** Para pruebas; por defecto, el `fetch` global. */
  fetch?: typeof fetch;
}

/** Respuesta común de la API V4: `status` y `answer`. */
const esquemaSobre = z.object({
  status: z.string(),
  answer: z.unknown(),
});

const esquemaErrorIzipay = z.object({
  errorCode: z.string().max(40).optional(),
});

const esquemaFormulario = z.object({ formToken: z.string().min(1) });

const esquemaTransaccion = z.object({ uuid: z.string().min(1).max(64).optional() });

function codigoSeguro(codigo: string | undefined): string {
  return codigo !== undefined && /^[A-Za-z0-9_]{1,40}$/.test(codigo) ? codigo : "sin código";
}

export function crearPasarelaIzipay(config: ConfigIzipay): Pasarela {
  const base = config.url.replace(/\/+$/, "");
  const llamarFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? TIMEOUT_IZIPAY_MS;
  const autorizacion = `Basic ${Buffer.from(`${config.usuario}:${config.contrasena}`, "utf8").toString("base64")}`;

  /** Llama a una operación de la API V4 y devuelve su `answer` si `status` es `SUCCESS`. */
  async function llamar(operacion: string, cuerpo: unknown): Promise<unknown> {
    let estado: number;
    let texto: string;
    try {
      const res = await llamarFetch(`${base}/api-payment/V4/${operacion}`, {
        method: "POST",
        headers: {
          Authorization: autorizacion,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(cuerpo),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      estado = res.status;
      texto = await res.text();
    } catch (error) {
      const nombre = error instanceof Error ? error.name : "Error";
      if (nombre === "TimeoutError" || nombre === "AbortError") {
        throw new ErrorPasarela(
          "timeout",
          `Izipay no respondió en ${String(timeoutMs)} ms (${operacion}).`,
          { reintentable: true },
        );
      }
      // Solo el código del sistema (ECONNREFUSED…): el mensaje completo puede traer la URL.
      const causa =
        error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
      const codigo = typeof causa?.code === "string" ? ` (${causa.code})` : "";
      throw new ErrorPasarela(
        "red",
        `No se pudo conectar con Izipay (${operacion}): ${nombre}${codigo}.`,
        { reintentable: true },
      );
    }

    if (estado < 200 || estado >= 300) {
      throw new ErrorPasarela("http", `Izipay respondió HTTP ${String(estado)} (${operacion}).`, {
        reintentable: estado >= 500 || estado === 429,
        estadoHttp: estado,
      });
    }
    if (texto.length > LARGO_MAXIMO_RESPUESTA) {
      throw new ErrorPasarela("respuesta_invalida", `La respuesta de Izipay es demasiado grande.`);
    }
    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch {
      throw new ErrorPasarela("respuesta_invalida", `Izipay respondió algo que no es JSON.`);
    }
    const sobre = esquemaSobre.safeParse(datos);
    if (!sobre.success) {
      throw new ErrorPasarela("respuesta_invalida", `Izipay respondió sin status ni answer.`);
    }
    if (sobre.data.status !== "SUCCESS") {
      // Solo el código de error: el mensaje de Izipay puede repetir datos del pedido.
      const error = esquemaErrorIzipay.safeParse(sobre.data.answer);
      const codigo = codigoSeguro(error.success ? error.data.errorCode : undefined);
      throw new ErrorPasarela("rechazada", `Izipay rechazó ${operacion}: ${codigo}.`);
    }
    return sobre.data.answer;
  }

  return {
    proveedor: "izipay",

    async crearFormulario(pedido: PedidoFormulario): Promise<FormularioPago> {
      validarPedidoFormulario(pedido);
      const answer = await llamar("Charge/CreatePayment", {
        amount: pedido.montoCentimos,
        currency: pedido.moneda,
        orderId: pedido.orden,
        // P17: solo el correo; ni documento, ni teléfono, ni dirección.
        customer: { email: pedido.correo },
      });
      const r = esquemaFormulario.safeParse(answer);
      if (!r.success) {
        throw new ErrorPasarela("respuesta_invalida", "Izipay no devolvió el formToken.");
      }
      return { formToken: r.data.formToken, llavePublica: config.llavePublica };
    },

    verificarAviso(campos, origen) {
      return verificarConLlaves(campos, origen, {
        contrasena: config.contrasena,
        claveHmac: config.claveHmac,
      });
    },

    // A confirmar con las credenciales de prueba (5.1d): si `CancelOrRefund` admite la devolución
    // parcial (DW-11, P15) y qué trae su respuesta. Por la guía, anula si aún no se liquidó y
    // reembolsa si ya se liquidó, por el `uuid` de la transacción.
    async devolver(pedido: PedidoDevolucion): Promise<DevolucionPedida> {
      validarTransaccion(pedido.transaccionId);
      validarCentimos(pedido.montoCentimos);
      const answer = await llamar("Transaction/CancelOrRefund", {
        uuid: pedido.transaccionId,
        amount: pedido.montoCentimos,
        currency: "PEN",
      });
      const r = esquemaTransaccion.safeParse(answer);
      return { devolucionId: r.success ? (r.data.uuid ?? null) : null };
    },
  };
}

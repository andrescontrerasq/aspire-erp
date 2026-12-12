// Simulador de la pasarela (pruebas, desarrollo y CI; docs/modulos/pago-web.md, sección 3).
// Firma sus avisos con el mismo esquema que Izipay (HMAC-SHA-256 del `kr-answer`, la IPN con la
// contraseña y el navegador con la clave HMAC), con llaves de prueba. Nunca llama a la red.
// Registra los formularios y las devoluciones pedidas para que las pruebas los comprueben.
import { randomUUID } from "node:crypto";
import {
  firmar,
  llaveDe,
  validarCentimos,
  validarPedidoFormulario,
  validarTransaccion,
  verificarConLlaves,
  type LlavesFirma,
} from "./firma";
import {
  ErrorPasarela,
  type DevolucionPedida,
  type FormularioPago,
  type OrigenAviso,
  type Pasarela,
  type PedidoDevolucion,
  type PedidoFormulario,
} from "./tipos";

/** Cómo responde: aprueba los pagos, los rechaza, o falla como un 5xx de la pasarela. */
export type ModoSimulador = "aprobar" | "rechazar" | "error_5xx";

export const LLAVES_SIMULADOR: LlavesFirma & { llavePublica: string } = {
  contrasena: "simulador-contrasena-de-prueba",
  claveHmac: "simulador-clave-hmac-de-prueba",
  llavePublica: "simulador:llave-publica-de-prueba",
};

export interface FormularioRegistrado extends PedidoFormulario {
  formToken: string;
}

export interface OpcionesAviso {
  origen: OrigenAviso;
  /** Por defecto, según el modo: `aprobar` → PAID, `rechazar` → UNPAID. */
  estado?: "PAID" | "UNPAID";
  /** Por defecto, el del último formulario de la orden. */
  montoCentimos?: number;
  moneda?: string;
  /** Por defecto, una nueva. */
  transaccionId?: string;
}

/** Los campos que recibiría el ERP: `kr-answer` y su firma. */
// Un `type` (no `interface`) para que encaje en `CamposAviso` (Record<string, unknown>).
export type AvisoSimulado = {
  "kr-answer": string;
  "kr-hash": string;
  "kr-hash-algorithm": "sha256_hmac";
  "kr-hash-key": "password" | "sha256_hmac";
  "kr-answer-type": "V4/Payment";
};

export interface Simulador {
  pasarela: Pasarela;
  formularios: readonly FormularioRegistrado[];
  devoluciones: readonly PedidoDevolucion[];
  fijarModo: (modo: ModoSimulador) => void;
  /**
   * El aviso firmado que mandaría la pasarela al pagar el formulario de `orden`. Trae el correo
   * y el nombre del titular, como el de Izipay, para probar que no se guardan (PG-14).
   */
  avisoDe: (orden: string, opciones: OpcionesAviso) => AvisoSimulado;
}

function fallo5xx(): ErrorPasarela {
  return new ErrorPasarela("http", "La pasarela respondió HTTP 503 (simulado).", {
    reintentable: true,
    estadoHttp: 503,
  });
}

/** Como una llamada real: un fallo (validación o 5xx) llega como promesa rechazada. */
function enPromesa<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function crearSimulador(modoInicial: ModoSimulador = "aprobar"): Simulador {
  let modo = modoInicial;
  const formularios: FormularioRegistrado[] = [];
  const devoluciones: PedidoDevolucion[] = [];

  const pasarela: Pasarela = {
    proveedor: "simulador",

    crearFormulario(pedido: PedidoFormulario): Promise<FormularioPago> {
      return enPromesa(() => {
        validarPedidoFormulario(pedido);
        if (modo === "error_5xx") throw fallo5xx();
        const formToken = `sim-${pedido.orden}-${String(formularios.length + 1)}`;
        formularios.push({ ...pedido, formToken });
        return { formToken, llavePublica: LLAVES_SIMULADOR.llavePublica };
      });
    },

    verificarAviso(campos, origen) {
      return verificarConLlaves(campos, origen, LLAVES_SIMULADOR);
    },

    devolver(pedido: PedidoDevolucion): Promise<DevolucionPedida> {
      return enPromesa(() => {
        validarTransaccion(pedido.transaccionId);
        validarCentimos(pedido.montoCentimos);
        if (modo === "error_5xx") throw fallo5xx();
        devoluciones.push({ ...pedido });
        return { devolucionId: `sim-dev-${String(devoluciones.length)}` };
      });
    },
  };

  function avisoDe(orden: string, opciones: OpcionesAviso): AvisoSimulado {
    const formulario = formularios.findLast((f) => f.orden === orden);
    const montoCentimos = opciones.montoCentimos ?? formulario?.montoCentimos;
    if (montoCentimos === undefined) {
      throw new Error(`El simulador no tiene un formulario de ${orden}: pasa montoCentimos.`);
    }
    const estado = opciones.estado ?? (modo === "rechazar" ? "UNPAID" : "PAID");
    const moneda = opciones.moneda ?? "PEN";
    const answer = JSON.stringify({
      shopId: "simulador",
      orderCycle: "CLOSED",
      orderStatus: estado,
      serverDate: new Date().toISOString(),
      orderDetails: {
        orderTotalAmount: montoCentimos,
        orderCurrency: moneda,
        mode: "TEST",
        orderId: orden,
      },
      customer: {
        email: formulario?.correo ?? "clienta@ejemplo.pe",
        billingDetails: { firstName: "Titular", lastName: "De Prueba" },
      },
      transactions: [
        {
          uuid: opciones.transaccionId ?? randomUUID().replaceAll("-", ""),
          amount: montoCentimos,
          currency: moneda,
          status: estado,
          detailedStatus: estado === "PAID" ? "AUTHORISED" : "REFUSED",
          transactionDetails: {
            cardDetails: {
              effectiveBrand: "VISA",
              pan: "497010XXXXXX0055",
              cardHolderName: "TITULAR DE PRUEBA",
            },
          },
        },
      ],
    });
    return {
      "kr-answer": answer,
      "kr-hash": firmar(answer, llaveDe(LLAVES_SIMULADOR, opciones.origen)),
      "kr-hash-algorithm": "sha256_hmac",
      "kr-hash-key": opciones.origen === "ipn" ? "password" : "sha256_hmac",
      "kr-answer-type": "V4/Payment",
    };
  }

  return {
    pasarela,
    formularios,
    devoluciones,
    fijarModo: (nuevo) => {
      modo = nuevo;
    },
    avisoDe,
  };
}

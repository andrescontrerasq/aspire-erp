// Elige la pasarela según el entorno (docs/modulos/pago-web.md, sección 3). `PASARELA=simulador`
// usa el simulador (desarrollo, pruebas y CI; se niega en producción salvo con
// `ASPIRE_PERMITIR_FALSO=1`, como el doble de Nubefact). `PASARELA=izipay` exige las cuatro
// credenciales del Back Office. Los mensajes de error nombran la variable, nunca su valor.
import { z } from "zod";
import { crearPasarelaIzipay, URL_IZIPAY_POR_DEFECTO, type ConfigIzipay } from "./izipay";
import { crearSimulador } from "./simulador";
import { ConfigPasarelaInvalida, type Pasarela, type Proveedor } from "./tipos";

type Entorno = Readonly<Record<string, string | undefined>>;

const SIN_PASARELA = "ninguna";

const requerida = z.string().trim().min(1);

const esquemaIzipay = z.object({
  IZIPAY_USUARIO: requerida,
  IZIPAY_CLAVE: requerida,
  IZIPAY_LLAVE_PUBLICA: requerida,
  IZIPAY_CLAVE_HMAC: requerida,
  IZIPAY_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v === undefined || v === "" ? URL_IZIPAY_POR_DEFECTO : v)),
});

function esLocal(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** Lee la configuración de Izipay. Sin el `fetch` (lo pone quien la usa, o el global). */
export function configIzipayDesdeEntorno(env: Entorno): Omit<ConfigIzipay, "fetch"> {
  const r = esquemaIzipay.safeParse(env);
  if (!r.success) {
    const faltan = [...new Set(r.error.issues.map((i) => String(i.path[0])))].join(", ");
    throw new ConfigPasarelaInvalida(`Con PASARELA=izipay faltan: ${faltan}.`);
  }
  let url: URL;
  try {
    url = new URL(r.data.IZIPAY_URL);
  } catch {
    throw new ConfigPasarelaInvalida("IZIPAY_URL no es una URL válida.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && esLocal(url))) {
    throw new ConfigPasarelaInvalida(
      "IZIPAY_URL debe usar https (http solo para un servidor local).",
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigPasarelaInvalida("IZIPAY_URL no debe llevar usuario ni clave.");
  }
  // Izipay nombra sus contraseñas `testpassword_…` y `prodpassword_…`: la de producción no
  // se usa fuera de producción (nunca credenciales de producción en desarrollo).
  if (r.data.IZIPAY_CLAVE.startsWith("prodpassword_") && env.NODE_ENV !== "production") {
    throw new ConfigPasarelaInvalida(
      "IZIPAY_CLAVE de producción solo se permite con NODE_ENV=production (cobraría de verdad).",
    );
  }
  return {
    usuario: r.data.IZIPAY_USUARIO,
    contrasena: r.data.IZIPAY_CLAVE,
    llavePublica: r.data.IZIPAY_LLAVE_PUBLICA,
    claveHmac: r.data.IZIPAY_CLAVE_HMAC,
    url: url.href.replace(/\/+$/, ""),
  };
}

export function pasarelaDesdeEntorno(env: Entorno): { pasarela: Pasarela; proveedor: Proveedor } {
  const proveedor = env.PASARELA?.trim() ?? "";
  if (proveedor === "simulador") {
    if (env.NODE_ENV === "production" && env.ASPIRE_PERMITIR_FALSO !== "1") {
      throw new ConfigPasarelaInvalida(
        "PASARELA=simulador no se permite en producción (aprobaría pagos que nadie hizo).",
      );
    }
    return { pasarela: crearSimulador().pasarela, proveedor };
  }
  if (proveedor === "izipay") {
    return { pasarela: crearPasarelaIzipay(configIzipayDesdeEntorno(env)), proveedor };
  }
  if (proveedor === SIN_PASARELA) {
    throw new ConfigPasarelaInvalida(
      "PASARELA=ninguna solo sirve para el worker: la API de la tienda necesita una pasarela.",
    );
  }
  throw new ConfigPasarelaInvalida('PASARELA debe ser "simulador" o "izipay".');
}

/**
 * La pasarela del worker. `PASARELA=ninguna` (el piloto, antes de abrir la tienda web) la apaga:
 * no se procesan avisos ni se piden devoluciones, y lo pendiente se queda como está en la base.
 * Hay que pedirlo a mano: sin `PASARELA` se usa el simulador, que en producción no se permite.
 */
export function pasarelaDelWorkerDesdeEntorno(
  env: Entorno,
):
  | { pasarela: Pasarela; proveedor: Proveedor }
  | { pasarela: null; proveedor: typeof SIN_PASARELA } {
  const proveedor = env.PASARELA?.trim() || "simulador";
  if (proveedor === SIN_PASARELA) return { pasarela: null, proveedor };
  return pasarelaDesdeEntorno({ ...env, PASARELA: proveedor });
}

// «Mis compras» (docs/modulos/mis-compras.md, aprobada por Andrés el 2026-12-13): reglas puras.
// La clienta con cuenta en la web prueba que es ella con un código que el ERP manda al correo que
// la ficha ya tenía en el ERP (regla 3), y desde entonces ve sus compras (regla 7).
//
// `correoVerificable` y `enmascararCorreoWeb` tienen un espejo en SQL (migración 0044,
// `erp.cliente_correo_verificable` y `erp.enmascarar_correo`), porque la API no lee el correo de
// la ficha: lo decide la base dentro de la función que encola el correo. Lo mismo
// `confirmarIntento` (`erp.cliente_web_confirmar_codigo`). `mis-compras.integracion.test.ts`
// revisa que den lo mismo en los casos aprobados.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
} from "node:crypto";
import { z } from "zod";
import { numeroComprobanteWeb } from "./pago-api";

/** Números aprobados (reglas 2, 5 y 7). */
export const CODIGO_WEB = {
  digitos: 6,
  minutosVigencia: 10,
  intentosMaximos: 5,
  porDocumentoPorHora: 3,
  porCuentaPorDia: 10,
  porPagina: 20,
} as const;

// ── Correo verificable (regla 3) ─────────────────────────────────────────────────────────────

export type CanalOrigenFicha = "caja" | "pedido" | "erp" | "web" | "sin_dato";

/** Un cambio del correo en el historial de contacto (clientes.md, regla 22). */
export interface CambioCorreo {
  origen: "erp" | "web";
  valorAnterior: string | null;
  valorNuevo: string | null;
  cambiadoEn: Date;
}

const limpio = (v: string | null): string | null => {
  const t = v?.trim() ?? "";
  return t === "" ? null : t;
};

/**
 * El correo al que se puede mandar el código: el último que puso el ERP. Si el ERP nunca lo
 * cambió, el de la creación de la ficha, salvo que se haya creado por la web (MC-03). Si el
 * último cambio vino de la web, así se usa el anterior de origen `erp` (MC-02, `tienda.md` 6).
 * Las fichas `sin_dato` son anteriores a la 0032, todas creadas en el ERP.
 */
export function correoVerificable(
  ficha: { canalOrigen: CanalOrigenFicha; email: string | null },
  cambios: readonly CambioCorreo[],
): string | null {
  const orden = [...cambios].sort((a, b) => a.cambiadoEn.getTime() - b.cambiadoEn.getTime());
  const ultimoErp = orden.filter((c) => c.origen === "erp").at(-1);
  if (ultimoErp) return limpio(ultimoErp.valorNuevo);
  if (ficha.canalOrigen === "web") return null;
  const primero = orden[0];
  return primero ? limpio(primero.valorAnterior) : limpio(ficha.email);
}

/** `ana@x.pe` → `a**@x.pe`: la primera letra y el dominio (MC-01). */
export function enmascararCorreoWeb(correo: string): string {
  const c = correo.trim();
  const arroba = c.lastIndexOf("@");
  const usuario = c.slice(0, arroba);
  const dominio = c.slice(arroba + 1);
  const oculto = usuario.length <= 1 ? "*" : usuario[0] + "*".repeat(usuario.length - 1);
  return `${oculto}@${dominio}`;
}

// ── Código (regla 2) ─────────────────────────────────────────────────────────────────────────

/** 6 dígitos al azar (`crypto`). `azar` solo para las pruebas. */
export function generarCodigo(azar: (max: number) => number = (max) => randomInt(max)): string {
  const max = 10 ** CODIGO_WEB.digitos;
  return String(azar(max)).padStart(CODIGO_WEB.digitos, "0");
}

export interface CodigoGuardado {
  venceEn: Date;
  intentos: number;
  usadoEn: Date | null;
}

export type ResultadoConfirmacion =
  "vinculado" | "incorrecto" | "agotado" | "vencido" | "usado" | "sin_codigo";

/**
 * Un intento de confirmar el último código de la cuenta: usado, agotado (5 intentos) y vencido
 * se rechazan en ese orden; uno incorrecto suma un intento y al quinto queda agotado (MC-06).
 */
export function confirmarIntento(
  codigo: CodigoGuardado | null,
  coincide: boolean,
  ahora: Date,
): { resultado: ResultadoConfirmacion; codigo: CodigoGuardado | null } {
  if (!codigo) return { resultado: "sin_codigo", codigo };
  if (codigo.usadoEn) return { resultado: "usado", codigo };
  if (codigo.intentos >= CODIGO_WEB.intentosMaximos) return { resultado: "agotado", codigo };
  if (codigo.venceEn.getTime() <= ahora.getTime()) return { resultado: "vencido", codigo };
  if (!coincide) {
    const intentos = codigo.intentos + 1;
    return {
      resultado: intentos >= CODIGO_WEB.intentosMaximos ? "agotado" : "incorrecto",
      codigo: { ...codigo, intentos },
    };
  }
  return { resultado: "vinculado", codigo: { ...codigo, usadoEn: ahora } };
}

// ── Hash y cifrado del código (sección 4) ───────────────────────────────────────────────────

export interface ClavesCodigos {
  readonly cifrado: Buffer;
  readonly hash: Buffer;
}

/** Dos claves derivadas del secreto `CODIGOS_WEB_CLAVE`: una para cifrar y otra para el hash. */
export function clavesCodigos(secreto: string): ClavesCodigos {
  const derivar = (uso: string) =>
    Buffer.from(hkdfSync("sha256", secreto, "aspire-codigos-web", uso, 32));
  return { cifrado: derivar("cifrado"), hash: derivar("hash") };
}

const esquemaClave = z.object({ CODIGOS_WEB_CLAVE: z.string().min(32) });

/** Lee la clave del entorno; el error nombra la variable, nunca su valor. */
export function leerClaveCodigos(env: NodeJS.ProcessEnv = process.env): ClavesCodigos {
  const r = esquemaClave.safeParse(env);
  if (!r.success) {
    throw new Error("Falta CODIGOS_WEB_CLAVE o tiene menos de 32 caracteres (mira .env.example).");
  }
  return clavesCodigos(r.data.CODIGOS_WEB_CLAVE);
}

/** Lo que guarda la base: HMAC del código atado a la cuenta (un hash de 6 dígitos solo se rompe). */
export function hashCodigo(claves: ClavesCodigos, clienteWebId: string, codigo: string): string {
  return createHmac("sha256", claves.hash).update(`${clienteWebId}:${codigo}`).digest("hex");
}

/** AES-256-GCM: `v1.<iv>.<etiqueta>.<cifrado>` en base64url. */
export function cifrarCodigo(claves: ClavesCodigos, codigo: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", claves.cifrado, iv);
  const cifrado = Buffer.concat([c.update(codigo, "utf8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), cifrado]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

/** Lanza si el texto no es de esta clave o se alteró. */
export function descifrarCodigo(claves: ClavesCodigos, texto: string): string {
  const [version, iv, etiqueta, cifrado] = texto.split(".");
  if (version !== "v1" || !iv || !etiqueta || cifrado === undefined) {
    throw new Error("Código cifrado con un formato desconocido.");
  }
  const d = createDecipheriv("aes-256-gcm", claves.cifrado, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(etiqueta, "base64url"));
  return Buffer.concat([d.update(Buffer.from(cifrado, "base64url")), d.final()]).toString("utf8");
}

// ── Lista de compras (regla 7) ──────────────────────────────────────────────────────────────

export interface CursorCompras {
  /** La fecha como la escribe PostgreSQL (`timestamptz::text`), con sus microsegundos. */
  fecha: string;
  ventaId: string;
}

const FECHA_PG = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;

/** La última venta vista (fecha e id), opaca para la tienda. */
export function cursorCompras(c: CursorCompras): string {
  return Buffer.from(`${c.fecha}|${c.ventaId}`, "utf8").toString("base64url");
}

/** Nulo si el cursor no es uno que dio el ERP. */
export function leerCursorCompras(texto: string): CursorCompras | null {
  const crudo = Buffer.from(texto, "base64url").toString("utf8");
  const [fecha, ventaId, ...resto] = crudo.split("|");
  if (resto.length > 0 || !fecha || !ventaId || !FECHA_PG.test(fecha)) return null;
  const id = z.uuid().safeParse(ventaId);
  return id.success ? { fecha, ventaId: id.data } : null;
}

type CanalVenta = "tienda" | "whatsapp" | "instagram" | "facebook" | "telefono" | "web";

interface LineaLeida {
  tipo: "producto" | "servicio";
  producto: string | null;
  talla: string | null;
  color: string | null;
  cantidad: number;
}

/** Una venta como la devuelve `erp.cliente_web_compras` (migración 0044). */
export interface FilaCompra {
  ventaId: string;
  fecha: Date;
  canal: CanalVenta;
  local: string;
  tipoComprobante: "01" | "03" | null;
  serie: string | null;
  correlativo: number | null;
  total: string;
  estado: "completada" | "anulada";
  pedido: string | null;
  lineas: (LineaLeida & { precio_unitario: string; descuento: string; total: string })[];
  notas: {
    serie: string | null;
    correlativo: number | null;
    fecha: string;
    monto: string;
    lineas: (LineaLeida & { total: string })[];
  }[];
}

/** Lo que ve la clienta de una línea: sin SKU, costo ni almacén. El envío dice «Envío». */
function producto(l: LineaLeida) {
  return {
    producto: l.tipo === "servicio" ? "Envío" : (l.producto ?? "Producto"),
    talla: l.tipo === "servicio" ? null : l.talla,
    color: l.tipo === "servicio" ? null : l.color,
    cantidad: l.cantidad,
  };
}

const CANAL: Record<CanalVenta, "tienda" | "chat" | "web"> = {
  tienda: "tienda",
  whatsapp: "chat",
  instagram: "chat",
  facebook: "chat",
  telefono: "chat",
  web: "web",
};

/**
 * Una compra para `GET /v1/clientes/{id}/compras` (regla 7, MC-13 y MC-15): fecha, canal,
 * local, comprobante, total, estado y pedido; líneas con precio pagado y descuento; notas de
 * crédito con sus líneas devueltas. Sin costo, margen, almacén, proveedor ni quién vendió.
 */
export function armarCompra(f: FilaCompra) {
  return {
    fecha: f.fecha.toISOString(),
    canal: CANAL[f.canal],
    local: f.local,
    comprobante:
      f.tipoComprobante && f.serie && f.correlativo !== null
        ? {
            tipo: f.tipoComprobante === "01" ? ("factura" as const) : ("boleta" as const),
            numero: numeroComprobanteWeb(f.serie, f.correlativo),
          }
        : null,
    total: f.total,
    estado: f.estado === "anulada" ? ("anulado" as const) : ("emitido" as const),
    pedido: f.pedido,
    lineas: f.lineas.map((l) => ({
      ...producto(l),
      precio_unitario: l.precio_unitario,
      descuento: l.descuento,
      total: l.total,
    })),
    notas_credito: f.notas.map((n) => ({
      numero:
        n.serie && n.correlativo !== null ? numeroComprobanteWeb(n.serie, n.correlativo) : null,
      fecha: new Date(n.fecha).toISOString(),
      monto: n.monto,
      lineas: n.lineas.map((l) => ({ ...producto(l), total: l.total })),
    })),
  };
}

export type CompraWeb = ReturnType<typeof armarCompra>;

// «Mis compras» desde la API de la tienda (docs/modulos/mis-compras.md; migración 0044). Corre con
// el rol `aspire_api`, que no lee cliente, venta ni correo: todo pasa por las funciones
// `SECURITY DEFINER` de la 0044 (regla 1, MC-17). Aquí se genera el código, su hash y su cifrado
// (la base nunca ve el código en claro) y se arma la respuesta. Nada de esto se registra.
import { obtenerDb } from "@aspire/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  armarCompra,
  CODIGO_WEB,
  cifrarCodigo,
  cursorCompras,
  generarCodigo,
  hashCodigo,
  leerClaveCodigos,
  type ClavesCodigos,
  type CompraWeb,
  type CursorCompras,
  type ResultadoConfirmacion,
} from "./mis-compras";

let clavesDelEntorno: ClavesCodigos | undefined;
/** La clave de `CODIGOS_WEB_CLAVE`, leída al primer uso. */
export function clavesCodigosDelEntorno(): ClavesCodigos {
  clavesDelEntorno ??= leerClaveCodigos();
  return clavesDelEntorno;
}

export type ResultadoPedirCodigo =
  { tipo: "enviado"; correo: string } | { tipo: "sin_correo" } | { tipo: "limite" };

/**
 * Pide un código para vincular la cuenta web con la ficha del documento (flujo, pasos 2 y 3). El
 * código se genera, se cifra y se hashea siempre, haya ficha o no, para que las dos respuestas
 * tarden lo mismo (MC-04). `sin_correo` no dice si el documento es cliente (M4).
 */
export async function pedirCodigoWeb(
  entrada: { clienteWebId: string; tipoDocumento: "1" | "4" | "6"; numeroDocumento: string },
  opciones: { claves?: ClavesCodigos } = {},
): Promise<ResultadoPedirCodigo> {
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  const codigo = generarCodigo();
  const filas = await obtenerDb().execute<{ resultado: string; correo_enmascarado: string | null }>(
    sql`select resultado, correo_enmascarado from "erp"."cliente_web_pedir_codigo"(
      ${entrada.clienteWebId}::uuid, ${entrada.tipoDocumento}, ${entrada.numeroDocumento},
      ${hashCodigo(claves, entrada.clienteWebId, codigo)}, ${cifrarCodigo(claves, codigo)},
      ${CODIGO_WEB.minutosVigencia}::int, ${CODIGO_WEB.porDocumentoPorHora}::int,
      ${CODIGO_WEB.porCuentaPorDia}::int)`,
  );
  const [r] = [...filas];
  if (r?.resultado === "enviado" && r.correo_enmascarado) {
    return { tipo: "enviado", correo: r.correo_enmascarado };
  }
  if (r?.resultado === "limite") return { tipo: "limite" };
  return { tipo: "sin_correo" };
}

const RESULTADOS: readonly ResultadoConfirmacion[] = [
  "vinculado",
  "incorrecto",
  "agotado",
  "vencido",
  "usado",
  "sin_codigo",
];

/** Confirma el código que escribió la clienta (paso 4). `vinculado` crea o pasa el vínculo. */
export async function confirmarCodigoWeb(
  entrada: { clienteWebId: string; codigo: string },
  opciones: { claves?: ClavesCodigos } = {},
): Promise<ResultadoConfirmacion> {
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  const filas = await obtenerDb().execute<{ resultado: string }>(
    sql`select "erp"."cliente_web_confirmar_codigo"(${entrada.clienteWebId}::uuid,
      ${hashCodigo(claves, entrada.clienteWebId, entrada.codigo)},
      ${CODIGO_WEB.intentosMaximos}::int) as resultado`,
  );
  const resultado = RESULTADOS.find((x) => x === [...filas][0]?.resultado);
  if (!resultado) throw new Error("Resultado desconocido al confirmar el código.");
  return resultado;
}

const linea = z.object({
  tipo: z.enum(["producto", "servicio"]),
  producto: z.string().nullable(),
  talla: z.string().nullable(),
  color: z.string().nullable(),
  cantidad: z.number().int(),
});

const filaCompra = z.object({
  venta_id: z.uuid(),
  fecha: z.union([z.date(), z.string()]).transform((f) => new Date(f)),
  fecha_texto: z.string(),
  canal: z.enum(["tienda", "whatsapp", "instagram", "facebook", "telefono", "web"]),
  local: z.string(),
  tipo_comprobante: z.enum(["01", "03"]).nullable(),
  serie: z.string().nullable(),
  correlativo: z.number().int().nullable(),
  total: z.string(),
  estado: z.enum(["completada", "anulada"]),
  pedido: z.string().nullable(),
  lineas: z.array(
    linea.extend({ precio_unitario: z.string(), descuento: z.string(), total: z.string() }),
  ),
  notas: z.array(
    z.object({
      serie: z.string().nullable(),
      correlativo: z.number().int().nullable(),
      fecha: z.string(),
      monto: z.string(),
      lineas: z.array(linea.extend({ total: z.string() })),
    }),
  ),
});

export interface PaginaComprasWeb {
  compras: CompraWeb[];
  /** Cursor de la página siguiente; nulo en la última. */
  siguiente: string | null;
}

/**
 * Las compras de la ficha vinculada a la cuenta, 20 por página (regla 7). Nulo si la cuenta no
 * tiene vínculo vivo: la API responde 404 (MC-10, MC-11).
 */
export async function comprasWeb(
  clienteWebId: string,
  cursor: CursorCompras | null,
): Promise<PaginaComprasWeb | null> {
  const db = obtenerDb();
  const [vinculo] = [
    ...(await db.execute<{ vivo: boolean }>(
      sql`select "erp"."cliente_web_tiene_vinculo"(${clienteWebId}::uuid) as vivo`,
    )),
  ];
  if (!vinculo?.vivo) return null;
  const porPagina = CODIGO_WEB.porPagina;
  const filas = await db.execute(
    sql`select *, fecha::text as fecha_texto from "erp"."cliente_web_compras"(${clienteWebId}::uuid,
      ${cursor?.fecha ?? null}::timestamptz, ${cursor?.ventaId ?? null}::uuid,
      ${porPagina + 1}::int)`,
  );
  const leidas = [...filas].map((f) => filaCompra.parse(f));
  const pagina = leidas.slice(0, porPagina);
  const ultima = pagina.at(-1);
  return {
    compras: pagina.map((f) =>
      armarCompra({
        ventaId: f.venta_id,
        fecha: f.fecha,
        canal: f.canal,
        local: f.local,
        tipoComprobante: f.tipo_comprobante,
        serie: f.serie,
        correlativo: f.correlativo,
        total: f.total,
        estado: f.estado,
        pedido: f.pedido,
        lineas: f.lineas,
        notas: f.notas,
      }),
    ),
    siguiente:
      leidas.length > porPagina && ultima
        ? cursorCompras({ fecha: ultima.fecha_texto, ventaId: ultima.venta_id })
        : null,
  };
}

/** La cuenta web se desvincula (regla 9). Devuelve si había vínculo. */
export async function desvincularWeb(clienteWebId: string): Promise<boolean> {
  const [r] = [
    ...(await obtenerDb().execute<{ hecho: boolean }>(
      sql`select "erp"."cliente_web_desvincular"(${clienteWebId}::uuid) as hecho`,
    )),
  ];
  return r?.hecho === true;
}

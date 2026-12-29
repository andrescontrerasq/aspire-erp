// Lo que el derecho de cancelación necesita de los pedidos web (docs/modulos/clientes.md, sección
// 14.8; migración 0064): clientes no toca las tablas de pedidos ni de cobros. Las reglas son las de
// `clientes/cancelacion-web.ts`; el vaciado lo hace `erp.vaciar_pedidos_web_sin_ficha`, que repite
// los bloqueos.
import { obtenerDb } from "@aspire/db";
import { pagoPasarela, pedidoWeb } from "@aspire/db/schema";
import { and, asc, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import {
  DIAS_BORRADO_PEDIDO_SIN_COBRO,
  fechaBorradoPedidoWeb,
  tocaBorrar,
  type PedidoWebParaCancelar,
} from "../clientes/cancelacion-web";
import { borrarDocumentoDeUsos } from "../cupones/cliente-cupones";
import type { DocumentoCupon } from "../cupones/tipos";

/** Un pedido web que todavía tiene datos personales. */
export interface PedidoWebConDatos {
  id: string;
  /** El id del pedido en la tienda: la entidad de `pedido_anonimizado` (C30). */
  pedidoTiendaId: string;
  /** La cuenta de la tienda con que se hizo. */
  cuentaWebId: string;
  /** Nula si nunca se pagó. */
  clienteId: string | null;
  documento: DocumentoCupon;
  correo: string;
  creadoEn: Date;
  reglas: PedidoWebParaCancelar;
}

/** Sin la cuenta web, el pedido ya se vació (0063). */
const conDatos = isNotNull(pedidoWeb.clienteWebId);
const documentoEn = (documentos: readonly DocumentoCupon[]): SQL[] =>
  documentos.map(
    (d) =>
      sql`(${pedidoWeb.tipoDocumento} = ${d.tipo} and upper(${pedidoWeb.numeroDocumento}) = ${d.numero.trim().toUpperCase()})`,
  );

async function leerPedidos(
  tx: Tx,
  donde: SQL | undefined,
  opciones: { limite?: number; saltarOcupados?: boolean } = {},
): Promise<PedidoWebConDatos[]> {
  // Siempre en orden de id: dos operaciones que bloquean varios no se traban entre sí.
  const consulta = tx
    .select()
    .from(pedidoWeb)
    .where(and(conDatos, donde))
    .orderBy(asc(pedidoWeb.id))
    .$dynamic();
  if (opciones.limite !== undefined) consulta.limit(opciones.limite);
  const filas = await consulta.for(
    "update",
    opciones.saltarOcupados ? { skipLocked: true } : undefined,
  );
  if (filas.length === 0) return [];
  const pagos = await tx
    .select()
    .from(pagoPasarela)
    .where(
      inArray(
        pagoPasarela.pedidoWebId,
        filas.map((f) => f.id),
      ),
    );
  return filas.map((f) => {
    const cobros: PedidoWebParaCancelar["cobros"][number][] = [];
    const devoluciones: PedidoWebParaCancelar["devoluciones"][number][] = [];
    for (const g of pagos.filter((x) => x.pedidoWebId === f.id)) {
      if (g.estado === "aprobado" || g.estado === "rechazado") {
        cobros.push({
          estado: g.estado,
          resultado: g.resultado,
          procesadoEn: g.procesadoEn,
          resueltoEn: g.resueltoEn,
        });
      } else {
        const cerrada = g.estado === "enviada" || g.estado === "hecha_a_mano";
        devoluciones.push({
          estado: g.estado,
          cerradaEn: cerrada ? (g.resueltoEn ?? g.procesadoEn ?? g.updatedAt) : null,
        });
      }
    }
    return {
      id: f.id,
      pedidoTiendaId: f.pedidoTiendaId,
      cuentaWebId: f.clienteWebId!,
      clienteId: f.clienteId,
      documento: { tipo: f.tipoDocumento, numero: f.numeroDocumento },
      correo: f.correo,
      creadoEn: f.createdAt,
      reglas: {
        numero: f.numero,
        estado: f.estado,
        venceEn: f.venceEn,
        canceladoEn: f.canceladoEn,
        cobros,
        devoluciones,
      },
    };
  });
}

/**
 * Bloquea y devuelve los pedidos web de la persona que aún tienen datos: los de sus fichas y, de
 * los que nunca tuvieron ficha, los de sus documentos o sus correos (C17). También busca por los
 * correos que dejó en sus pedidos pagados, que pueden no ser los de la ficha (CA-17).
 */
export async function bloquearPedidosWebDePersona(
  tx: Tx,
  persona: {
    clienteIds: readonly string[];
    documentos: readonly DocumentoCupon[];
    correos: readonly string[];
  },
): Promise<{ pedidos: PedidoWebConDatos[]; correos: string[] }> {
  const deFicha =
    persona.clienteIds.length > 0
      ? inArray(pedidoWeb.clienteId, [...persona.clienteIds])
      : undefined;
  const otros = deFicha
    ? await tx
        .selectDistinct({ correo: sql<string>`lower(btrim(${pedidoWeb.correo}))` })
        .from(pedidoWeb)
        .where(and(conDatos, deFicha))
    : [];
  const correos = [
    ...new Set([
      ...persona.correos.map((c) => c.trim().toLowerCase()).filter((c) => c !== ""),
      ...otros.map((o) => o.correo),
    ]),
  ];
  const porDatos = [
    ...documentoEn(persona.documentos),
    ...(correos.length > 0 ? [inArray(sql`lower(btrim(${pedidoWeb.correo}))`, correos)] : []),
  ];
  const condiciones = [
    deFicha,
    porDatos.length > 0 ? and(isNull(pedidoWeb.clienteId), or(...porDatos)) : undefined,
  ].filter((c) => c !== undefined);
  if (condiciones.length === 0) return { pedidos: [], correos };
  return { pedidos: await leerPedidos(tx, or(...condiciones)), correos };
}

/** De estas cuentas, las que también compraron con un documento que no es de la persona (C29). */
export async function cuentasConOtroDocumento(
  tx: Tx,
  cuentas: readonly string[],
  documentos: readonly DocumentoCupon[],
): Promise<Set<string>> {
  if (cuentas.length === 0) return new Set();
  const suyos = documentoEn(documentos);
  const filas = await tx
    .selectDistinct({ cuenta: pedidoWeb.clienteWebId })
    .from(pedidoWeb)
    .where(
      and(
        inArray(pedidoWeb.clienteWebId, [...cuentas]),
        suyos.length > 0 ? sql`not (${or(...suyos)!})` : undefined,
      ),
    );
  return new Set(filas.flatMap((f) => (f.cuenta ? [f.cuenta] : [])));
}

/** C19 y C22: vacía pedidos sin ficha ya bloqueados, sus correos y el documento de sus cupones. */
export async function vaciarPedidosWebSinFicha(
  tx: Tx,
  ids: readonly string[],
  ahora: Date,
): Promise<{ pedidos: number; correos: number }> {
  if (ids.length === 0) return { pedidos: 0, correos: 0 };
  const [fila] = await tx.execute<{ r: { pedido_web: number; correo: number } }>(
    sql`select "erp"."vaciar_pedidos_web_sin_ficha"(
      ${`{${ids.join(",")}}`}::uuid[], ${ahora.toISOString()}::timestamptz) as r`,
  );
  await borrarDocumentoDeUsos(tx, { clienteIds: [], documentos: [], pedidoWebIds: ids });
  return { pedidos: fila!.r.pedido_web, correos: fila!.r.correo };
}

const DIA_MS = 24 * 60 * 60_000;

/**
 * C20: vacía los pedidos vencidos o cancelados sin venta que ya cumplieron su plazo. Por lotes, cada
 * uno en su transacción; salta los que otra operación tiene bloqueados (los toma la corrida
 * siguiente). Con `soloContar` no cambia nada. En la auditoría queda solo cuántos.
 */
export async function borrarPedidosWebVencidos(
  opciones: { ahora?: Date; soloContar?: boolean; lote?: number } = {},
): Promise<{ pedidos: number }> {
  const ahora = opciones.ahora ?? new Date();
  const lote = opciones.lote ?? 200;
  // Treinta días calendario son al menos 29 días completos; el día exacto lo decide la regla.
  const corte = new Date(ahora.getTime() - (DIAS_BORRADO_PEDIDO_SIN_COBRO - 1) * DIA_MS);
  let pedidos = 0;
  let desde: string | null = null;
  for (;;) {
    const ultimo: string | null = await obtenerDb().transaction(async (tx) => {
      const filas = await leerPedidos(
        tx,
        and(
          isNull(pedidoWeb.clienteId),
          isNull(pedidoWeb.ventaId),
          inArray(pedidoWeb.estado, ["vencido", "cancelado"]),
          lte(sql`coalesce(${pedidoWeb.canceladoEn}, ${pedidoWeb.venceEn})`, corte.toISOString()),
          desde ? gt(pedidoWeb.id, desde) : undefined,
        ),
        { limite: lote, saltarOcupados: true },
      );
      const ids = filas
        .filter((p) => tocaBorrar(fechaBorradoPedidoWeb(p.reglas, ahora), ahora))
        .map((p) => p.id);
      pedidos += ids.length;
      if (!opciones.soloContar && ids.length > 0) {
        await vaciarPedidosWebSinFicha(tx, ids, ahora);
        await registrarAuditoria(tx, {
          usuarioId: null,
          accion: "anonimizar",
          entidad: "pedido_web",
          despues: { automatico: true, pedidos: ids.length },
        });
      }
      return filas.length === lote ? filas[filas.length - 1]!.id : null;
    });
    if (!ultimo) return { pedidos };
    desde = ultimo;
  }
}

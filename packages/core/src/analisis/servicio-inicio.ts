// Inicio por rol (docs/modulos/inicio.md, secciones 2 a 4). Arma las tarjetas con las mismas
// funciones que usan las pantallas a las que llevan; los números del día salen de
// `indicadores.ts`. Una tarjeta que falla no tumba las demás (regla 7).
import { obtenerDb } from "@aspire/db";
import { almacen, devolucion, local, venta } from "@aspire/db/schema";
import { and, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { localesPermitidos, puedeEnAlgunLocal, type Accion, type Actor } from "../acceso/permisos";
import { listarOrdenesPorRecibir, listarPorLiberar, listarRecepciones } from "../compras";
import { contarPorRevisar } from "../facturacion/servicio-comprobantes";
import { listarAjustes, listarTransferencias } from "../inventario";
import { avisoAprobacionesPedido } from "../pedidos/aviso-aprobaciones";
import { listarPedidos } from "../pedidos/servicio-pedidos";
import { listarPorAprobarPedidos } from "../pedidos/servicio-aprobaciones-pedido";
import { listarCuponesPorAprobar } from "../cupones/servicio";
import { avisosTienda } from "../tienda/servicio-avisos";
import { listarPorAprobar } from "../ventas/servicio-aprobaciones";
import {
  rangoHoy,
  rangoMes,
  rangoMesAnterior,
  rangoSemanaPasada,
  resumenVentas,
  variacionPorcentual,
  type NotaParaIndicador,
  type Rango,
  type ResumenVentas,
  type VentaParaIndicador,
} from "./indicadores";

export interface TarjetaPendiente {
  clave: string;
  titulo: string;
  /** Nulo si la tarjeta no se pudo leer («No se pudo leer»). */
  cantidad: number | null;
  href: string;
  /** Un dato extra corto («2 vencen en menos de 30 min»). */
  nota?: string;
}

export interface NumerosDelPeriodo {
  actual: ResumenVentas;
  anterior: ResumenVentas;
  /** % de la venta frente al periodo anterior; nulo sin comparación (IN-05). */
  variacion: string | null;
  /** Detalle por tienda (solo si el actor ve más de una). */
  porTienda: { local: string; actual: ResumenVentas }[];
}

export interface Inicio {
  ventaDelDia: NumerosDelPeriodo | null;
  ventaDelMes: NumerosDelPeriodo | null;
  /** Solo la vendedora: sus tickets y su monto de hoy (I1). */
  misVentas: ResumenVentas | null;
  pendientes: TarjetaPendiente[];
  leidoEn: Date;
}

const puede = (actor: Actor, accion: Accion, ahora: Date) =>
  puedeEnAlgunLocal(actor, accion, ahora);

interface FilaVenta extends VentaParaIndicador {
  localId: string;
  /** Nula en la venta web (ADR 0021). */
  vendedoraId: string | null;
}
interface FilaNota extends NotaParaIndicador {
  localId: string | null;
}

async function leerDocumentos(desde: Date, hasta: Date, locales: "todos" | readonly string[]) {
  const db = obtenerDb();
  // El adelanto de personalización no es venta todavía: el ingreso completo entra con la venta
  // final al entregar, y la devolución del adelanto tampoco cuenta (personalizacion.md, 10c).
  const filtroVenta: SQL[] = [
    gte(venta.fecha, desde),
    lt(venta.fecha, hasta),
    eq(venta.tipo, "normal"),
  ];
  const filtroNota: SQL[] = [
    gte(devolucion.fecha, desde),
    lt(devolucion.fecha, hasta),
    ne(devolucion.motivo, "anticipo"),
  ];
  if (locales !== "todos") {
    filtroVenta.push(inArray(venta.localId, [...locales]));
    filtroNota.push(inArray(almacen.localId, [...locales]));
  }
  const [ventas, notas, nombres] = await Promise.all([
    db
      .select({
        // Sin el ICBPER: es un impuesto por cuenta de SUNAT, no venta (bolsas.md, regla 10).
        total: sql<string>`(${venta.total} - ${venta.impuestoBolsas})::text`,
        emitidaEn: venta.fecha,
        estado: venta.estado,
        localId: venta.localId,
        vendedoraId: venta.vendedoraId,
      })
      .from(venta)
      .where(and(...filtroVenta)),
    db
      .select({ total: devolucion.total, emitidaEn: devolucion.fecha, localId: almacen.localId })
      .from(devolucion)
      .innerJoin(almacen, eq(almacen.id, devolucion.almacenId))
      .where(and(...filtroNota)),
    db.select({ id: local.id, nombre: local.nombre }).from(local),
  ]);
  return {
    ventas: ventas.map<FilaVenta>((v) => ({ ...v, anulada: v.estado === "anulada" })),
    notas: notas as FilaNota[],
    nombres: new Map(nombres.map((n) => [n.id, n.nombre])),
  };
}

function numeros(
  docs: Awaited<ReturnType<typeof leerDocumentos>>,
  actual: Rango,
  anterior: Rango,
): NumerosDelPeriodo {
  const resumenActual = resumenVentas(docs.ventas, docs.notas, actual);
  const resumenAnterior = resumenVentas(docs.ventas, docs.notas, anterior);
  const locales = [...new Set(docs.ventas.map((v) => v.localId))];
  return {
    actual: resumenActual,
    anterior: resumenAnterior,
    variacion: variacionPorcentual(resumenActual.venta, resumenAnterior.venta),
    porTienda:
      locales.length < 2
        ? []
        : locales
            .map((id) => ({
              local: docs.nombres.get(id) ?? "—",
              actual: resumenVentas(
                docs.ventas.filter((v) => v.localId === id),
                docs.notas.filter((n) => n.localId === id),
                actual,
              ),
            }))
            .sort((a, b) => a.local.localeCompare(b.local, "es-PE")),
  };
}

/** Lee una tarjeta; si falla, la deja en «No se pudo leer» y lo anota sin datos personales. */
async function tarjeta(
  base: Omit<TarjetaPendiente, "cantidad">,
  contar: () => Promise<number | { cantidad: number; nota?: string }>,
): Promise<TarjetaPendiente> {
  try {
    const r = await contar();
    return typeof r === "number" ? { ...base, cantidad: r } : { ...base, ...r };
  } catch (error) {
    console.error(`[inicio] no se pudo leer la tarjeta ${base.clave}:`, (error as Error).name);
    return { ...base, cantidad: null };
  }
}

const TREINTA_MIN = 30 * 60 * 1000;

function pendientesDe(actor: Actor, ahora: Date): Promise<TarjetaPendiente>[] {
  const t: Promise<TarjetaPendiente>[] = [];

  const deCaja =
    puede(actor, "ventas.aprobar_bajo_costo", ahora) && puede(actor, "costos.ver", ahora);
  const deCupones = puede(actor, "ventas.aprobar_bajo_costo", ahora);
  if (deCaja || deCupones || puede(actor, "ventas.aprobar", ahora)) {
    t.push(
      tarjeta(
        { clave: "por_aprobar", titulo: "Por aprobar", href: "/ventas/por-aprobar" },
        async () => {
          const [caja, pedidos, cupones] = await Promise.all([
            deCaja ? listarPorAprobar(actor) : Promise.resolve([]),
            listarPorAprobarPedidos(actor),
            deCupones ? listarCuponesPorAprobar(actor, ahora) : Promise.resolve([]),
          ]);
          return caja.length + pedidos.length + cupones.length;
        },
      ),
    );
  }
  if (puede(actor, "inventario.aprobar_ajuste", ahora)) {
    t.push(
      tarjeta(
        { clave: "ajustes", titulo: "Ajustes por aprobar", href: "/inventario/ajustes" },
        async () => (await listarAjustes(actor, { estado: "borrador", almacenId: null })).length,
      ),
    );
  }
  if (puede(actor, "compras.liberar", ahora)) {
    t.push(
      tarjeta(
        { clave: "por_liberar", titulo: "Compras por liberar", href: "/compras/por-liberar" },
        async () => (await listarPorLiberar(actor)).length,
      ),
    );
  }
  if (puede(actor, "compras.recibir", ahora)) {
    t.push(
      tarjeta(
        { clave: "por_recibir", titulo: "Órdenes por recibir", href: "/compras/por-recibir" },
        async () => (await listarOrdenesPorRecibir(actor)).length,
      ),
    );
  }
  if (puede(actor, "transferencias.recibir", ahora)) {
    t.push(
      tarjeta(
        {
          clave: "transferencias",
          titulo: "Transferencias por recibir",
          href: "/inventario/transferencias?estado=enviada",
        },
        async () =>
          (await listarTransferencias(actor, { estado: "enviada" })).filter((x) => x.porRecibir)
            .length,
      ),
    );
  }
  if (puede(actor, "pedidos.ver", ahora)) {
    const confirma = puede(actor, "pedidos.confirmar_pago", ahora);
    // La vendedora ve la bandeja de su tienda (pedido-web.md, PW10), pero en el inicio solo los
    // recojos que tiene que entregar (inicio.md, sección 4 e IN-12).
    const soloRecojos = actor.rol === "vendedora";
    if (!soloRecojos)
      t.push(
        tarjeta(
          {
            clave: "esperando_pago",
            titulo: confirma ? "Pagos por confirmar" : "Pedidos esperando pago",
            href: "/ventas/pedidos?estado=esperando_pago",
          },
          async () => {
            const pedidos = await listarPedidos(actor, { estado: "esperando_pago" });
            const pronto = pedidos.filter(
              (p) => p.venceEn !== null && p.venceEn.getTime() - ahora.getTime() < TREINTA_MIN,
            ).length;
            return {
              cantidad: pedidos.length,
              ...(pronto > 0
                ? { nota: `${pronto} vence${pronto === 1 ? "" : "n"} en menos de 30 min` }
                : {}),
            };
          },
        ),
      );
    if (puede(actor, "pedidos.despachar", ahora)) {
      t.push(
        tarjeta(
          {
            clave: "por_despachar",
            titulo: "Pedidos por despachar",
            href: "/ventas/pedidos?estado=pagado",
          },
          async () =>
            (await listarPedidos(actor, { estado: "pagado" })).filter(
              (p) => p.entrega === "despacho",
            ).length,
        ),
      );
    }
    if (puede(actor, "pedidos.entregar_recojo", ahora)) {
      t.push(
        tarjeta(
          {
            clave: "recojos",
            titulo: "Recojos por entregar",
            href: "/ventas/pedidos?estado=pagado",
          },
          async () =>
            (await listarPedidos(actor, { estado: "pagado" })).filter((p) => p.entrega === "recojo")
              .length,
        ),
      );
    }
    if (!soloRecojos)
      t.push(
        tarjeta(
          {
            clave: "aprobaciones_respondidas",
            titulo: "Mis aprobaciones respondidas",
            href: "/ventas/pedidos",
          },
          async () => {
            const aviso = await avisoAprobacionesPedido(actor);
            return aviso?.totalPedidos ?? 0;
          },
        ),
      );
  }
  if (puede(actor, "comprobantes.reintentar", ahora)) {
    t.push(
      tarjeta(
        { clave: "comprobantes", titulo: "Comprobantes por revisar", href: "/ventas/comprobantes" },
        () => contarPorRevisar(actor, ahora),
      ),
    );
  }
  if (puede(actor, "compras.ver_documentos", ahora)) {
    t.push(
      tarjeta(
        {
          clave: "facturas_por_registrar",
          titulo: "Facturas de proveedor por registrar",
          href: "/compras/recepciones?sinFactura=1",
        },
        async () => (await listarRecepciones(actor, { sinFactura: true })).length,
      ),
    );
  }
  if (puede(actor, "tienda.eventos", ahora)) {
    t.push(
      tarjeta(
        { clave: "eventos_tienda", titulo: "Eventos a la tienda fallidos", href: "/" },
        async () => {
          const aviso = await avisosTienda(actor);
          return aviso?.fallidos ?? 0;
        },
      ),
    );
  }
  return t;
}

/**
 * Solo las tarjetas de pendientes de `actor`, sin los números de venta: el menú las usa para
 * mostrar cuántos hay junto a cada enlace (ADR 0018, revisión 2026-12-18). Mismas reglas que el inicio.
 */
export async function pendientesInicio(
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<TarjetaPendiente[]> {
  return Promise.all(pendientesDe(actor, opciones.ahora ?? new Date()));
}

/** El inicio de `actor`. `localActivo` acota a la tienda del encabezado a quien tiene local. */
export async function resumenInicio(
  actor: Actor,
  opciones: { localActivo?: string | null; ahora?: Date } = {},
): Promise<Inicio> {
  const ahora = opciones.ahora ?? new Date();
  const alcance = localesPermitidos(actor, "reportes.ventas", ahora);
  const locales =
    alcance !== "todos" && opciones.localActivo && alcance.includes(opciones.localActivo)
      ? [opciones.localActivo]
      : alcance;
  const veVentas = locales === "todos" || locales.length > 0;
  // I2: la venta del mes, para quien decide compras (admin, operaciones y gerente).
  const veMes = veVentas && locales === "todos" && puede(actor, "compras.liberar", ahora);
  const esVendedora = !veVentas && puede(actor, "ventas.vender", ahora);

  const hoy = rangoHoy(ahora);
  const semana = rangoSemanaPasada(ahora);
  const mes = rangoMes(ahora);
  const mesAnterior = rangoMesAnterior(ahora);

  const leerDia =
    veVentas || esVendedora
      ? leerDocumentos(semana.desde, ahora, veVentas ? locales : actor.locales)
      : Promise.resolve(null);
  const leerMes = veMes ? leerDocumentos(mesAnterior.desde, ahora, "todos") : Promise.resolve(null);

  const [dia, delMes, pendientes] = await Promise.all([
    leerDia,
    leerMes,
    Promise.all(pendientesDe(actor, ahora)),
  ]);

  return {
    ventaDelDia: veVentas && dia ? numeros(dia, hoy, semana) : null,
    ventaDelMes: delMes ? numeros(delMes, mes, mesAnterior) : null,
    misVentas:
      esVendedora && dia
        ? resumenVentas(
            dia.ventas.filter((v) => v.vendedoraId === actor.id),
            [],
            hoy,
          )
        : null,
    pendientes,
    leidoEn: ahora,
  };
}

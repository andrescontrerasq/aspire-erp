// Lecturas de las pantallas de cupones (docs/modulos/cupones.md, sección 5; entrega 2.1,
// subtareas 5 y 6): un cupón para editarlo y la lista de sus usos. Exigen `cupones.gestionar`.
// El documento de cada uso sigue la regla de clientes.md (completo con `clientes.ver`).
import { obtenerDb } from "@aspire/db";
import { categoria, comprobante, cupon, cuponUso, marca, pedidoMensaje } from "@aspire/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { documentoParaActor } from "../clientes/documento";
import { ErrorDeNegocio } from "../errores";
import type { AlcanceCupon, CanalCupon, EstadoCupon, EstadoUsoCupon, TipoCupon } from "./tipos";
import { estadoUso } from "./uso";

interface Vigencia {
  vigenteDesde: Date | null;
  vigenteHasta: Date | null;
}

/** Los días de Lima (ambos inclusive) de una vigencia guardada con el fin exclusivo. */
export function diasDeVigencia(v: Vigencia): { desde: string | null; hasta: string | null } {
  return {
    desde: v.vigenteDesde === null ? null : diaEnLima(v.vigenteDesde),
    hasta: v.vigenteHasta === null ? null : diaEnLima(new Date(v.vigenteHasta.getTime() - 1)),
  };
}

export type VigenciaCupon = "por_empezar" | "vigente" | "vencido";

/** Si el cupón ya empezó o ya venció a esta hora (el filtro de la lista). */
export function vigenciaCupon(v: Vigencia, ahora: Date): VigenciaCupon {
  if (v.vigenteDesde !== null && ahora < v.vigenteDesde) return "por_empezar";
  if (v.vigenteHasta !== null && ahora >= v.vigenteHasta) return "vencido";
  return "vigente";
}

export interface CuponParaEditar {
  id: string;
  codigo: string;
  descripcion: string;
  tipo: TipoCupon;
  valor: string | null;
  alcance: AlcanceCupon;
  categoriaId: string | null;
  categoriaNombre: string | null;
  marcaId: string | null;
  marcaNombre: string | null;
  canalWeb: boolean;
  canalTienda: boolean;
  canalChat: boolean;
  /** Días de Lima, ambos inclusive (como los escribe el formulario). */
  vigenteDesde: string | null;
  vigenteHasta: string | null;
  usosMaximos: number | null;
  usosPorDocumento: number | null;
  compraMinima: string | null;
  topeDescuento: string | null;
  estado: EstadoCupon;
  aprobadoBajoCosto: boolean;
  creadoPorId: string;
}

/** Un cupón con todos sus campos, para precargar la edición. Lanza `CUPON_NO_EXISTE`. */
export async function obtenerCupon(
  actor: Actor,
  id: string,
  ahora: Date = new Date(),
): Promise<CuponParaEditar> {
  autorizar(actor, "cupones.gestionar", { ahora });
  const [fila] = await obtenerDb()
    .select({
      c: cupon,
      categoriaNombre: categoria.nombre,
      marcaNombre: marca.nombre,
    })
    .from(cupon)
    .leftJoin(categoria, eq(categoria.id, cupon.categoriaId))
    .leftJoin(marca, eq(marca.id, cupon.marcaId))
    .where(eq(cupon.id, z.uuid().parse(id)));
  if (!fila) throw new ErrorDeNegocio("CUPON_NO_EXISTE", "El cupón no existe.");
  const { c } = fila;
  const dias = diasDeVigencia(c);
  return {
    id: c.id,
    codigo: c.codigo,
    descripcion: c.descripcion,
    tipo: c.tipo,
    valor: c.valor,
    alcance: c.alcance,
    categoriaId: c.categoriaId,
    categoriaNombre: fila.categoriaNombre,
    marcaId: c.marcaId,
    marcaNombre: fila.marcaNombre,
    canalWeb: c.canalWeb,
    canalTienda: c.canalTienda,
    canalChat: c.canalChat,
    vigenteDesde: dias.desde,
    vigenteHasta: dias.hasta,
    usosMaximos: c.usosMaximos,
    usosPorDocumento: c.usosPorDocumento,
    compraMinima: c.compraMinima,
    topeDescuento: c.topeDescuento,
    estado: c.estado,
    aprobadoBajoCosto: c.aprobadoBajoCostoPor !== null,
    creadoPorId: c.createdBy,
  };
}

export interface FilaUsoCupon {
  id: string;
  canal: CanalCupon;
  /** Catálogo SUNAT 06; nulos si fue a «VARIOS». */
  tipoDocumento: string | null;
  /** Completo con `clientes.ver`; si no, `****1234`. */
  numeroDocumento: string | null;
  /** Boleta o factura de la venta (`B001-123`), si la hay. */
  comprobante: string | null;
  pedidoNumero: string | null;
  /** El estado a esta hora: un reservado vencido se lee liberado. */
  estado: EstadoUsoCupon;
  fecha: Date;
  venceEn: Date | null;
  consumidoEn: Date | null;
  liberadoEn: Date | null;
  descuentoTotal: string;
}

const esquemaPagina = z.object({
  limite: z.number().int().min(1).max(200),
  desde: z.number().int().min(0).default(0),
});

/** Los usos de un cupón, del más reciente al más antiguo, por páginas. */
export async function listarUsosDeCupon(
  actor: Actor,
  id: string,
  pagina: { limite: number; desde?: number },
  ahora: Date = new Date(),
): Promise<{ filas: FilaUsoCupon[]; hayMas: boolean }> {
  autorizar(actor, "cupones.gestionar", { ahora });
  const cuponId = z.uuid().parse(id);
  const p = esquemaPagina.parse(pagina);
  const db = obtenerDb();
  const [existe] = await db.select({ id: cupon.id }).from(cupon).where(eq(cupon.id, cuponId));
  if (!existe) throw new ErrorDeNegocio("CUPON_NO_EXISTE", "El cupón no existe.");

  const filas = await db
    .select({
      id: cuponUso.id,
      canal: cuponUso.canal,
      tipoDocumento: cuponUso.tipoDocumento,
      numeroDocumento: cuponUso.numeroDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      pedidoNumero: pedidoMensaje.numero,
      estado: cuponUso.estado,
      fecha: cuponUso.createdAt,
      venceEn: cuponUso.venceEn,
      consumidoEn: cuponUso.consumidoEn,
      liberadoEn: cuponUso.liberadoEn,
      descuentoTotal: cuponUso.descuentoTotal,
    })
    .from(cuponUso)
    .leftJoin(
      comprobante,
      and(
        eq(comprobante.ventaId, cuponUso.ventaId),
        inArray(comprobante.tipoDocumento, ["01", "03"]),
      ),
    )
    .leftJoin(pedidoMensaje, eq(pedidoMensaje.id, cuponUso.pedidoMensajeId))
    .where(eq(cuponUso.cuponId, cuponId))
    .orderBy(desc(cuponUso.createdAt), desc(cuponUso.id))
    .limit(p.limite + 1)
    .offset(p.desde);

  return {
    hayMas: filas.length > p.limite,
    filas: filas.slice(0, p.limite).map((f) => ({
      id: f.id,
      canal: f.canal,
      tipoDocumento: f.tipoDocumento,
      numeroDocumento: documentoParaActor(actor, f.numeroDocumento),
      comprobante:
        f.serie !== null && f.correlativo !== null ? `${f.serie}-${String(f.correlativo)}` : null,
      pedidoNumero: f.pedidoNumero,
      estado: estadoUso(
        { estado: f.estado, venceEn: f.venceEn, tipoDocumento: null, numeroDocumento: null },
        ahora,
      ),
      fecha: f.fecha,
      venceEn: f.venceEn,
      consumidoEn: f.consumidoEn,
      liberadoEn: f.liberadoEn,
      descuentoTotal: f.descuentoTotal,
    })),
  };
}

import { obtenerDb } from "@aspire/db";
import { registroAuditoria, usuario } from "@aspire/db/schema";
import { and, desc, eq, gte, lt, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import type { AccionAuditoria } from ".";

/** Entidades que hoy registran cambios. Cada módulo nuevo agrega las suyas. */
export const ENTIDADES_AUDITADAS = [
  "usuario",
  "sesion",
  "empresa",
  "local",
  "caja",
  "serie",
  "categoria",
  "marca",
  "cupon",
  "deporte",
  "token_servicio",
  "talla",
  "color",
  "producto",
  "producto_foto",
  "sku",
  "codigo_barras",
  "lista_precio",
  "precio",
  "ajuste_inventario",
  "toma_inventario",
  "transferencia",
  "stock_minimo",
  "proveedor",
  "politica_liberacion_compra",
  "orden_compra",
  "recepcion",
  "factura_proveedor",
  "cliente",
  "politica_descuento",
  "equipo_caja",
  "turno_caja",
  "movimiento_caja",
  "arqueo",
  "venta",
  "aprobacion",
  "devolucion",
  "comprobante",
  "cola_facturacion",
  "guia_remision",
  "vehiculo_traslado",
  "conductor_traslado",
  "outbox",
  "reconciliacion_web",
  "puntos_cuenta",
  "puntos_parametro",
  "pedido_personalizacion",
  "personalizacion_tarifa",
  "trabajador",
  "horario",
  "asistencia_excepcion",
  "feriado",
  "marca_asistencia",
  "asistencia_extra",
  "comision_esquema",
  "comision_meta",
  "comision_ajuste",
  "comision_cierre",
  "importacion",
  "importacion_dua",
  "importacion_gasto",
  "garantia_caso",
  "garantia_unidad",
  "numero_serie",
] as const;

const LIMA_UTC_OFFSET_HORAS = 5; // Lima no tiene horario de verano.
const POR_PAGINA = 50;

/** Fechas de calendario de Lima → instantes UTC. `hasta` es exclusivo (inicio del día siguiente). */
export function rangoLima(
  desde: string | null,
  hasta: string | null,
): { desde: Date | null; hasta: Date | null } {
  const inicioDia = (fecha: string) =>
    new Date(`${fecha}T${String(LIMA_UTC_OFFSET_HORAS).padStart(2, "0")}:00:00Z`);
  const siguiente = (fecha: string) => new Date(inicioDia(fecha).getTime() + 24 * 3_600_000);
  return { desde: desde ? inicioDia(desde) : null, hasta: hasta ? siguiente(hasta) : null };
}

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

export const esquemaFiltrosAuditoria = z.object({
  desde: fecha,
  hasta: fecha,
  entidad: z.enum(ENTIDADES_AUDITADAS).nullable().catch(null),
  usuarioId: z.uuid().nullable().catch(null),
  pagina: z.coerce.number().int().min(1).max(10_000).catch(1),
});
export type FiltrosAuditoria = z.infer<typeof esquemaFiltrosAuditoria>;

export interface FilaAuditoria {
  id: string;
  fecha: Date;
  usuario: string | null;
  accion: AccionAuditoria;
  entidad: string;
  entidadId: string | null;
  antes: unknown;
  despues: unknown;
  ip: string | null;
}

export async function listarAuditoria(
  actor: Actor,
  filtros: FiltrosAuditoria,
): Promise<{ filas: FilaAuditoria[]; hayMas: boolean }> {
  autorizar(actor, "auditoria.ver");
  const { desde, hasta } = rangoLima(filtros.desde, filtros.hasta);
  const condiciones: SQL[] = [];
  if (desde) condiciones.push(gte(registroAuditoria.fecha, desde));
  if (hasta) condiciones.push(lt(registroAuditoria.fecha, hasta));
  if (filtros.entidad) condiciones.push(eq(registroAuditoria.entidad, filtros.entidad));
  if (filtros.usuarioId) condiciones.push(eq(registroAuditoria.usuarioId, filtros.usuarioId));

  const filas = await obtenerDb()
    .select({
      id: registroAuditoria.id,
      fecha: registroAuditoria.fecha,
      usuario: usuario.name,
      accion: registroAuditoria.accion,
      entidad: registroAuditoria.entidad,
      entidadId: registroAuditoria.entidadId,
      antes: registroAuditoria.antes,
      despues: registroAuditoria.despues,
      ip: registroAuditoria.ip,
    })
    .from(registroAuditoria)
    .leftJoin(usuario, eq(usuario.id, registroAuditoria.usuarioId))
    .where(and(...condiciones))
    .orderBy(desc(registroAuditoria.fecha), desc(registroAuditoria.id))
    .limit(POR_PAGINA + 1)
    .offset((filtros.pagina - 1) * POR_PAGINA);

  return { filas: filas.slice(0, POR_PAGINA), hayMas: filas.length > POR_PAGINA };
}

/** Para el filtro por usuario: todos, activos o no (la auditoría es histórica). */
export async function listarUsuariosAuditables(actor: Actor) {
  autorizar(actor, "auditoria.ver");
  return obtenerDb()
    .select({ id: usuario.id, nombre: usuario.name, usuario: usuario.username })
    .from(usuario)
    .orderBy(usuario.name);
}

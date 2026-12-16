// Recordatorios de temporada del CRM (docs/modulos/crm.md, sección 13.3; migración 0052): crearlos,
// editarlos, desactivarlos y la corrida anual que crea las tareas (worker, S12). Lee las ventas solo
// para elegir a quién; nunca las escribe.
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContacto,
  crmRecordatorio,
  crmRecordatorioCorrida,
  crmTarea,
  devolucionLinea,
  producto,
  sku,
  usuario,
  usuarioLocal,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq, gte, inArray, lte, max, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  comprasDelCliente,
  enPausaDeContacto,
  indicadoresCliente,
  telefonoWhatsapp,
} from "./reglas";
import {
  comprasEnVentanas,
  debeCorrerRecordatorio,
  elegirAsignada,
  ROLES_TAREA,
  validarRecordatorio,
  venceElTarea,
  ventanasDeRecordatorio,
  type CandidataTarea,
  type RolTarea,
} from "./seguimiento";
import { nombresDeLocales, parametrosA, ventasPorCliente } from "./servicio-crm";
import { pendientesPorPersona } from "./servicio-tareas";

const DIA_MS = 24 * 60 * 60 * 1000;

export const esquemaRecordatorio = z.object({
  nombre: z.string().trim().min(3).max(80),
  categorias: z.array(z.uuid()).max(50).default([]),
  marcas: z.array(z.uuid()).max(50).default([]),
  mesDesde: z.number().int(),
  mesHasta: z.number().int(),
  avisoDia: z.number().int(),
  avisoMes: z.number().int(),
  diasParaHacer: z.number().int().default(14),
  roles: z.array(z.enum(ROLES_TAREA)).min(1),
  localId: z.uuid().nullable().default(null),
  plantilla: z.string().trim().min(1).max(1000),
});
export type DatosRecordatorio = z.input<typeof esquemaRecordatorio>;

function validar(datos: DatosRecordatorio) {
  const d = esquemaRecordatorio.parse(datos);
  validarRecordatorio(d);
  if (d.categorias.length + d.marcas.length === 0) {
    throw new ErrorDeNegocio("RECORDATORIO_INVALIDO", "Elige al menos una categoría o una marca.");
  }
  return { ...d, roles: [...new Set(d.roles)] };
}

/** S10: crear (solo `admin`). */
export async function crearRecordatorio(
  actor: Actor,
  datos: DatosRecordatorio,
  ip: string | null = null,
): Promise<{ id: string }> {
  autorizar(actor, "crm.recordatorios");
  const d = validar(datos);
  return obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .insert(crmRecordatorio)
      .values({ ...d, createdBy: actor.id })
      .returning({ id: crmRecordatorio.id });
    if (!fila) throw new ErrorDeNegocio("INVARIANTE_ROTA", "No se guardó el recordatorio.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "crm_recordatorio",
      entidadId: fila.id,
      despues: d,
      ip,
    });
    return { id: fila.id };
  });
}

/** S13: editar no cambia las tareas ya creadas. */
export async function editarRecordatorio(
  actor: Actor,
  id: string,
  datos: DatosRecordatorio,
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "crm.recordatorios");
  const d = validar(datos);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(crmRecordatorio)
      .where(eq(crmRecordatorio.id, z.uuid().parse(id)))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("RECORDATORIO_NO_EXISTE", "Ese recordatorio no existe.");
    await tx
      .update(crmRecordatorio)
      .set({ ...d, updatedAt: new Date() })
      .where(eq(crmRecordatorio.id, antes.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "crm_recordatorio",
      entidadId: antes.id,
      despues: d,
      ip,
    });
  });
}

/** S13: se desactiva o reactiva; no se borra. */
export async function cambiarEstadoRecordatorio(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "crm.recordatorios");
  await obtenerDb().transaction(async (tx) => {
    const [r] = await tx
      .update(crmRecordatorio)
      .set({ activo, updatedAt: new Date() })
      .where(eq(crmRecordatorio.id, z.uuid().parse(id)))
      .returning({ id: crmRecordatorio.id });
    if (!r) throw new ErrorDeNegocio("RECORDATORIO_NO_EXISTE", "Ese recordatorio no existe.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "crm_recordatorio",
      entidadId: r.id,
      ip,
    });
  });
}

export interface RecordatorioCrm {
  id: string;
  nombre: string;
  categorias: string[];
  marcas: string[];
  mesDesde: number;
  mesHasta: number;
  avisoDia: number;
  avisoMes: number;
  diasParaHacer: number;
  roles: RolTarea[];
  localId: string | null;
  plantilla: string;
  activo: boolean;
  /** Años en que ya corrió, con cuántas tareas creó. */
  corridas: { anio: number; tareas: number }[];
}

export async function listarRecordatorios(actor: Actor): Promise<RecordatorioCrm[]> {
  autorizar(actor, "crm.recordatorios");
  const db = obtenerDb();
  const [filas, corridas] = await Promise.all([
    db.select().from(crmRecordatorio).orderBy(crmRecordatorio.nombre),
    db.select().from(crmRecordatorioCorrida),
  ]);
  return filas.map((r) => ({
    id: r.id,
    nombre: r.nombre,
    categorias: r.categorias,
    marcas: r.marcas,
    mesDesde: r.mesDesde,
    mesHasta: r.mesHasta,
    avisoDia: r.avisoDia,
    avisoMes: r.avisoMes,
    diasParaHacer: r.diasParaHacer,
    roles: r.roles as RolTarea[],
    localId: r.localId,
    plantilla: r.plantilla,
    activo: r.activo,
    corridas: corridas
      .filter((c) => c.recordatorioId === r.id)
      .map((c) => ({ anio: c.anio, tareas: c.tareas }))
      .sort((a, b) => b.anio - a.anio),
  }));
}

// --------------------------------------------------------------- Candidatas y reparto (S8)

/** Personas activas que pueden recibir tareas, con sus locales y pendientes. */
export async function candidatasTarea(db: Ejecutor): Promise<CandidataTarea[]> {
  const personas = await db
    .select({ id: usuario.id, nombre: usuario.name, rol: usuario.rol })
    .from(usuario)
    .where(
      and(
        eq(usuario.activo, true),
        inArray(usuario.rol, ["encargada", "vendedora", "ventas_online"]),
      ),
    );
  if (personas.length === 0) return [];
  const [locales, pendientes] = await Promise.all([
    db
      .select({ usuarioId: usuarioLocal.usuarioId, localId: usuarioLocal.localId })
      .from(usuarioLocal)
      .where(
        inArray(
          usuarioLocal.usuarioId,
          personas.map((p) => p.id),
        ),
      ),
    pendientesPorPersona(
      db,
      personas.map((p) => p.id),
    ),
  ]);
  return personas.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    rol: p.rol as RolTarea,
    locales: locales.filter((l) => l.usuarioId === p.id).map((l) => l.localId),
    pendientes: pendientes.get(p.id) ?? 0,
  }));
}

/** Llena una plantilla con el primer nombre y la tienda (como la regla 23). */
export function llenarPlantilla(plantilla: string, datos: { nombre: string; tienda: string }) {
  const primero = datos.nombre.trim().split(/\s+/)[0] ?? "";
  const nombre =
    primero.charAt(0).toLocaleUpperCase("es-PE") + primero.slice(1).toLocaleLowerCase("es-PE");
  return plantilla.replaceAll("{nombre}", nombre).replaceAll("{tienda}", datos.tienda);
}

/**
 * S3: clientes a los que se les puede escribir por marketing: activos, con consentimiento, celular
 * apto y que no sea el marcado como equivocado, fuera de la pausa de contacto.
 */
export async function clientesContactables(
  db: Ejecutor,
  ahora: Date,
  ids?: readonly string[],
): Promise<{ id: string; nombre: string; telefono: string }[]> {
  const pausa = (await parametrosA(db, ahora)).contactoPausaDias;
  const filas = await db
    .select({
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      ultimoContacto: max(clienteContacto.createdAt),
    })
    .from(cliente)
    .leftJoin(clienteContacto, eq(clienteContacto.clienteId, cliente.id))
    .where(
      and(
        eq(cliente.activo, true),
        eq(cliente.aceptaMarketing, true),
        ne(cliente.tipoDocumento, "0"),
        sql`${cliente.telefonoEquivocado} IS DISTINCT FROM ${cliente.telefono}`,
        ids === undefined ? undefined : inArray(cliente.id, [...ids]),
      ),
    )
    .groupBy(cliente.id);
  return filas.flatMap((f) =>
    f.telefono !== null &&
    telefonoWhatsapp(f.telefono) !== null &&
    !(pausa > 0 && enPausaDeContacto(f.ultimoContacto, ahora, pausa))
      ? [{ id: f.id, nombre: f.nombre, telefono: f.telefono }]
      : [],
  );
}

// ---------------------------------------------------------------- Corrida anual (S11 y S12)

type FilaRecordatorio = typeof crmRecordatorio.$inferSelect;

/** Compras con unidades netas en las categorías o marcas, por cliente, entre `desde` y `hasta`. */
async function comprasDeTemporada(
  db: Ejecutor,
  r: FilaRecordatorio,
  clienteIds: readonly string[],
  desde: string,
  hasta: string,
): Promise<Map<string, { fecha: Date; unidadesNetas: number }[]>> {
  const porCliente = new Map<string, { fecha: Date; unidadesNetas: number }[]>();
  if (clienteIds.length === 0) return porCliente;
  const devueltas = db
    .select({
      ventaLineaId: devolucionLinea.ventaLineaId,
      cantidad: sql<number>`sum(${devolucionLinea.cantidad})::int`.as("devueltas_cantidad"),
    })
    .from(devolucionLinea)
    .groupBy(devolucionLinea.ventaLineaId)
    .as("devueltas");
  const deLaTemporada = or(
    r.categorias.length > 0 ? inArray(producto.categoriaId, r.categorias) : undefined,
    r.marcas.length > 0 ? inArray(producto.marcaId, r.marcas) : undefined,
  );
  // Un día de margen a cada lado: la ventana es en días de Lima y se filtra al final.
  const filas = await db
    .select({
      clienteId: venta.clienteId,
      fecha: venta.fecha,
      netas: sql<number>`(${ventaLinea.cantidad} - coalesce(${devueltas.cantidad}, 0))::int`,
    })
    .from(ventaLinea)
    .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
    .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(devueltas, eq(devueltas.ventaLineaId, ventaLinea.id))
    .where(
      and(
        inArray(venta.clienteId, [...clienteIds]),
        ne(venta.estado, "anulada"),
        gte(venta.fecha, new Date(Date.parse(`${desde}T00:00:00-05:00`) - DIA_MS)),
        lte(venta.fecha, new Date(Date.parse(`${hasta}T23:59:59-05:00`) + DIA_MS)),
        deLaTemporada,
      ),
    );
  for (const f of filas) {
    const lista = porCliente.get(f.clienteId) ?? [];
    lista.push({ fecha: f.fecha, unidadesNetas: f.netas });
    porCliente.set(f.clienteId, lista);
  }
  return porCliente;
}

/** Crea las tareas de un recordatorio para el año dado, una vez (S11 y S12). */
async function generarTareasDeRecordatorio(
  tx: Ejecutor,
  r: FilaRecordatorio,
  anio: number,
  aviso: string,
  ahora: Date,
): Promise<number> {
  // Una corrida por año. Si ya corrió no se calcula nada; si dos corridas llegan juntas, la clave
  // primaria de la corrida (que es solo de insertar) frena a la segunda antes de crear tareas.
  const previa = await tx
    .select({ anio: crmRecordatorioCorrida.anio })
    .from(crmRecordatorioCorrida)
    .where(
      and(eq(crmRecordatorioCorrida.recordatorioId, r.id), eq(crmRecordatorioCorrida.anio, anio)),
    );
  if (previa.length > 0) return 0;

  const ventanas = ventanasDeRecordatorio(r, anio);
  const desde = ventanas.map((v) => v.desde).sort()[0]!;
  const hasta = ventanas
    .map((v) => v.hasta)
    .sort()
    .at(-1)!;
  const contactables = await clientesContactables(tx, ahora);
  const temporada = await comprasDeTemporada(
    tx,
    r,
    contactables.map((c) => c.id),
    desde,
    hasta,
  );
  const elegibles = contactables.filter((c) =>
    comprasEnVentanas(temporada.get(c.id) ?? [], ventanas),
  );
  const ventas = await ventasPorCliente(
    tx,
    elegibles.map((c) => c.id),
  );
  const [candidatas, nombres] = await Promise.all([candidatasTarea(tx), nombresDeLocales(tx)]);
  const venceEl = venceElTarea(aviso, r.diasParaHacer);
  const filas: (typeof crmTarea.$inferInsert)[] = [];
  for (const c of elegibles) {
    const ind = indicadoresCliente(comprasDelCliente(ventas.get(c.id) ?? []), ahora);
    if (r.localId !== null && ind.localPrincipal !== r.localId) continue;
    const asignada = elegirAsignada({
      canalPrincipal: ind.canalPrincipal,
      localPrincipal: ind.localPrincipal,
      roles: r.roles as RolTarea[],
      candidatas,
    });
    const elegida = candidatas.find((k) => k.id === asignada);
    if (elegida) elegida.pendientes++;
    filas.push({
      clienteId: c.id,
      asignadaA: asignada,
      localId: ind.localPrincipal,
      origen: "recordatorio",
      recordatorioId: r.id,
      recordatorioAnio: anio,
      motivo: r.nombre.length >= 5 ? r.nombre : `Recordatorio: ${r.nombre}`,
      mensaje: llenarPlantilla(r.plantilla, {
        nombre: c.nombre,
        tienda: (ind.localPrincipal && nombres.get(ind.localPrincipal)) || "Aspire",
      }),
      venceEl,
      createdAt: ahora,
      updatedAt: ahora,
    });
  }
  const insertada = await tx
    .insert(crmRecordatorioCorrida)
    .values({ recordatorioId: r.id, anio, corridaEn: ahora, tareas: filas.length })
    .onConflictDoNothing()
    .returning({ anio: crmRecordatorioCorrida.anio });
  if (insertada.length === 0) return 0;
  // Con la corrida ya tomada, ninguna tarea de este recordatorio y año existe: entran todas.
  let creadas = 0;
  for (let i = 0; i < filas.length; i += 500) {
    const hechas = await tx
      .insert(crmTarea)
      .values(filas.slice(i, i + 500))
      .returning({ id: crmTarea.id });
    creadas += hechas.length;
  }
  return creadas;
}

/**
 * S12: la tarea diaria del worker. Cada recordatorio activo cuyo aviso de este año ya llegó y no
 * corrió crea sus tareas, cada uno en su transacción. Devuelve solo cuentas.
 */
export async function correrRecordatorios(
  ahora: Date = new Date(),
): Promise<{ recordatorios: number; tareas: number }> {
  const db = obtenerDb();
  const hoy = diaEnLima(ahora);
  const [activos, corridas] = await Promise.all([
    db.select().from(crmRecordatorio).where(eq(crmRecordatorio.activo, true)),
    db.select().from(crmRecordatorioCorrida),
  ]);
  let recordatorios = 0;
  let tareas = 0;
  for (const r of activos) {
    const anios = corridas.filter((c) => c.recordatorioId === r.id).map((c) => c.anio);
    const toca = debeCorrerRecordatorio(r, hoy, anios, { creadoEl: diaEnLima(r.createdAt) });
    if (!toca) continue;
    tareas += await db.transaction((tx) =>
      generarTareasDeRecordatorio(tx, r, toca.anio, toca.aviso, ahora),
    );
    recordatorios++;
  }
  return { recordatorios, tareas };
}

/** S12: «Correr ahora» (admin): este año, con fecha de aviso hoy, si aún no corrió. */
export async function correrRecordatorioAhora(
  actor: Actor,
  id: string,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ tareas: number }> {
  autorizar(actor, "crm.recordatorios");
  const hoy = diaEnLima(ahora);
  const anio = Number(hoy.slice(0, 4));
  return obtenerDb().transaction(async (tx) => {
    const [r] = await tx
      .select()
      .from(crmRecordatorio)
      .where(eq(crmRecordatorio.id, z.uuid().parse(id)))
      .for("update");
    if (!r) throw new ErrorDeNegocio("RECORDATORIO_NO_EXISTE", "Ese recordatorio no existe.");
    if (!r.activo) {
      throw new ErrorDeNegocio("RECORDATORIO_INACTIVO", "Ese recordatorio está desactivado.");
    }
    const [ya] = await tx
      .select({ anio: crmRecordatorioCorrida.anio })
      .from(crmRecordatorioCorrida)
      .where(
        and(eq(crmRecordatorioCorrida.recordatorioId, r.id), eq(crmRecordatorioCorrida.anio, anio)),
      );
    if (ya) {
      throw new ErrorDeNegocio("RECORDATORIO_YA_CORRIO", `Este recordatorio ya corrió en ${anio}.`);
    }
    const tareas = await generarTareasDeRecordatorio(tx, r, anio, hoy, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "crm_recordatorio_corrida",
      entidadId: r.id,
      despues: { anio, tareas },
      ip,
    });
    return { tareas };
  });
}

// Maestros de organización (docs/modulos/acceso.md, sección 6). Solo `maestros.gestionar`
// (admin). Nada se borra: se desactiva. Cada cambio queda en la auditoría.
import { obtenerDb } from "@aspire/db";
import { almacen, caja, empresa, local, serie } from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { autorizar, ROLES_CON_LOCAL, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { actualizarDisponibilidadDeLocal } from "../inventario/disponibilidad-web";
import {
  esquemaCaja,
  esquemaCuentasDePago,
  esquemaDatosLocal,
  esquemaEmpresa,
  esquemaLocal,
  esquemaSerie,
  validarDestinoSerie,
  type CanalLocalVirtual,
  type CuentasDePago,
  type DatosEmpresa,
  type DatosLocal,
  type NuevoLocal,
} from "./reglas";
import type { TipoDocumentoSerie } from "./validaciones";

type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

// ── Empresa ─────────────────────────────────────────────────────────────────

export async function obtenerEmpresa(actor: Actor): Promise<DatosEmpresa | null> {
  autorizar(actor, "maestros.gestionar");
  const [fila] = await obtenerDb()
    .select({
      ruc: empresa.ruc,
      razonSocial: empresa.razonSocial,
      nombreComercial: empresa.nombreComercial,
      direccionFiscal: empresa.direccionFiscal,
      ubigeo: empresa.ubigeo,
    })
    .from(empresa);
  return fila ?? null;
}

export async function guardarEmpresa(
  actor: Actor,
  entrada: DatosEmpresa,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaEmpresa.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(empresa).for("update");
    if (antes) {
      await tx.update(empresa).set(datos).where(eq(empresa.id, antes.id));
    } else {
      await tx.insert(empresa).values({ ...datos, createdBy: actor.id });
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: antes ? "modificar" : "crear",
      entidad: "empresa",
      entidadId: antes?.id ?? null,
      antes: antes
        ? {
            ruc: antes.ruc,
            razonSocial: antes.razonSocial,
            nombreComercial: antes.nombreComercial,
            direccionFiscal: antes.direccionFiscal,
            ubigeo: antes.ubigeo,
          }
        : undefined,
      despues: datos,
      ip,
    });
  });
}

/** Los números de Yape y Plin de la empresa, para el mensaje de pago de los pedidos por chat. */
export async function obtenerCuentasDePago(actor: Actor): Promise<CuentasDePago | null> {
  autorizar(actor, "maestros.gestionar");
  const [fila] = await obtenerDb()
    .select({ yape: empresa.yapeNumero, plin: empresa.plinNumero })
    .from(empresa);
  return fila ?? null;
}

/** Guarda los números de Yape y Plin (vacío = sin cuenta). Requiere que la empresa ya exista. */
export async function guardarCuentasDePago(
  actor: Actor,
  entrada: { yape: string; plin: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaCuentasDePago.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(empresa).for("update");
    if (!antes) {
      throw new ErrorDeNegocio("EMPRESA_NO_EXISTE", "Guarda primero los datos de la empresa.");
    }
    await tx
      .update(empresa)
      .set({ yapeNumero: datos.yape, plinNumero: datos.plin, updatedAt: new Date() })
      .where(eq(empresa.id, antes.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "empresa",
      entidadId: antes.id,
      antes: { yape: antes.yapeNumero, plin: antes.plinNumero },
      despues: datos,
      ip,
    });
  });
}

// ── Locales ─────────────────────────────────────────────────────────────────

export interface LocalResumen {
  id: string;
  codigo: string;
  nombre: string;
  tipo: "tienda" | "almacen" | "virtual";
  /** Solo en un local virtual. */
  canalVirtual: CanalLocalVirtual | null;
  direccion: string;
  ubigeo: string;
  codigoEstablecimientoSunat: string;
  horarioAtencion: string | null;
  activo: boolean;
}

const columnasLocal = {
  id: local.id,
  codigo: local.codigo,
  nombre: local.nombre,
  tipo: local.tipo,
  canalVirtual: local.canalVirtual,
  direccion: local.direccion,
  ubigeo: local.ubigeo,
  codigoEstablecimientoSunat: local.codigoEstablecimientoSunat,
  horarioAtencion: local.horarioAtencion,
  activo: local.activo,
};

/** El horario es de las tiendas: es donde se recoge un pedido web (recojo-tienda.md, 2.2). */
function exigirHorarioDeTienda(tipo: string, horario: string | null | undefined): void {
  if (horario && tipo !== "tienda") {
    throw new ErrorDeNegocio("HORARIO_SOLO_TIENDA", "Solo una tienda lleva horario de atención.");
  }
}

export async function listarLocales(actor: Actor): Promise<LocalResumen[]> {
  autorizar(actor, "maestros.gestionar");
  return obtenerDb().select(columnasLocal).from(local).orderBy(asc(local.codigo));
}

export interface TiendaDelActor {
  id: string;
  codigo: string;
  nombre: string;
}

/**
 * Las tiendas activas con que trabaja el usuario, para el selector de tienda activa del ERP: las
 * asignadas a una encargada o vendedora; todas para los demás roles. No es un permiso: cada
 * pantalla sigue autorizando por rol y local (docs/modulos/pos.md, sección 3).
 */
export async function listarTiendasDelActor(actor: Actor): Promise<TiendaDelActor[]> {
  const filas = await obtenerDb()
    .select({ id: local.id, codigo: local.codigo, nombre: local.nombre })
    .from(local)
    .where(and(eq(local.tipo, "tienda"), eq(local.activo, true)))
    .orderBy(asc(local.codigo));
  return ROLES_CON_LOCAL.includes(actor.rol)
    ? filas.filter((t) => actor.locales.includes(t.id))
    : filas;
}

export interface CajaResumen {
  id: string;
  nombre: string;
  activo: boolean;
}

export interface SerieResumen {
  id: string;
  tipoDocumento: TipoDocumentoSerie;
  serie: string;
  cajaId: string | null;
  ultimoCorrelativo: number;
  activo: boolean;
}

export interface LocalDetalle extends LocalResumen {
  cajas: CajaResumen[];
  series: SerieResumen[];
}

export async function obtenerLocal(actor: Actor, id: string): Promise<LocalDetalle> {
  autorizar(actor, "maestros.gestionar");
  const db = obtenerDb();
  const [fila] = await db.select(columnasLocal).from(local).where(eq(local.id, id));
  if (!fila) throw new ErrorDeNegocio("LOCAL_NO_EXISTE", "Ese local no existe.");
  const cajas = await db
    .select({ id: caja.id, nombre: caja.nombre, activo: caja.activo })
    .from(caja)
    .where(eq(caja.localId, id))
    .orderBy(asc(caja.nombre));
  const series = await db
    .select({
      id: serie.id,
      tipoDocumento: serie.tipoDocumento,
      serie: serie.serie,
      cajaId: serie.cajaId,
      ultimoCorrelativo: serie.ultimoCorrelativo,
      activo: serie.activo,
    })
    .from(serie)
    .where(eq(serie.localId, id))
    .orderBy(asc(serie.tipoDocumento), asc(serie.serie));
  return { ...fila, cajas, series };
}

const errorCanalDuplicado = (canal: CanalLocalVirtual | null | undefined) =>
  new ErrorDeNegocio(
    "CANAL_VIRTUAL_DUPLICADO",
    canal === "web"
      ? "Ya hay un local activo para la tienda web."
      : "Ya hay un local activo para las ventas por chat.",
  );

/**
 * Crea el local y su almacén principal en la misma transacción. Un local virtual (ventas por chat
 * o tienda web) nace sin almacén: vende desde el que reservó el pedido.
 */
export async function crearLocal(
  actor: Actor,
  entrada: NuevoLocal,
  ip: string | null,
): Promise<string> {
  return obtenerDb().transaction((tx) => crearLocalEn(tx, actor, entrada, ip));
}

/** `crearLocal` dentro de una transacción ya abierta. */
export async function crearLocalEn(
  tx: Tx,
  actor: Actor,
  entrada: NuevoLocal,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaLocal.parse(entrada);
  exigirHorarioDeTienda(datos.tipo, datos.horarioAtencion);
  try {
    const [creado] = await tx
      .insert(local)
      .values({ ...datos, createdBy: actor.id })
      .returning({ id: local.id });
    if (!creado) throw new Error("No se pudo crear el local.");
    const [principal] =
      datos.tipo === "virtual"
        ? []
        : await tx
            .insert(almacen)
            .values({
              localId: creado.id,
              nombre: "Principal",
              tipo: "normal",
              createdBy: actor.id,
            })
            .returning({ id: almacen.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "local",
      entidadId: creado.id,
      despues: { ...datos, almacenPrincipal: principal?.id },
      ip,
    });
    return creado.id;
  } catch (error) {
    if (esUnicoDuplicado(error, "local_un_virtual_activo_por_canal")) {
      throw errorCanalDuplicado(datos.canalVirtual);
    }
    if (esUnicoDuplicado(error, "local_codigo_unique")) {
      throw new ErrorDeNegocio("LOCAL_DUPLICADO", "Ya existe un local con ese código.");
    }
    if (esUnicoDuplicado(error, "local_establecimiento_unico")) {
      throw new ErrorDeNegocio(
        "ESTABLECIMIENTO_DUPLICADO",
        "Ese código de establecimiento SUNAT ya lo usa otro local.",
      );
    }
    throw error;
  }
}

async function leerLocal(tx: Tx, id: string) {
  const [fila] = await tx.select(columnasLocal).from(local).where(eq(local.id, id)).for("update");
  if (!fila) throw new ErrorDeNegocio("LOCAL_NO_EXISTE", "Ese local no existe.");
  return fila;
}

/**
 * Nombre, dirección, ubigeo y horario. El código, el tipo y el código de establecimiento SUNAT no
 * cambian después de crear el local: los documentos emitidos dependen de ellos.
 */
export async function editarLocal(
  actor: Actor,
  id: string,
  entrada: DatosLocal,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaDatosLocal.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const antes = await leerLocal(tx, id);
    exigirHorarioDeTienda(antes.tipo, datos.horarioAtencion);
    await tx.update(local).set(datos).where(eq(local.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "local",
      entidadId: id,
      antes: {
        nombre: antes.nombre,
        direccion: antes.direccion,
        ubigeo: antes.ubigeo,
        horarioAtencion: antes.horarioAtencion,
      },
      despues: datos,
      ip,
    });
  });
}

export async function cambiarEstadoLocal(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const antes = await leerLocal(tx, id);
    if (antes.activo === activo) return;
    try {
      await tx.update(local).set({ activo }).where(eq(local.id, id));
    } catch (error) {
      if (esUnicoDuplicado(error, "local_un_virtual_activo_por_canal")) {
        throw errorCanalDuplicado(antes.canalVirtual);
      }
      throw error;
    }
    await actualizarDisponibilidadDeLocal(tx, id);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "local",
      entidadId: id,
      antes: { activo: antes.activo },
      despues: { activo },
      ip,
    });
  });
}

// ── Cajas ───────────────────────────────────────────────────────────────────

export async function crearCaja(
  actor: Actor,
  localId: string,
  entrada: { nombre: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const { nombre } = esquemaCaja.parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const elLocal = await leerLocal(tx, localId);
      if (elLocal.tipo !== "tienda") {
        throw new ErrorDeNegocio("CAJA_SOLO_TIENDA", "Solo las tiendas tienen caja.");
      }
      if (!elLocal.activo) {
        throw new ErrorDeNegocio("LOCAL_INACTIVO", "El local está desactivado.");
      }
      const [creada] = await tx
        .insert(caja)
        .values({ localId, nombre, createdBy: actor.id })
        .returning({ id: caja.id });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "caja",
        entidadId: creada?.id ?? null,
        despues: { localId, nombre },
        ip,
      });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "caja_nombre_por_local")) {
      throw new ErrorDeNegocio("CAJA_DUPLICADA", "Ese local ya tiene una caja con ese nombre.");
    }
    throw error;
  }
}

export async function cambiarEstadoCaja(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(caja).where(eq(caja.id, id)).for("update");
    if (!antes) throw new ErrorDeNegocio("CAJA_NO_EXISTE", "Esa caja no existe.");
    if (antes.activo === activo) return;
    await tx.update(caja).set({ activo }).where(eq(caja.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "caja",
      entidadId: id,
      antes: { activo: antes.activo },
      despues: { activo },
      ip,
    });
  });
}

// ── Series ──────────────────────────────────────────────────────────────────

/** Una serie nueva empieza en correlativo 0. Su código no se edita: solo se desactiva. */
export async function crearSerie(
  actor: Actor,
  localId: string,
  entrada: { tipoDocumento: TipoDocumentoSerie; serie: string; cajaId: string | null },
  ip: string | null,
): Promise<void> {
  await obtenerDb().transaction((tx) => crearSerieEn(tx, actor, localId, entrada, ip));
}

/** `crearSerie` dentro de una transacción ya abierta. */
export async function crearSerieEn(
  tx: Tx,
  actor: Actor,
  localId: string,
  entrada: { tipoDocumento: TipoDocumentoSerie; serie: string; cajaId: string | null },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaSerie.parse(entrada);
  const elLocal = await leerLocal(tx, localId);
  const motivo = validarDestinoSerie(datos.tipoDocumento, entrada.cajaId !== null, elLocal.tipo);
  if (motivo) throw new ErrorDeNegocio("SERIE_DESTINO", motivo);
  if (!elLocal.activo) throw new ErrorDeNegocio("LOCAL_INACTIVO", "El local está desactivado.");
  if (entrada.cajaId) {
    const [laCaja] = await tx
      .select({ id: caja.id })
      .from(caja)
      .where(and(eq(caja.id, entrada.cajaId), eq(caja.localId, localId), eq(caja.activo, true)));
    if (!laCaja) {
      throw new ErrorDeNegocio("CAJA_INVALIDA", "La caja no es de este local o está desactivada.");
    }
  }
  try {
    const [creada] = await tx
      .insert(serie)
      .values({ localId, cajaId: entrada.cajaId, ...datos, createdBy: actor.id })
      .returning({ id: serie.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "serie",
      entidadId: creada?.id ?? null,
      despues: { localId, cajaId: entrada.cajaId, ...datos },
      ip,
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "serie_unica_por_tipo")) {
      throw new ErrorDeNegocio(
        "SERIE_DUPLICADA",
        "Esa serie ya existe para ese tipo de documento.",
      );
    }
    throw error;
  }
}

export async function cambiarEstadoSerie(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(serie).where(eq(serie.id, id)).for("update");
    if (!antes) throw new ErrorDeNegocio("SERIE_NO_EXISTE", "Esa serie no existe.");
    if (antes.activo === activo) return;
    await tx.update(serie).set({ activo }).where(eq(serie.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "serie",
      entidadId: id,
      antes: { activo: antes.activo },
      despues: { activo },
      ip,
    });
  });
}

/**
 * Unidades por SKU que cada tienda se guarda y la web no ofrece (docs/modulos/tienda.md, sección
 * 4.6). Parámetro de Empresa; sin empresa cargada vale 1.
 */
export async function unidadesGuardadasWeb(tx: Tx): Promise<number> {
  const [fila] = await tx.select({ unidades: empresa.unidadesGuardadasWeb }).from(empresa);
  return fila?.unidades ?? 1;
}

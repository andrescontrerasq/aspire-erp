// Servicios del tarifario de envío (docs/modulos/envios.md, secciones 5 a 7).
// Gestión con `envios.gestionar` (solo admin); ver el tarifario, con `pedidos.crear` o
// `pedidos.ver`; cotizar, sin actor (lo llama la API de la tienda y el pedido).
import { obtenerDb } from "@aspire/db";
import { tarifaEnvio, zonaEnvio, zonaEnvioDestino } from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { aTexto, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { encolarEvento } from "../tienda/servicio-outbox";
import {
  cotizarEnvio,
  destinoPorNombre,
  nombreDeDestino,
  tarifaVigente,
  textoPlazo,
  TIPOS_ZONA_ENVIO,
  validarAgregarDestino,
  validarDestinoEnZona,
  validarNombreZona,
  validarTarifa,
  type CotizacionEnvio,
  type EntradaCotizacionEnvio,
  type TarifaEnvio,
  type TipoZonaEnvio,
  type ZonaEnvio,
} from "./reglas";

type BaseDatos = ReturnType<typeof obtenerDb>;
type Tx = Parameters<Parameters<BaseDatos["transaction"]>[0]>[0];
type Lector = Pick<BaseDatos, "select">;

const MONTO = /^\d+(\.\d{1,2})?$/;

export const esquemaTarifaEnvio = z.object({
  tarifa: z.string().trim().regex(MONTO),
  envioGratisDesde: z.string().trim().regex(MONTO).nullable(),
  diasMin: z.number().int(),
  diasMax: z.number().int(),
});
export type EntradaTarifaEnvio = z.input<typeof esquemaTarifaEnvio>;

export const esquemaZonaNueva = esquemaTarifaEnvio.extend({
  nombre: z.string().max(80),
  tipo: z.enum(TIPOS_ZONA_ENVIO),
});
export type EntradaZonaNueva = z.input<typeof esquemaZonaNueva>;

const esquemaCodigos = z.array(z.string().trim().min(1)).min(1).max(100);

function filaATarifa(f: TarifaEnvio): TarifaEnvio {
  return {
    tarifa: f.tarifa,
    envioGratisDesde: f.envioGratisDesde,
    diasMin: f.diasMin,
    diasMax: f.diasMax,
    vigenteDesde: f.vigenteDesde,
    vigenteHasta: f.vigenteHasta,
  };
}

/** El tarifario completo (zonas, destinos y todas las tarifas), para cotizar. */
export async function leerTarifario(db: Lector = obtenerDb()): Promise<ZonaEnvio[]> {
  // Columna por columna: `aspire_api` (la cotización de la tienda) solo puede leer estas, sin
  // quién creó cada fila (migración 0038; rol-api.integracion.test.ts lo fija).
  const [zonas, destinos, tarifas] = await Promise.all([
    db
      .select({
        id: zonaEnvio.id,
        nombre: zonaEnvio.nombre,
        tipo: zonaEnvio.tipo,
        activa: zonaEnvio.activa,
      })
      .from(zonaEnvio)
      .orderBy(asc(zonaEnvio.nombre)),
    db
      .select({ codigo: zonaEnvioDestino.codigo, zonaId: zonaEnvioDestino.zonaId })
      .from(zonaEnvioDestino),
    db
      .select({
        zonaId: tarifaEnvio.zonaId,
        tarifa: tarifaEnvio.tarifa,
        envioGratisDesde: tarifaEnvio.envioGratisDesde,
        diasMin: tarifaEnvio.diasMin,
        diasMax: tarifaEnvio.diasMax,
        vigenteDesde: tarifaEnvio.vigenteDesde,
        vigenteHasta: tarifaEnvio.vigenteHasta,
      })
      .from(tarifaEnvio)
      .orderBy(asc(tarifaEnvio.vigenteDesde)),
  ]);
  return zonas.map((z) => ({
    id: z.id,
    nombre: z.nombre,
    tipo: z.tipo,
    activa: z.activa,
    destinos: destinos.filter((d) => d.zonaId === z.id).map((d) => d.codigo),
    tarifas: tarifas.filter((t) => t.zonaId === z.id).map(filaATarifa),
  }));
}

/** La entrada de `cotizarEnvio` con la hora opcional (por defecto, ahora). */
export type EntradaCotizacionSinHora = EntradaCotizacionEnvio extends infer E
  ? E extends { ahora: Date }
    ? Omit<E, "ahora"> & { ahora?: Date }
    : never
  : never;

/** Cotiza con el tarifario de la base (la misma función que usará `POST /v1/pedidos`). */
export async function cotizarEnvioActual(
  entrada: EntradaCotizacionSinHora,
  db: Lector = obtenerDb(),
): Promise<CotizacionEnvio> {
  const ahora = entrada.ahora ?? new Date();
  return cotizarEnvio({ ...entrada, ahora }, await leerTarifario(db));
}

export type SugerenciaEnvio =
  | { tipo: "no_reconocido" }
  | { tipo: "sin_cobertura"; destino: string; mensaje: string }
  | {
      tipo: "tarifa";
      destino: string;
      zona: string;
      /** La tarifa de la zona (sin nada gratis). */
      bruto: string;
      /** Lo que se precarga: la tarifa, o 0.00 si el envío es gratis por monto. */
      costo: string;
      motivo: "tarifa" | "monto";
      plazo: string;
      envioGratisDesde: string | null;
    };

/**
 * La tarifa del tarifario para el distrito que escribió la vendedora online (E2): el
 * formulario la precarga y ella puede escribir otro monto. El cupón de envío gratis lo
 * aplica la cotización del pedido, no esta función.
 */
export async function sugerirEnvioChat(
  actor: Actor,
  entrada: { distrito: string; totalProductos: string },
  ahora: Date = new Date(),
): Promise<SugerenciaEnvio> {
  autorizarVer(actor, ahora);
  const e = z
    .object({ distrito: z.string().max(80), totalProductos: z.string().trim().regex(MONTO) })
    .parse(entrada);
  const destino = destinoPorNombre(e.distrito);
  if (!destino) return { tipo: "no_reconocido" };
  const zonas = await leerTarifario();
  try {
    const c = cotizarEnvio(
      { entrega: "despacho", destino, totalProductos: e.totalProductos, ahora },
      zonas,
    );
    const zona = zonas.find((x) => x.id === c.zona?.id);
    const vigente = zona ? tarifaVigente(zona.tarifas, ahora) : null;
    return {
      tipo: "tarifa",
      destino: nombreDeDestino(destino),
      zona: c.zona?.nombre ?? "",
      bruto: c.bruto,
      costo: c.costo,
      motivo: c.motivo === "monto" ? "monto" : "tarifa",
      plazo: c.plazo?.texto ?? "",
      envioGratisDesde: vigente?.envioGratisDesde ?? null,
    };
  } catch (error) {
    if (error instanceof ErrorDeNegocio && error.codigo === "ENVIO_SIN_COBERTURA") {
      return { tipo: "sin_cobertura", destino: nombreDeDestino(destino), mensaje: error.message };
    }
    throw error;
  }
}

export interface ZonaParaVer {
  id: string;
  nombre: string;
  tipo: TipoZonaEnvio;
  activa: boolean;
  destinos: { codigo: string; nombre: string }[];
  vigente: {
    tarifa: string;
    envioGratisDesde: string | null;
    plazo: string;
    diasMin: number;
    diasMax: number;
    vigenteDesde: Date;
  } | null;
}

function autorizarVer(actor: Actor, ahora: Date): void {
  if (
    puedeEnAlgunLocal(actor, "pedidos.crear", ahora) ||
    puedeEnAlgunLocal(actor, "pedidos.ver", ahora)
  ) {
    return;
  }
  autorizar(actor, "envios.gestionar", { ahora });
}

/** El tarifario para la pantalla y para responder por chat (sin quién lo creó). */
export async function verTarifario(actor: Actor, ahora: Date = new Date()): Promise<ZonaParaVer[]> {
  autorizarVer(actor, ahora);
  const zonas = await leerTarifario();
  return zonas.map((z) => {
    const t = tarifaVigente(z.tarifas, ahora);
    return {
      id: z.id,
      nombre: z.nombre,
      tipo: z.tipo,
      activa: z.activa,
      destinos: z.destinos
        .map((codigo) => ({ codigo, nombre: nombreDeDestino(codigo) }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, "es-PE")),
      vigente: t && {
        tarifa: t.tarifa,
        envioGratisDesde: t.envioGratisDesde,
        plazo: textoPlazo(t.diasMin, t.diasMax),
        diasMin: t.diasMin,
        diasMax: t.diasMax,
        vigenteDesde: t.vigenteDesde,
      },
    };
  });
}

/** Historial de tarifas de una zona, de la más nueva a la más vieja. */
export async function historialTarifasEnvio(actor: Actor, zonaId: string) {
  autorizar(actor, "envios.gestionar");
  return obtenerDb()
    .select({
      id: tarifaEnvio.id,
      tarifa: tarifaEnvio.tarifa,
      envioGratisDesde: tarifaEnvio.envioGratisDesde,
      diasMin: tarifaEnvio.diasMin,
      diasMax: tarifaEnvio.diasMax,
      vigenteDesde: tarifaEnvio.vigenteDesde,
      vigenteHasta: tarifaEnvio.vigenteHasta,
      createdBy: tarifaEnvio.createdBy,
    })
    .from(tarifaEnvio)
    .where(eq(tarifaEnvio.zonaId, zonaId))
    .orderBy(desc(tarifaEnvio.vigenteDesde));
}

function normalizarTarifa(entrada: EntradaTarifaEnvio) {
  const e = esquemaTarifaEnvio.parse(entrada);
  const datos = {
    tarifa: aTexto(monto(e.tarifa)),
    envioGratisDesde: e.envioGratisDesde === null ? null : aTexto(monto(e.envioGratisDesde)),
    diasMin: e.diasMin,
    diasMax: e.diasMax,
  };
  validarTarifa(datos);
  return datos;
}

/** Publica la zona a la tienda (evento `tarifa_envio`), dentro de la transacción del cambio. */
async function publicarZona(tx: Tx, zonaId: string, ahora: Date): Promise<void> {
  const [z] = await tx.select().from(zonaEnvio).where(eq(zonaEnvio.id, zonaId));
  if (!z) return;
  const [destinos, tarifas] = await Promise.all([
    tx
      .select({ codigo: zonaEnvioDestino.codigo })
      .from(zonaEnvioDestino)
      .where(eq(zonaEnvioDestino.zonaId, zonaId))
      .orderBy(asc(zonaEnvioDestino.codigo)),
    tx
      .select()
      .from(tarifaEnvio)
      .where(and(eq(tarifaEnvio.zonaId, zonaId), isNull(tarifaEnvio.vigenteHasta))),
  ]);
  const t = z.activa ? tarifaVigente(tarifas.map(filaATarifa), ahora) : null;
  await encolarEvento(tx, {
    tipo: "tarifa_envio",
    entidadId: zonaId,
    datos: {
      nombre: z.nombre,
      tipo: z.tipo,
      destinos: destinos.map((d) => d.codigo),
      tarifa: t?.tarifa ?? null,
      envio_gratis_desde: t?.envioGratisDesde ?? null,
      plazo_dias_min: t?.diasMin ?? null,
      plazo_dias_max: t?.diasMax ?? null,
      activo: z.activa,
    },
  });
}

function rechazarNombreRepetido(error: unknown, nombre: string): never {
  if (esUnicoDuplicado(error, "zona_envio_nombre_unico")) {
    throw new ErrorDeNegocio("ENVIO_ZONA_REPETIDA", `Ya existe la zona «${nombre}»`);
  }
  throw error;
}

async function zonaBloqueada(tx: Tx, zonaId: string) {
  const [z] = await tx.select().from(zonaEnvio).where(eq(zonaEnvio.id, zonaId)).for("update");
  if (!z) throw new ErrorDeNegocio("ENVIO_ZONA_NO_EXISTE", "La zona de envío no existe");
  return z;
}

/** Crea una zona con su primera tarifa (EN-28 a EN-31). */
export async function crearZonaEnvio(
  actor: Actor,
  entrada: EntradaZonaNueva,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  autorizar(actor, "envios.gestionar", { ahora });
  const e = esquemaZonaNueva.parse(entrada);
  const tarifa = normalizarTarifa(e);
  return obtenerDb().transaction(async (tx) => {
    const existentes = await tx
      .select({ id: zonaEnvio.id, nombre: zonaEnvio.nombre })
      .from(zonaEnvio);
    const nombre = validarNombreZona(e.nombre, existentes);
    const [z] = await tx
      .insert(zonaEnvio)
      .values({ nombre, tipo: e.tipo, activa: true, createdBy: actor.id })
      .returning({ id: zonaEnvio.id })
      .catch((error: unknown) => rechazarNombreRepetido(error, nombre));
    if (!z) throw new Error("No se pudo crear la zona de envío.");
    const [t] = await tx
      .insert(tarifaEnvio)
      .values({ zonaId: z.id, ...tarifa, vigenteDesde: ahora, createdBy: actor.id })
      .returning({ id: tarifaEnvio.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "zona_envio",
      entidadId: z.id,
      despues: { nombre, tipo: e.tipo, tarifa, tarifaId: t?.id },
    });
    await publicarZona(tx, z.id, ahora);
    return { id: z.id };
  });
}

/** Cambia el nombre o activa y desactiva una zona (sin borrarla). */
export async function cambiarZonaEnvio(
  actor: Actor,
  zonaId: string,
  cambios: { nombre?: string; activa?: boolean },
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "envios.gestionar", { ahora });
  await obtenerDb().transaction(async (tx) => {
    const antes = await zonaBloqueada(tx, zonaId);
    const existentes = await tx
      .select({ id: zonaEnvio.id, nombre: zonaEnvio.nombre })
      .from(zonaEnvio);
    const nombre =
      cambios.nombre === undefined
        ? antes.nombre
        : validarNombreZona(cambios.nombre, existentes, zonaId);
    const activa = cambios.activa ?? antes.activa;
    if (nombre === antes.nombre && activa === antes.activa) return;
    await tx
      .update(zonaEnvio)
      .set({ nombre, activa, updatedAt: ahora })
      .where(eq(zonaEnvio.id, zonaId))
      .catch((error: unknown) => rechazarNombreRepetido(error, nombre));
    const accion = activa === antes.activa ? "modificar" : activa ? "reactivar" : "desactivar";
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion,
      entidad: "zona_envio",
      entidadId: zonaId,
      antes: { nombre: antes.nombre, activa: antes.activa },
      despues: { nombre, activa },
    });
    await publicarZona(tx, zonaId, ahora);
  });
}

/** Cambia la tarifa: cierra la vigente y crea otra desde ahora (EN-24, E5). */
export async function cambiarTarifaEnvio(
  actor: Actor,
  zonaId: string,
  entrada: EntradaTarifaEnvio,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  autorizar(actor, "envios.gestionar", { ahora });
  const tarifa = normalizarTarifa(entrada);
  return obtenerDb().transaction(async (tx) => {
    await zonaBloqueada(tx, zonaId);
    const [anterior] = await tx
      .select()
      .from(tarifaEnvio)
      .where(and(eq(tarifaEnvio.zonaId, zonaId), isNull(tarifaEnvio.vigenteHasta)));
    if (anterior) {
      await tx
        .update(tarifaEnvio)
        .set({ vigenteHasta: ahora })
        .where(eq(tarifaEnvio.id, anterior.id));
    }
    const [nueva] = await tx
      .insert(tarifaEnvio)
      .values({ zonaId, ...tarifa, vigenteDesde: ahora, createdBy: actor.id })
      .returning({ id: tarifaEnvio.id });
    if (!nueva) throw new Error("No se pudo crear la tarifa de envío.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "tarifa_envio",
      entidadId: nueva.id,
      antes: anterior
        ? {
            id: anterior.id,
            tarifa: anterior.tarifa,
            envioGratisDesde: anterior.envioGratisDesde,
            diasMin: anterior.diasMin,
            diasMax: anterior.diasMax,
          }
        : null,
      despues: { zonaId, ...tarifa },
    });
    await publicarZona(tx, zonaId, ahora);
    return { id: nueva.id };
  });
}

async function asignacionesActuales(tx: Tx, codigos: readonly string[]) {
  const filas = await tx
    .select({
      codigo: zonaEnvioDestino.codigo,
      zonaId: zonaEnvioDestino.zonaId,
      zonaNombre: zonaEnvio.nombre,
    })
    .from(zonaEnvioDestino)
    .innerJoin(zonaEnvio, eq(zonaEnvio.id, zonaEnvioDestino.zonaId))
    .where(inArray(zonaEnvioDestino.codigo, [...codigos]))
    .for("update");
  return new Map(filas.map((f) => [f.codigo, { zonaId: f.zonaId, zonaNombre: f.zonaNombre }]));
}

/** Agrega destinos a una zona. Uno que ya está en otra zona se rechaza: se mueve (EN-25). */
export async function agregarDestinosEnvio(
  actor: Actor,
  zonaId: string,
  codigosEntrada: string[],
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "envios.gestionar", { ahora });
  const codigos = [...new Set(esquemaCodigos.parse(codigosEntrada))];
  await obtenerDb().transaction(async (tx) => {
    const zona = await zonaBloqueada(tx, zonaId);
    for (const c of codigos) validarDestinoEnZona(zona.tipo, c);
    const asignados = await asignacionesActuales(tx, codigos);
    for (const c of codigos) validarAgregarDestino(c, zonaId, asignados);
    const nuevos = codigos.filter((c) => !asignados.has(c));
    if (nuevos.length === 0) return;
    await tx
      .insert(zonaEnvioDestino)
      .values(nuevos.map((codigo) => ({ codigo, zonaId, createdBy: actor.id })));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "zona_envio",
      entidadId: zonaId,
      despues: { destinosAgregados: nuevos },
    });
    await publicarZona(tx, zonaId, ahora);
  });
}

/** Mueve un destino de su zona a otra del mismo tipo (EN-26). */
export async function moverDestinoEnvio(
  actor: Actor,
  codigo: string,
  zonaDestinoId: string,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "envios.gestionar", { ahora });
  await obtenerDb().transaction(async (tx) => {
    const zona = await zonaBloqueada(tx, zonaDestinoId);
    validarDestinoEnZona(zona.tipo, codigo);
    const actual = (await asignacionesActuales(tx, [codigo])).get(codigo);
    if (!actual) {
      throw new ErrorDeNegocio(
        "ENVIO_DESTINO_SIN_ZONA",
        `${nombreDeDestino(codigo)} no está en ninguna zona: agrégalo`,
      );
    }
    if (actual.zonaId === zonaDestinoId) return;
    await tx
      .update(zonaEnvioDestino)
      .set({ zonaId: zonaDestinoId, updatedAt: ahora })
      .where(eq(zonaEnvioDestino.codigo, codigo));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "zona_envio",
      entidadId: zonaDestinoId,
      antes: { destino: codigo, zonaId: actual.zonaId, zona: actual.zonaNombre },
      despues: { destino: codigo, zonaId: zonaDestinoId, zona: zona.nombre },
    });
    await publicarZona(tx, actual.zonaId, ahora);
    await publicarZona(tx, zonaDestinoId, ahora);
  });
}

/** Quita un destino de su zona: deja de tener envío (sin cobertura). */
export async function quitarDestinoEnvio(
  actor: Actor,
  codigo: string,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "envios.gestionar", { ahora });
  await obtenerDb().transaction(async (tx) => {
    const actual = (await asignacionesActuales(tx, [codigo])).get(codigo);
    if (!actual) return;
    await tx.delete(zonaEnvioDestino).where(eq(zonaEnvioDestino.codigo, codigo));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "zona_envio",
      entidadId: actual.zonaId,
      antes: { destino: codigo },
      despues: { destinosQuitados: [codigo] },
    });
    await publicarZona(tx, actual.zonaId, ahora);
  });
}

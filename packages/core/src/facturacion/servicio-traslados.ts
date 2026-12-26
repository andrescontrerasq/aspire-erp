// Vehículos y conductores frecuentes (docs/modulos/facturacion.md, 13.11 y 13.12; GR-P8). Los
// administran admin y operaciones, que emiten en todos los locales; la encargada solo los elige y
// ve el documento tapado. **Revisión manual:** datos personales (Ley 29733).
import { obtenerDb } from "@aspire/db";
import { conductorTraslado, vehiculoTraslado } from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Actor,
} from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { validarConductor, validarPlaca, type ConductorGuia } from "./guia";
import { conductorParaVer } from "./guia-conductor";

/** Quién administra la lista de vehículos y conductores: emite en todos los locales. */
export const administraTraslados = (actor: Actor) =>
  localesPermitidos(actor, "guias.emitir") === "todos";
const administra = administraTraslados;

function autorizarAdministrar(actor: Actor): void {
  if (administra(actor)) return;
  // Sin local: rechaza por rol o por usuario inactivo; si solo emite en su tienda, por local.
  autorizar(actor, "guias.emitir");
  throw new ErrorNoAutorizado("guias.emitir", "local");
}

function autorizarElegir(actor: Actor): void {
  if (!puedeEnAlgunLocal(actor, "guias.emitir")) autorizar(actor, "guias.emitir");
}

export interface VehiculoTraslado {
  id: string;
  placa: string;
  vehiculoM1L: boolean;
  activo: boolean;
}

/** Quien administra ve también los desactivados. */
export async function listarVehiculos(actor: Actor): Promise<VehiculoTraslado[]> {
  autorizarElegir(actor);
  return obtenerDb()
    .select({
      id: vehiculoTraslado.id,
      placa: vehiculoTraslado.placa,
      vehiculoM1L: vehiculoTraslado.vehiculoM1L,
      activo: vehiculoTraslado.activo,
    })
    .from(vehiculoTraslado)
    .where(administra(actor) ? undefined : eq(vehiculoTraslado.activo, true))
    .orderBy(asc(vehiculoTraslado.placa));
}

export const esquemaVehiculo = z.object({
  id: z.uuid().nullable(),
  placa: z.string().max(20),
  vehiculoM1L: z.boolean(),
  activo: z.boolean(),
});

/** Crea o cambia un vehículo; desactivarlo es guardarlo con `activo: false`. */
export async function guardarVehiculo(
  actor: Actor,
  entrada: z.input<typeof esquemaVehiculo>,
  ip: string | null,
): Promise<string> {
  autorizarAdministrar(actor);
  const { id, ...datos } = esquemaVehiculo.parse(entrada);
  const valores = { ...datos, placa: validarPlaca(datos.placa) };
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [antes] =
        id === null
          ? []
          : await tx
              .select()
              .from(vehiculoTraslado)
              .where(eq(vehiculoTraslado.id, id))
              .for("update");
      if (id !== null && !antes) {
        throw new ErrorDeNegocio("VEHICULO_NO_EXISTE", "El vehículo no existe.");
      }
      const [fila] = antes
        ? await tx
            .update(vehiculoTraslado)
            .set({ ...valores, updatedAt: new Date() })
            .where(eq(vehiculoTraslado.id, antes.id))
            .returning({ id: vehiculoTraslado.id })
        : await tx
            .insert(vehiculoTraslado)
            .values({ ...valores, createdBy: actor.id })
            .returning({ id: vehiculoTraslado.id });
      const guardado = exigir(fila, "No se pudo guardar el vehículo.").id;
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: antes ? "modificar" : "crear",
        entidad: "vehiculo_traslado",
        entidadId: guardado,
        ...(antes
          ? {
              antes: {
                placa: antes.placa,
                vehiculoM1L: antes.vehiculoM1L,
                activo: antes.activo,
              },
            }
          : {}),
        despues: valores,
        ip,
      });
      return guardado;
    });
  } catch (error) {
    if (!esUnicoDuplicado(error, "vehiculo_traslado_placa_unique")) throw error;
    throw new ErrorDeNegocio("VEHICULO_REPETIDO", "Ya hay un vehículo con esa placa.");
  }
}

export interface ConductorTraslado {
  id: string;
  nombres: string;
  apellidos: string;
  tipoDocumento: ConductorGuia["tipoDocumento"];
  /** Completo solo para quien administra la lista; `null` si está desactivado. */
  numeroDocumento: string | null;
  licencia: string | null;
  activo: boolean;
}

export async function listarConductores(actor: Actor): Promise<ConductorTraslado[]> {
  autorizarElegir(actor);
  const completo = administra(actor);
  const filas = await obtenerDb()
    .select()
    .from(conductorTraslado)
    .where(completo ? undefined : eq(conductorTraslado.activo, true))
    .orderBy(asc(conductorTraslado.apellidos), asc(conductorTraslado.nombres));
  return filas.map((c) => {
    const base = {
      id: c.id,
      nombres: c.nombres,
      apellidos: c.apellidos,
      tipoDocumento: c.tipoDocumento,
      activo: c.activo,
    };
    if (c.numeroDocumento === null || c.licencia === null) {
      return { ...base, numeroDocumento: null, licencia: null };
    }
    const { numeroDocumento, licencia } = conductorParaVer(
      { ...base, numeroDocumento: c.numeroDocumento, licencia: c.licencia },
      completo,
    );
    return { ...base, numeroDocumento, licencia };
  });
}

/** Los datos de un conductor activo de la lista, para la guía. No salen del servidor. */
export async function conductorFrecuente(tx: Ejecutor, id: string): Promise<ConductorGuia> {
  const [c] = await tx
    .select()
    .from(conductorTraslado)
    .where(and(eq(conductorTraslado.id, id), eq(conductorTraslado.activo, true)));
  if (!c || c.numeroDocumento === null || c.licencia === null) {
    throw new ErrorDeNegocio("CONDUCTOR_NO_EXISTE", "Ese conductor ya no está en la lista.");
  }
  return {
    tipoDocumento: c.tipoDocumento,
    numeroDocumento: c.numeroDocumento,
    nombres: c.nombres,
    apellidos: c.apellidos,
    licencia: c.licencia,
  };
}

export const esquemaConductor = z.object({
  id: z.uuid().nullable(),
  tipoDocumento: z.enum(["1", "4", "7"]),
  numeroDocumento: z.string().max(30),
  nombres: z.string().max(300),
  apellidos: z.string().max(300),
  licencia: z.string().max(30),
});

/** Crea o cambia un conductor; guardar uno desactivado lo reactiva con los datos escritos. */
export async function guardarConductor(
  actor: Actor,
  entrada: z.input<typeof esquemaConductor>,
  ip: string | null,
): Promise<string> {
  autorizarAdministrar(actor);
  const { id, ...datos } = esquemaConductor.parse(entrada);
  const valores = { ...validarConductor(datos), activo: true };
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [fila] =
        id === null
          ? await tx
              .insert(conductorTraslado)
              .values({ ...valores, createdBy: actor.id })
              .returning({ id: conductorTraslado.id })
          : await tx
              .update(conductorTraslado)
              .set({ ...valores, updatedAt: new Date() })
              .where(eq(conductorTraslado.id, id))
              .returning({ id: conductorTraslado.id });
      if (!fila) throw new ErrorDeNegocio("CONDUCTOR_NO_EXISTE", "El conductor no existe.");
      // Sin sus datos: la auditoría solo dice que cambió (13.12).
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: id === null ? "crear" : "modificar",
        entidad: "conductor_traslado",
        entidadId: fila.id,
        despues: { activo: true },
        ip,
      });
      return fila.id;
    });
  } catch (error) {
    if (!esUnicoDuplicado(error, "conductor_traslado_documento")) throw error;
    throw new ErrorDeNegocio("CONDUCTOR_REPETIDO", "Ese conductor ya está en la lista.");
  }
}

/** Lo saca de la lista y borra de ahí su documento y su licencia. Sus guías los conservan. */
export async function desactivarConductor(
  actor: Actor,
  conductorId: string,
  ip: string | null,
): Promise<void> {
  autorizarAdministrar(actor);
  const id = z.uuid().parse(conductorId);
  await obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .update(conductorTraslado)
      .set({ activo: false, numeroDocumento: null, licencia: null, updatedAt: new Date() })
      .where(and(eq(conductorTraslado.id, id), eq(conductorTraslado.activo, true)))
      .returning({ id: conductorTraslado.id });
    if (!fila) throw new ErrorDeNegocio("CONDUCTOR_NO_EXISTE", "El conductor no está activo.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "conductor_traslado",
      entidadId: id,
      antes: { activo: true },
      despues: { activo: false },
      ip,
    });
  });
}

// Maestro de proveedores (docs/modulos/compras.md, sección 3). Un proveedor no se borra: se
// desactiva. El contacto y el teléfono son datos personales: solo `proveedores.gestionar`.
import { obtenerDb } from "@aspire/db";
import { proveedor } from "@aspire/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { esquemaProveedor, type DatosProveedor } from "./proveedores";

export interface ProveedorResumen {
  id: string;
  ruc: string;
  razonSocial: string;
  contacto: string | null;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  activo: boolean;
}

// Este maestro es el de los proveedores locales (con RUC); los del exterior (tipo `0`, sin RUC)
// los registra importaciones (importaciones.md, IM-P14).
const LOCAL = eq(proveedor.tipoDocumento, "6");

const columnas = {
  id: proveedor.id,
  /** Con tipo `6` el RUC nunca es nulo (CHECK `proveedor_documento_segun_tipo`). */
  ruc: sql<string>`${proveedor.numeroDocumento}`,
  razonSocial: proveedor.razonSocial,
  contacto: proveedor.contacto,
  telefono: proveedor.telefono,
  email: proveedor.email,
  direccion: proveedor.direccion,
  activo: proveedor.activo,
};

const RUC_REPETIDO = new ErrorDeNegocio("RUC_REPETIDO", "Ya hay un proveedor con ese RUC.");

/** A la auditoría no van el contacto, el teléfono ni el correo: solo si cambiaron. */
function paraAuditoria(p: Omit<ProveedorResumen, "id">) {
  return { ruc: p.ruc, razonSocial: p.razonSocial, activo: p.activo };
}

export async function listarProveedores(actor: Actor): Promise<ProveedorResumen[]> {
  autorizar(actor, "proveedores.gestionar");
  return obtenerDb()
    .select(columnas)
    .from(proveedor)
    .where(LOCAL)
    .orderBy(asc(proveedor.razonSocial));
}

export async function obtenerProveedor(actor: Actor, id: string): Promise<ProveedorResumen> {
  autorizar(actor, "proveedores.gestionar");
  const [fila] = await obtenerDb()
    .select(columnas)
    .from(proveedor)
    .where(and(LOCAL, eq(proveedor.id, z.uuid().parse(id))));
  if (!fila) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
  return fila;
}

export async function crearProveedor(
  actor: Actor,
  entrada: DatosProveedor,
  ip: string | null,
): Promise<{ id: string }> {
  autorizar(actor, "proveedores.gestionar");
  const { ruc, ...datos } = esquemaProveedor.parse(entrada);
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [creado] = await tx
        .insert(proveedor)
        .values({ ...datos, numeroDocumento: ruc, createdBy: actor.id })
        .returning({ id: proveedor.id });
      if (!creado) throw new Error("No se pudo crear el proveedor.");
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "proveedor",
        entidadId: creado.id,
        despues: paraAuditoria({ ...datos, ruc, activo: true }),
        ip,
      });
      return creado;
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "proveedor_documento")) throw RUC_REPETIDO;
    throw error;
  }
}

export async function editarProveedor(
  actor: Actor,
  id: string,
  entrada: DatosProveedor,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "proveedores.gestionar");
  const { ruc, ...datos } = esquemaProveedor.parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [antes] = await tx
        .select(columnas)
        .from(proveedor)
        .where(and(LOCAL, eq(proveedor.id, z.uuid().parse(id))))
        .for("update");
      if (!antes) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
      await tx
        .update(proveedor)
        .set({ ...datos, numeroDocumento: ruc })
        .where(eq(proveedor.id, antes.id));
      const personales = (["contacto", "telefono", "email", "direccion"] as const).filter(
        (campo) => antes[campo] !== datos[campo],
      );
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "proveedor",
        entidadId: antes.id,
        antes: paraAuditoria(antes),
        despues: {
          ...paraAuditoria({ ...datos, ruc, activo: antes.activo }),
          camposCambiados: personales,
        },
        ip,
      });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "proveedor_documento")) throw RUC_REPETIDO;
    throw error;
  }
}

/** Desactiva o reactiva. Uno inactivo no admite órdenes nuevas (lo verifica el servicio de órdenes). */
export async function cambiarEstadoProveedor(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "proveedores.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ id: proveedor.id, activo: proveedor.activo })
      .from(proveedor)
      .where(eq(proveedor.id, z.uuid().parse(id)))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
    if (antes.activo === activo) return;
    await tx.update(proveedor).set({ activo }).where(eq(proveedor.id, antes.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "proveedor",
      entidadId: antes.id,
      antes: { activo: antes.activo },
      despues: { activo },
      ip,
    });
  });
}

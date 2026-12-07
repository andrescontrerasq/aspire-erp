// El cliente en la caja (docs/modulos/pos.md, sección 5; entrega C2c): buscar por número de
// documento exacto y registro rápido. Datos personales (Ley 29733): la caja solo recibe lo que
// va en el comprobante (documento, nombre y dirección), nunca el teléfono ni el correo.
import { obtenerDb } from "@aspire/db";
import { cliente } from "@aspire/db/schema";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso/permisos";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import {
  esquemaClienteRapido,
  MAX_NUMERO_DOCUMENTO,
  type DatosClienteRapido,
} from "./cliente-rapido";

type DatosClienteValidados = ReturnType<typeof esquemaClienteRapido.parse>;

/** Lo que la caja ve del cliente: lo mismo que se imprime en el comprobante. */
export interface ClienteEnCaja {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
}

const columnas = {
  id: cliente.id,
  tipoDocumento: cliente.tipoDocumento,
  numeroDocumento: cliente.numeroDocumento,
  nombre: cliente.nombre,
  direccion: cliente.direccion,
};

const esquemaNumero = z
  .string("Escribe el número de documento.")
  .trim()
  .toUpperCase()
  .min(1, "Escribe el número de documento.")
  .max(MAX_NUMERO_DOCUMENTO + 3, "Ese número es demasiado largo.");

/**
 * Los clientes activos con ese número de documento exacto (la vendedora no navega la lista).
 * Casi siempre uno o ninguno; dos si un carné y un pasaporte comparten número. VARIOS no sale.
 */
export async function buscarClientesPorDocumento(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  numero: string,
): Promise<ClienteEnCaja[]> {
  const db = obtenerDb();
  const { localId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId });
  const n = esquemaNumero.parse(numero);
  return db
    .select(columnas)
    .from(cliente)
    .where(
      and(eq(cliente.numeroDocumento, n), ne(cliente.tipoDocumento, "0"), eq(cliente.activo, true)),
    )
    .orderBy(asc(cliente.tipoDocumento))
    .limit(5);
}

/**
 * El cliente elegido en la caja, para mostrarlo de nuevo (el carrito de la pestaña guarda solo
 * su id). Lanza `CLIENTE_NO_EXISTE` o `CLIENTE_INACTIVO`.
 */
export async function leerClienteEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  id: string,
): Promise<ClienteEnCaja> {
  const db = obtenerDb();
  const { localId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId });
  const [fila] = await db
    .select({ ...columnas, activo: cliente.activo })
    .from(cliente)
    .where(and(eq(cliente.id, z.uuid().parse(id)), ne(cliente.tipoDocumento, "0")));
  if (!fila) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  if (!fila.activo) {
    throw new ErrorDeNegocio("CLIENTE_INACTIVO", "Ese cliente está desactivado.");
  }
  return {
    id: fila.id,
    tipoDocumento: fila.tipoDocumento,
    numeroDocumento: fila.numeroDocumento,
    nombre: fila.nombre,
    direccion: fila.direccion,
  };
}

/**
 * Registro rápido desde la caja (`clientes.gestionar` en su tienda): documento, nombre y, con
 * RUC, dirección; teléfono, correo y marketing solo si el cliente quiere. Un cliente que ya
 * existe no se edita aquí (punto 38). Lanza `CLIENTE_YA_EXISTE`.
 */
export async function registrarClienteRapido(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosClienteRapido,
): Promise<ClienteEnCaja> {
  const db = obtenerDb();
  const ahora = new Date();
  const { localId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "clientes.gestionar", { localId, ahora });
  return insertarCliente(actor, esquemaClienteRapido.parse(datos), ahora);
}

/** Lo que el formulario del pedido necesita de la cliente: lo del comprobante y su teléfono. */
export interface ClienteParaPedido extends ClienteEnCaja {
  telefono: string | null;
}

/**
 * Las clientes activas con ese número de documento exacto, para el formulario de pedido (sin
 * caja). Trae el teléfono para precargar la entrega (dato personal: Ley 29733; solo lo ve quien
 * arma pedidos, `pedidos.crear`). VARIOS no sale.
 */
export async function buscarClientesParaPedido(
  actor: Actor,
  numero: string,
): Promise<ClienteParaPedido[]> {
  const locales = localesPermitidos(actor, "pedidos.crear");
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.crear", "rol");
  }
  const n = esquemaNumero.parse(numero);
  return obtenerDb()
    .select({ ...columnas, telefono: cliente.telefono })
    .from(cliente)
    .where(
      and(eq(cliente.numeroDocumento, n), ne(cliente.tipoDocumento, "0"), eq(cliente.activo, true)),
    )
    .orderBy(asc(cliente.tipoDocumento))
    .limit(5);
}

/**
 * Registro de la cliente de un pedido por chat, sin caja (pedidos-mensaje.md, sección 12): la
 * vendedora online no tiene `clientes.gestionar` (es por tienda), así que lo autoriza
 * `pedidos.crear`. Pide lo mismo que el registro rápido y no activa marketing sin consentimiento.
 * La ficha completa llega con el módulo de clientes (E5). Lanza `CLIENTE_YA_EXISTE`.
 */
export async function registrarClienteParaPedido(
  actor: Actor,
  datos: DatosClienteRapido,
): Promise<ClienteEnCaja> {
  const ahora = new Date();
  const locales = localesPermitidos(actor, "pedidos.crear", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.crear", "rol");
  }
  return insertarCliente(actor, esquemaClienteRapido.parse(datos), ahora);
}

async function insertarCliente(
  actor: Actor,
  entrada: DatosClienteValidados,
  ahora: Date,
): Promise<ClienteEnCaja> {
  try {
    const [creado] = await obtenerDb()
      .insert(cliente)
      .values({
        tipoDocumento: entrada.tipoDocumento,
        numeroDocumento: entrada.numeroDocumento,
        nombre: entrada.nombre,
        direccion: entrada.direccion,
        telefono: entrada.telefono,
        email: entrada.email,
        aceptaMarketing: entrada.aceptaMarketing,
        consentimientoEn: entrada.aceptaMarketing ? ahora : null,
        createdBy: actor.id,
      })
      .returning(columnas);
    if (!creado) throw new Error("No se pudo registrar al cliente.");
    return creado;
  } catch (error) {
    if (esUnicoDuplicado(error, "cliente_documento")) {
      throw new ErrorDeNegocio(
        "CLIENTE_YA_EXISTE",
        "Ya hay un cliente con ese documento: búscalo por su número.",
      );
    }
    throw error;
  }
}

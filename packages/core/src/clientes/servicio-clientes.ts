// El cliente en la caja (docs/modulos/pos.md, sección 5; entrega C2c): buscar por número de
// documento exacto y registro rápido. Datos personales (Ley 29733): la caja solo recibe lo que
// va en el comprobante (documento, nombre y dirección), nunca el teléfono ni el correo.
import { obtenerDb } from "@aspire/db";
import { cliente, clienteContactoHistorial, listaPrecio } from "@aspire/db/schema";
import { and, asc, eq, like, ne } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { ErrorDeNegocio } from "../errores";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import { MAX_NUMERO_DOCUMENTO, type DatosClienteRapido } from "./cliente-rapido";
import { normalizarNombre, normalizarTelefono } from "./reglas";
import { insertarFichaCliente, type ClienteCreado } from "./servicio-ficha";

/** Lo que la caja ve del cliente: lo mismo que se imprime en el comprobante. */
export interface ClienteEnCaja {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
  /**
   * La lista de precios del cliente, si tiene una activa: para que la vendedora sepa por qué el
   * precio cambió (clientes.md, regla 25). Es el nombre de la lista, no un dato personal.
   */
  listaNombre: string | null;
}

const columnas = {
  id: cliente.id,
  tipoDocumento: cliente.tipoDocumento,
  numeroDocumento: cliente.numeroDocumento,
  nombre: cliente.nombre,
  direccion: cliente.direccion,
  listaNombre: listaPrecio.nombre,
};

/** Solo una lista activa se aplica al cotizar, así que solo esa se muestra. */
const conLista = eq(listaPrecio.id, cliente.listaPrecioId);
const listaActiva = and(conLista, eq(listaPrecio.activo, true));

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
    .leftJoin(listaPrecio, listaActiva)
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
    .leftJoin(listaPrecio, listaActiva)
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
    listaNombre: fila.listaNombre,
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
  return enCaja(await insertarFichaCliente(actor, datos, { canal: "caja", localId }, ahora));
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
    .leftJoin(listaPrecio, listaActiva)
    .where(
      and(eq(cliente.numeroDocumento, n), ne(cliente.tipoDocumento, "0"), eq(cliente.activo, true)),
    )
    .orderBy(asc(cliente.tipoDocumento))
    .limit(5);
}

function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Las clientes activas por nombre (3+ letras, sin tildes) o por teléfono (6+ dígitos), para armar
 * un pedido cuando no se sabe el documento. Exige `pedidos.crear` y `clientes.ver` (la
 * vendedora online y la encargada; no `operaciones`); el teléfono, además `clientes.ver_contacto`.
 * Hasta 10 resultados. Lanza `BUSQUEDA_MUY_CORTA` o `BUSQUEDA_VACIA`.
 */
export async function buscarClientesParaPedidoPorTexto(
  actor: Actor,
  busqueda: { nombre?: string; telefono?: string },
): Promise<ClienteParaPedido[]> {
  const locales = localesPermitidos(actor, "pedidos.crear");
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.crear", "rol");
  }
  autorizar(actor, "clientes.ver");
  const condiciones = [ne(cliente.tipoDocumento, "0"), eq(cliente.activo, true)];
  const nombre = busqueda.nombre?.trim() ?? "";
  const telefono = busqueda.telefono?.trim() ?? "";
  if (nombre === "" && telefono === "") {
    throw new ErrorDeNegocio("BUSQUEDA_VACIA", "Escribe un nombre o un teléfono.");
  }
  if (nombre !== "") {
    const n = normalizarNombre(nombre);
    if (n.length < 3) {
      throw new ErrorDeNegocio("BUSQUEDA_MUY_CORTA", "Escribe al menos 3 letras del nombre.");
    }
    condiciones.push(like(cliente.nombreBusqueda, `%${escaparLike(n)}%`));
  }
  if (telefono !== "") {
    autorizar(actor, "clientes.ver_contacto");
    const t = normalizarTelefono(telefono);
    if (t.length < 6) {
      throw new ErrorDeNegocio("BUSQUEDA_MUY_CORTA", "Escribe al menos 6 dígitos del teléfono.");
    }
    condiciones.push(like(cliente.telefonoNormalizado, `%${escaparLike(t)}%`));
  }
  return obtenerDb()
    .select({ ...columnas, telefono: cliente.telefono })
    .from(cliente)
    .leftJoin(listaPrecio, listaActiva)
    .where(and(...condiciones))
    .orderBy(asc(cliente.nombre), asc(cliente.id))
    .limit(10);
}

/**
 * Guarda en la ficha el correo que la cliente dio en el cobro, solo si marcó «guardar en mi
 * ficha» (clientes.md, decisión 5): `clientes.gestionar` en la tienda de la caja. **Solo llena un
 * correo vacío**: si la ficha ya tiene uno (igual o distinto) no lo cambia y devuelve `false`, sin
 * error ni auditoría; cambiar un correo existente se hace en la ficha (`clientes.editar`). Deja
 * el cambio en el historial de contacto y la auditoría. Nunca con VARIOS. Devuelve si lo guardó.
 */
export async function guardarCorreoEnFichaDesdeCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  clienteId: string,
  email: string,
): Promise<boolean> {
  const db = obtenerDb();
  const { localId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "clientes.gestionar", { localId });
  const correo = z.email("El correo no es válido.").max(200).parse(email.trim());
  return db.transaction(async (tx) => {
    const [actual] = await tx
      .select({ email: cliente.email, activo: cliente.activo })
      .from(cliente)
      .where(and(eq(cliente.id, z.uuid().parse(clienteId)), ne(cliente.tipoDocumento, "0")))
      .for("update");
    if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
    if (!actual.activo)
      throw new ErrorDeNegocio("CLIENTE_INACTIVO", "Ese cliente está desactivado.");
    // La caja no pisa un correo que ya está: eso se corrige en la ficha, con su historial.
    if (actual.email !== null) return false;
    const ahora = new Date();
    await tx
      .update(cliente)
      .set({ email: correo, actualizadoPor: actor.id, updatedAt: ahora })
      .where(eq(cliente.id, clienteId));
    await tx.insert(clienteContactoHistorial).values({
      clienteId,
      campo: "email",
      valorAnterior: actual.email,
      valorNuevo: correo,
      origen: "erp",
      cambiadoPor: actor.id,
      cambiadoEn: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cliente",
      entidadId: clienteId,
      despues: { campos: ["email"], origen: "cobro" },
    });
    return true;
  });
}

/**
 * Registro de la cliente de un pedido por chat, sin caja (pedidos-mensaje.md, sección 12). Lo
 * autoriza `pedidos.crear`, no `clientes.gestionar`: `operaciones` arma pedidos sin tener la ficha
 * (clientes.md, sección 5), y no hay caja de la que sacar la tienda. Pide lo mismo que el registro
 * rápido y no activa marketing sin consentimiento. Lanza `CLIENTE_YA_EXISTE`.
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
  return enCaja(await insertarFichaCliente(actor, datos, { canal: "pedido" }, ahora));
}

/** Lo que ve la caja: sin los avisos de duplicado ni nada que no vaya en el comprobante. */
function enCaja(creado: ClienteCreado): ClienteEnCaja {
  return {
    id: creado.id,
    tipoDocumento: creado.tipoDocumento,
    numeroDocumento: creado.numeroDocumento,
    nombre: creado.nombre,
    direccion: creado.direccion,
    // Recién creada: aún no tiene lista (la asigna el admin en su ficha).
    listaNombre: null,
  };
}

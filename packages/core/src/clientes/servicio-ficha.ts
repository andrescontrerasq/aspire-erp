// Ficha del cliente (docs/modulos/clientes.md, entrega 2): lista, lectura, alta y edición
// completas, desactivar y reactivar, lista de precios y consentimientos. Datos personales
// (Ley 29733): el contacto solo lo ve quien tiene `clientes.ver_contacto`, y la auditoría guarda
// qué campos cambiaron, nunca sus valores (regla 23). Los valores van al historial de contacto.
import { obtenerDb } from "@aspire/db";
import {
  CANALES_ORIGEN_CLIENTE,
  cliente,
  clienteContactoHistorial,
  clienteVinculoWeb,
  listaPrecio,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, type Accion, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { clienteTienePedidos } from "../pedidos/cliente-pedidos";
import { clienteTieneVentas } from "../ventas/cliente-ventas";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import { esquemaClienteRapido, type DatosClienteRapido } from "./cliente-rapido";
import {
  columnasDeBusqueda,
  darConsentimientoFechaNacimiento,
  darConsentimientoMarketing,
  detectarDuplicados,
  diferenciasContacto,
  exigirDocumentoEditable,
  guardarFechaNacimiento,
  normalizarNombre,
  normalizarTelefono,
  retirarConsentimientoFechaNacimiento,
  retirarConsentimientoMarketing,
  validarListaAsignable,
  type AvisoDuplicado,
  type CambioContacto,
  type CandidataDuplicados,
  type ClienteParaDuplicados,
  type EstadoConsentimientos,
  type ResultadoDuplicados,
} from "./reglas";
import { fichaQueRecibio } from "./servicio-fusion";

const POR_PAGINA = 25;
const MENSAJE_DESACTIVADO =
  "Ese documento ya está registrado y desactivado: pide que lo reactiven.";
const MENSAJE_YA_EXISTE = "Ya hay un cliente con ese documento: búscalo por su número.";

type Origen = { canal: "caja" | "pedido" | "erp" | "web"; localId?: string | null };

function puede(actor: Actor, accion: Accion): boolean {
  try {
    autorizar(actor, accion);
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}

// --- Lista ------------------------------------------------------------------------------------

export interface FilaClienteLista {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  activo: boolean;
  listaPrecioId: string | null;
  listaNombre: string | null;
  canalOrigen: (typeof CANALES_ORIGEN_CLIENTE)[number];
}

export interface ListaClientes {
  filas: FilaClienteLista[];
  pagina: number;
  hayMas: boolean;
}

const esquemaFiltros = z.object({
  /** Por prefijo, mínimo 3 caracteres. */
  documento: z.string().trim().toUpperCase().optional(),
  /** Contiene, sin tildes ni mayúsculas, mínimo 3 letras. */
  nombre: z.string().optional(),
  /** Normalizado, mínimo 6 dígitos; exige `clientes.ver_contacto`. */
  telefono: z.string().optional(),
  estado: z.enum(["activos", "inactivos", "todos"]).default("activos"),
  listaPrecioId: z.uuid().optional(),
  canalOrigen: z.enum(CANALES_ORIGEN_CLIENTE).optional(),
  pagina: z.number().int().min(1).max(10_000).default(1),
});
export type FiltrosClientes = z.input<typeof esquemaFiltros>;

function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * La lista de clientes con datos mínimos (`clientes.ver`). Nunca trae el contacto. VARIOS no sale.
 * Lanza `BUSQUEDA_MUY_CORTA` si un texto de búsqueda no llega al mínimo.
 */
export async function listarClientes(
  actor: Actor,
  filtros: FiltrosClientes = {},
): Promise<ListaClientes> {
  autorizar(actor, "clientes.ver");
  const f = esquemaFiltros.parse(filtros);
  // Las fichas anonimizadas no aparecen (clientes.md, C14).
  const condiciones: SQL[] = [ne(cliente.tipoDocumento, "0"), isNull(cliente.anonimizadaEn)];

  if (f.documento !== undefined && f.documento !== "") {
    if (f.documento.length < 3) {
      throw new ErrorDeNegocio(
        "BUSQUEDA_MUY_CORTA",
        "Escribe al menos 3 caracteres del documento.",
      );
    }
    condiciones.push(like(cliente.numeroDocumento, `${escaparLike(f.documento)}%`));
  }
  if (f.nombre !== undefined && f.nombre.trim() !== "") {
    const n = normalizarNombre(f.nombre);
    if (n.length < 3) {
      throw new ErrorDeNegocio("BUSQUEDA_MUY_CORTA", "Escribe al menos 3 letras del nombre.");
    }
    condiciones.push(like(cliente.nombreBusqueda, `%${escaparLike(n)}%`));
  }
  if (f.telefono !== undefined && f.telefono.trim() !== "") {
    if (!puede(actor, "clientes.ver_contacto")) {
      throw new ErrorNoAutorizado("clientes.ver_contacto", "rol");
    }
    const t = normalizarTelefono(f.telefono);
    if (t.length < 6) {
      throw new ErrorDeNegocio("BUSQUEDA_MUY_CORTA", "Escribe al menos 6 dígitos del teléfono.");
    }
    condiciones.push(like(cliente.telefonoNormalizado, `%${t}%`));
  }
  if (f.estado !== "todos") condiciones.push(eq(cliente.activo, f.estado === "activos"));
  if (f.listaPrecioId) condiciones.push(eq(cliente.listaPrecioId, f.listaPrecioId));
  if (f.canalOrigen) condiciones.push(eq(cliente.canalOrigen, f.canalOrigen));

  const filas = await obtenerDb()
    .select({
      id: cliente.id,
      tipoDocumento: cliente.tipoDocumento,
      numeroDocumento: cliente.numeroDocumento,
      nombre: cliente.nombre,
      activo: cliente.activo,
      listaPrecioId: cliente.listaPrecioId,
      listaNombre: listaPrecio.nombre,
      canalOrigen: cliente.canalOrigen,
    })
    .from(cliente)
    .leftJoin(listaPrecio, eq(listaPrecio.id, cliente.listaPrecioId))
    .where(and(...condiciones))
    .orderBy(asc(cliente.nombre), asc(cliente.id))
    .limit(POR_PAGINA + 1)
    .offset((f.pagina - 1) * POR_PAGINA);
  return { filas: filas.slice(0, POR_PAGINA), pagina: f.pagina, hayMas: filas.length > POR_PAGINA };
}

// --- Ficha ------------------------------------------------------------------------------------

export interface CambioHistorialContacto extends CambioContacto {
  origen: "erp" | "web";
  cambiadoPor: string | null;
  cambiadoEn: Date;
}

export interface ContactoCliente {
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  ubigeo: string | null;
  fechaNacimiento: string | null;
  aceptaMarketing: boolean;
  consentimientoEn: Date | null;
  consienteFechaNacimiento: boolean;
  consentimientoFechaNacimientoEn: Date | null;
  historial: CambioHistorialContacto[];
  /** «Vinculada a la web desde …» (mis-compras.md, regla 9): el vínculo vivo, si lo hay. */
  vinculoWeb: { desde: Date } | null;
}

export interface FichaCliente extends FilaClienteLista {
  createdAt: Date;
  updatedAt: Date;
  /** Cuándo se anonimizó (clientes.md, sección 14), o `null`. */
  anonimizadaEn: Date | null;
  /** Nulo si el actor no tiene `clientes.ver_contacto`. */
  contacto: ContactoCliente | null;
}

/**
 * La ficha del cliente (`clientes.ver`). El contacto (teléfono, correo, dirección, nacimiento,
 * marketing e historial) solo viene con `clientes.ver_contacto`. Lanza `CLIENTE_NO_EXISTE`.
 */
export async function leerFichaCliente(actor: Actor, id: string): Promise<FichaCliente> {
  autorizar(actor, "clientes.ver");
  const db = obtenerDb();
  const [fila] = await db
    .select({
      id: cliente.id,
      tipoDocumento: cliente.tipoDocumento,
      numeroDocumento: cliente.numeroDocumento,
      nombre: cliente.nombre,
      activo: cliente.activo,
      listaPrecioId: cliente.listaPrecioId,
      listaNombre: listaPrecio.nombre,
      canalOrigen: cliente.canalOrigen,
      createdAt: cliente.createdAt,
      updatedAt: cliente.updatedAt,
      anonimizadaEn: cliente.anonimizadaEn,
      telefono: cliente.telefono,
      email: cliente.email,
      direccion: cliente.direccion,
      ubigeo: cliente.ubigeo,
      fechaNacimiento: cliente.fechaNacimiento,
      aceptaMarketing: cliente.aceptaMarketing,
      consentimientoEn: cliente.consentimientoEn,
      consienteFechaNacimiento: cliente.consienteFechaNacimiento,
      consentimientoFechaNacimientoEn: cliente.consentimientoFechaNacimientoEn,
    })
    .from(cliente)
    .leftJoin(listaPrecio, eq(listaPrecio.id, cliente.listaPrecioId))
    .where(and(eq(cliente.id, z.uuid().parse(id)), ne(cliente.tipoDocumento, "0")));
  if (!fila) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");

  const { telefono, email, direccion, ubigeo, fechaNacimiento, ...resto } = fila;
  const base: FichaCliente = {
    id: resto.id,
    tipoDocumento: resto.tipoDocumento,
    numeroDocumento: resto.numeroDocumento,
    nombre: resto.nombre,
    activo: resto.activo,
    listaPrecioId: resto.listaPrecioId,
    listaNombre: resto.listaNombre,
    canalOrigen: resto.canalOrigen,
    createdAt: resto.createdAt,
    updatedAt: resto.updatedAt,
    anonimizadaEn: resto.anonimizadaEn,
    contacto: null,
  };
  if (!puede(actor, "clientes.ver_contacto")) return base;

  const historial = await db
    .select({
      campo: clienteContactoHistorial.campo,
      valorAnterior: clienteContactoHistorial.valorAnterior,
      valorNuevo: clienteContactoHistorial.valorNuevo,
      origen: clienteContactoHistorial.origen,
      cambiadoPor: usuario.name,
      cambiadoEn: clienteContactoHistorial.cambiadoEn,
    })
    .from(clienteContactoHistorial)
    .leftJoin(usuario, eq(usuario.id, clienteContactoHistorial.cambiadoPor))
    .where(eq(clienteContactoHistorial.clienteId, fila.id))
    .orderBy(desc(clienteContactoHistorial.cambiadoEn), desc(clienteContactoHistorial.id))
    .limit(200);
  const [vinculo] = await db
    .select({ desde: clienteVinculoWeb.vinculadoEn })
    .from(clienteVinculoWeb)
    .where(and(eq(clienteVinculoWeb.clienteId, fila.id), isNull(clienteVinculoWeb.desvinculadoEn)));

  return {
    ...base,
    contacto: {
      telefono,
      email,
      direccion,
      ubigeo,
      fechaNacimiento,
      aceptaMarketing: resto.aceptaMarketing,
      consentimientoEn: resto.consentimientoEn,
      consienteFechaNacimiento: resto.consienteFechaNacimiento,
      consentimientoFechaNacimientoEn: resto.consentimientoFechaNacimientoEn,
      historial,
      vinculoWeb: vinculo ? { desde: vinculo.desde } : null,
    },
  };
}

/**
 * Quita el vínculo de la ficha con su cuenta de la web (mis-compras.md, regla 9): solo `admin`
 * (`clientes.quitar_vinculo_web`). La cuenta deja de ver las compras hasta que vuelva a verificar
 * con un código. Queda en la auditoría (sin el id de la cuenta). Devuelve si había vínculo.
 */
export async function quitarVinculoWeb(
  actor: Actor,
  id: string,
  ip: string | null = null,
): Promise<boolean> {
  autorizar(actor, "clientes.quitar_vinculo_web");
  const clienteId = z.uuid().parse(id);
  return obtenerDb().transaction(async (tx) => {
    const [cerrado] = await tx
      .update(clienteVinculoWeb)
      .set({ desvinculadoEn: sql`now()` })
      .where(
        and(eq(clienteVinculoWeb.clienteId, clienteId), isNull(clienteVinculoWeb.desvinculadoEn)),
      )
      .returning({ id: clienteVinculoWeb.id });
    if (!cerrado) return false;
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "cliente_vinculo_web",
      entidadId: cerrado.id,
      despues: { cliente_id: clienteId, origen: "erp", motivo: "admin" },
      ip,
    });
    return true;
  });
}

// --- Duplicados -------------------------------------------------------------------------------

async function candidatosDuplicados(
  db: Ejecutor,
  c: CandidataDuplicados,
): Promise<ClienteParaDuplicados[]> {
  const columnas = columnasDeBusqueda(c.nombre, c.telefono);
  const mismoDocumento = and(
    eq(cliente.tipoDocumento, c.tipoDocumento),
    eq(cliente.numeroDocumento, c.numeroDocumento),
  );
  const posibles: (SQL | undefined)[] = [
    mismoDocumento,
    columnas.nombreBusqueda === ""
      ? undefined
      : eq(cliente.nombreBusqueda, columnas.nombreBusqueda),
    columnas.telefonoNormalizado === null
      ? undefined
      : eq(cliente.telefonoNormalizado, columnas.telefonoNormalizado),
  ];
  if (c.tipoDocumento === "1") {
    posibles.push(
      and(eq(cliente.tipoDocumento, "6"), like(cliente.numeroDocumento, `10${c.numeroDocumento}_`)),
    );
  } else if (c.tipoDocumento === "6" && /^10\d{9}$/.test(c.numeroDocumento)) {
    posibles.push(
      and(
        eq(cliente.tipoDocumento, "1"),
        eq(cliente.numeroDocumento, c.numeroDocumento.slice(2, 10)),
      ),
    );
  }
  return (
    db
      .select({
        id: cliente.id,
        tipoDocumento: cliente.tipoDocumento,
        numeroDocumento: cliente.numeroDocumento,
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        activo: cliente.activo,
      })
      .from(cliente)
      .where(and(ne(cliente.tipoDocumento, "0"), or(...posibles.filter((p) => p !== undefined))))
      // La ficha con el mismo documento va primero: con muchos homónimos, el tope no la deja fuera
      // y el mensaje de «desactivado» (regla 15) sigue saliendo.
      .orderBy(sql`case when ${mismoDocumento} then 0 else 1 end`, asc(cliente.id))
      .limit(50)
  );
}

/**
 * Antes de guardar: ¿ya existe ese documento y hay posibles duplicados? (`clientes.editar`).
 * Solo avisa; quien registra decide continuar.
 */
export async function buscarDuplicados(
  actor: Actor,
  datos: DatosClienteRapido & { id?: string },
): Promise<ResultadoDuplicados> {
  autorizar(actor, "clientes.editar");
  const d = esquemaClienteRapido.parse(datos);
  const candidata: CandidataDuplicados = {
    ...(datos.id ? { id: z.uuid().parse(datos.id) } : {}),
    tipoDocumento: d.tipoDocumento,
    numeroDocumento: d.numeroDocumento,
    nombre: d.nombre,
    telefono: d.telefono,
  };
  return detectarDuplicados(candidata, await candidatosDuplicados(obtenerDb(), candidata));
}

async function errorDocumentoExistente(
  db: Parameters<typeof fichaQueRecibio>[0],
  existente: { id: string; activo: boolean },
): Promise<ErrorDeNegocio> {
  // F16 (clientes.md, sección 13): un documento absorbido lleva a la ficha que lo recibió.
  const destino = existente.activo ? null : await fichaQueRecibio(db, existente.id);
  if (destino) {
    return new ErrorDeNegocio(
      "CLIENTE_YA_FUSIONADO",
      `Este documento se unió a la ficha de ${destino.nombre} (${destino.numeroDocumento}): usa esa ficha.`,
    );
  }
  return new ErrorDeNegocio(
    "CLIENTE_YA_EXISTE",
    existente.activo ? MENSAJE_YA_EXISTE : MENSAJE_DESACTIVADO,
  );
}

// --- Alta -------------------------------------------------------------------------------------

export type DatosClienteNuevo = DatosClienteRapido & {
  ubigeo?: string | null;
  fechaNacimiento?: string | null;
  consienteFechaNacimiento?: boolean;
};

const esquemaExtrasAlta = z.object({
  ubigeo: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "El ubigeo tiene 6 dígitos.")
    .nullish()
    .transform((v) => v ?? null),
  fechaNacimiento: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null)),
  consienteFechaNacimiento: z.boolean().default(false),
});

const SIN_CONSENTIMIENTOS: EstadoConsentimientos = {
  aceptaMarketing: false,
  consentimientoEn: null,
  fechaNacimiento: null,
  consienteFechaNacimiento: false,
  consentimientoFechaNacimientoEn: null,
};

/** Qué consentimientos trae la ficha nueva, por su nombre en la auditoría (nunca sus datos). */
function consentimientosDados(c: EstadoConsentimientos): string[] {
  return [
    ...(c.aceptaMarketing ? ["marketing_aceptado"] : []),
    ...(c.consienteFechaNacimiento ? ["fecha_nacimiento_aceptada"] : []),
  ];
}

export interface ClienteCreado {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
  /** Posibles duplicados (no bloquean). */
  avisos: AvisoDuplicado[];
}

/**
 * Inserta la ficha, sus consentimientos y su auditoría en una transacción. La usan el alta
 * completa, la caja y el pedido por mensaje. Lanza `CLIENTE_YA_EXISTE` si el documento ya está
 * (también si la ficha está desactivada, con otro mensaje).
 */
export async function insertarFichaCliente(
  actor: Actor,
  datos: DatosClienteNuevo,
  origen: Origen,
  ahora: Date,
  ip: string | null = null,
): Promise<ClienteCreado> {
  const d = esquemaClienteRapido.parse(datos);
  const extras = esquemaExtrasAlta.parse(datos);
  let consentimientos = SIN_CONSENTIMIENTOS;
  if (d.aceptaMarketing) consentimientos = darConsentimientoMarketing(consentimientos, ahora);
  if (extras.consienteFechaNacimiento) {
    consentimientos = darConsentimientoFechaNacimiento(consentimientos, ahora);
  }
  if (extras.fechaNacimiento !== null) {
    consentimientos = guardarFechaNacimiento(consentimientos, extras.fechaNacimiento, ahora);
  }
  const busqueda = columnasDeBusqueda(d.nombre, d.telefono);

  try {
    return await obtenerDb().transaction(async (tx) => {
      const candidata: CandidataDuplicados = {
        tipoDocumento: d.tipoDocumento,
        numeroDocumento: d.numeroDocumento,
        nombre: d.nombre,
        telefono: d.telefono,
      };
      const dup = detectarDuplicados(candidata, await candidatosDuplicados(tx, candidata));
      if (dup.documentoExistente) throw await errorDocumentoExistente(tx, dup.documentoExistente);

      const [creado] = await tx
        .insert(cliente)
        .values({
          tipoDocumento: d.tipoDocumento,
          numeroDocumento: d.numeroDocumento,
          nombre: d.nombre,
          direccion: d.direccion,
          telefono: d.telefono,
          email: d.email,
          ubigeo: extras.ubigeo,
          aceptaMarketing: consentimientos.aceptaMarketing,
          consentimientoEn: consentimientos.consentimientoEn,
          fechaNacimiento: consentimientos.fechaNacimiento,
          consienteFechaNacimiento: consentimientos.consienteFechaNacimiento,
          consentimientoFechaNacimientoEn: consentimientos.consentimientoFechaNacimientoEn,
          canalOrigen: origen.canal,
          localOrigenId: origen.localId ?? null,
          nombreBusqueda: busqueda.nombreBusqueda,
          telefonoNormalizado: busqueda.telefonoNormalizado,
          createdBy: actor.id,
          actualizadoPor: actor.id,
        })
        .returning({
          id: cliente.id,
          tipoDocumento: cliente.tipoDocumento,
          numeroDocumento: cliente.numeroDocumento,
          nombre: cliente.nombre,
          direccion: cliente.direccion,
        });
      if (!creado) throw new Error("No se pudo registrar al cliente.");

      const dados = consentimientosDados(consentimientos);
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "cliente",
        entidadId: creado.id,
        // Sin teléfono, correo ni dirección (regla 23). Los consentimientos dados al registrarse
        // quedan nombrados (regla 24), sin la fecha de nacimiento: si luego se retiran, la ficha
        // borra su fecha y esta fila es la prueba de que se dieron.
        despues: {
          tipoDocumento: creado.tipoDocumento,
          canalOrigen: origen.canal,
          ...(dados.length > 0 ? { consentimientos: dados } : {}),
          ...(dup.avisos.length > 0 ? { posibleDuplicadoDe: dup.avisos } : {}),
        },
        ip,
      });
      return { ...creado, avisos: dup.avisos };
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "cliente_documento")) {
      throw new ErrorDeNegocio("CLIENTE_YA_EXISTE", MENSAJE_YA_EXISTE);
    }
    throw error;
  }
}

/** Alta completa desde el ERP (`clientes.editar`). Devuelve también los posibles duplicados. */
export async function crearCliente(
  actor: Actor,
  datos: DatosClienteNuevo,
  ip: string | null = null,
): Promise<ClienteCreado> {
  const ahora = new Date();
  autorizar(actor, "clientes.editar", { ahora });
  return insertarFichaCliente(actor, datos, { canal: "erp" }, ahora, ip);
}

// --- Edición ----------------------------------------------------------------------------------

export interface CambiosCliente {
  /** Cambiarlo solo lo hace `admin` y solo sin ventas ni pedidos (regla 19). */
  tipoDocumento?: DatosClienteRapido["tipoDocumento"];
  numeroDocumento?: string;
  nombre?: string;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
  ubigeo?: string | null;
}

export interface ResultadoEdicion {
  /** Qué campos cambiaron (sin sus valores). Vacío si no hubo cambios. */
  campos: string[];
  avisos: AvisoDuplicado[];
}

/**
 * Edita la ficha (`clientes.editar`). Cada cambio de teléfono, correo o dirección deja una fila
 * en el historial, en la misma transacción. Lanza `CLIENTE_NO_EXISTE`, `CLIENTE_YA_EXISTE` y
 * `DOCUMENTO_NO_EDITABLE`.
 */
export async function editarCliente(
  actor: Actor,
  id: string,
  cambios: CambiosCliente,
  ip: string | null = null,
): Promise<ResultadoEdicion> {
  autorizar(actor, "clientes.editar");
  const clienteId = z.uuid().parse(id);
  const extra = z
    .object({
      ubigeo: z
        .string()
        .trim()
        .regex(/^\d{6}$/, "El ubigeo tiene 6 dígitos.")
        .nullish(),
    })
    .parse(cambios);

  try {
    return await obtenerDb().transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(cliente)
        .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")))
        .for("update");
      if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
      if (actual.fusionadaEnId) {
        throw new ErrorDeNegocio(
          "CLIENTE_YA_FUSIONADO",
          "Esta ficha se unió a otra y ya no se edita: usa la ficha que la recibió.",
        );
      }
      if (actual.anonimizadaEn) {
        throw new ErrorDeNegocio("CLIENTE_YA_ANONIMIZADO", "Esta ficha se anonimizó: no se edita.");
      }

      const tipoDocumentoActual = actual.tipoDocumento as DatosClienteRapido["tipoDocumento"];
      const d = esquemaClienteRapido.parse({
        tipoDocumento: cambios.tipoDocumento ?? tipoDocumentoActual,
        numeroDocumento: cambios.numeroDocumento ?? actual.numeroDocumento,
        nombre: cambios.nombre ?? actual.nombre,
        telefono: cambios.telefono === undefined ? actual.telefono : cambios.telefono,
        email: cambios.email === undefined ? actual.email : cambios.email,
        direccion: cambios.direccion === undefined ? actual.direccion : cambios.direccion,
      });
      const ubigeo = extra.ubigeo === undefined ? actual.ubigeo : (extra.ubigeo ?? null);

      const cambiaDocumento =
        d.tipoDocumento !== actual.tipoDocumento || d.numeroDocumento !== actual.numeroDocumento;
      if (cambiaDocumento) {
        // Corregir el documento no tiene acción propia: es solo del admin (regla 19).
        if (actor.rol !== "admin") throw new ErrorNoAutorizado("clientes.editar", "rol");
        exigirDocumentoEditable({
          tieneVentas: await clienteTieneVentas(tx, clienteId),
          tienePedidos: await clienteTienePedidos(tx, clienteId),
        });
      }

      const diferencias = diferenciasContacto(
        { telefono: actual.telefono, email: actual.email, direccion: actual.direccion },
        { telefono: d.telefono, email: d.email, direccion: d.direccion },
      );
      const campos: string[] = diferencias.map((c) => c.campo);
      if (d.nombre !== actual.nombre) campos.push("nombre");
      if (ubigeo !== actual.ubigeo) campos.push("ubigeo");
      if (cambiaDocumento) campos.push("documento");
      if (campos.length === 0) return { campos, avisos: [] };

      const candidata: CandidataDuplicados = {
        id: clienteId,
        tipoDocumento: d.tipoDocumento,
        numeroDocumento: d.numeroDocumento,
        nombre: d.nombre,
        telefono: d.telefono,
      };
      const dup = detectarDuplicados(candidata, await candidatosDuplicados(tx, candidata));
      if (dup.documentoExistente) throw await errorDocumentoExistente(tx, dup.documentoExistente);

      const ahora = new Date();
      const busqueda = columnasDeBusqueda(d.nombre, d.telefono);
      await tx
        .update(cliente)
        .set({
          tipoDocumento: d.tipoDocumento,
          numeroDocumento: d.numeroDocumento,
          nombre: d.nombre,
          telefono: d.telefono,
          email: d.email,
          direccion: d.direccion,
          ubigeo,
          nombreBusqueda: busqueda.nombreBusqueda,
          telefonoNormalizado: busqueda.telefonoNormalizado,
          actualizadoPor: actor.id,
          updatedAt: ahora,
        })
        .where(eq(cliente.id, clienteId));

      if (diferencias.length > 0) {
        await tx.insert(clienteContactoHistorial).values(
          diferencias.map((c) => ({
            clienteId,
            campo: c.campo,
            valorAnterior: c.valorAnterior,
            valorNuevo: c.valorNuevo,
            origen: "erp" as const,
            cambiadoPor: actor.id,
            cambiadoEn: ahora,
          })),
        );
      }
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "cliente",
        entidadId: clienteId,
        // Solo los nombres de los campos: los valores personales viven en el historial.
        despues: {
          campos,
          ...(dup.avisos.length > 0 ? { posibleDuplicadoDe: dup.avisos } : {}),
        },
        ip,
      });
      return { campos, avisos: dup.avisos };
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "cliente_documento")) {
      throw new ErrorDeNegocio("CLIENTE_YA_EXISTE", MENSAJE_YA_EXISTE);
    }
    throw error;
  }
}

// --- Desactivar y reactivar -------------------------------------------------------------------

/**
 * Desactiva o reactiva (`clientes.editar`). Nunca se borra. VARIOS no se toca. Si ya estaba en
 * ese estado no cambia nada ni deja auditoría. Devuelve si hubo cambio.
 */
export async function cambiarEstadoCliente(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null = null,
): Promise<boolean> {
  autorizar(actor, "clientes.editar");
  const clienteId = z.uuid().parse(id);
  return obtenerDb().transaction(async (tx) => {
    const [actual] = await tx
      .select({
        activo: cliente.activo,
        fusionadaEnId: cliente.fusionadaEnId,
        anonimizadaEn: cliente.anonimizadaEn,
      })
      .from(cliente)
      .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")))
      .for("update");
    if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
    if (activo && actual.anonimizadaEn) {
      throw new ErrorDeNegocio(
        "CLIENTE_YA_ANONIMIZADO",
        "Esta ficha se anonimizó: no se reactiva.",
      );
    }
    if (activo && actual.fusionadaEnId) {
      throw new ErrorDeNegocio(
        "CLIENTE_YA_FUSIONADO",
        "Esta ficha se unió a otra y no se reactiva: usa la ficha que la recibió.",
      );
    }
    if (actual.activo === activo) return false;
    await tx
      .update(cliente)
      .set({ activo, actualizadoPor: actor.id, updatedAt: new Date() })
      .where(eq(cliente.id, clienteId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "cliente",
      entidadId: clienteId,
      ip,
    });
    return true;
  });
}

// --- Lista de precios -------------------------------------------------------------------------

/**
 * Asigna (o quita, con `null`) la lista de precios del cliente (`clientes.asignar_lista`).
 * No reescribe ventas anteriores. Lanza `LISTA_NO_EXISTE` y `LISTA_NO_ASIGNABLE`.
 */
export async function asignarListaPrecio(
  actor: Actor,
  id: string,
  listaPrecioId: string | null,
  ip: string | null = null,
): Promise<boolean> {
  autorizar(actor, "clientes.asignar_lista");
  const clienteId = z.uuid().parse(id);
  const listaId = listaPrecioId === null ? null : z.uuid().parse(listaPrecioId);
  return obtenerDb().transaction(async (tx) => {
    const [actual] = await tx
      .select({ listaPrecioId: cliente.listaPrecioId })
      .from(cliente)
      .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")))
      .for("update");
    if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");

    if (listaId === null) {
      validarListaAsignable(null);
    } else {
      const [lista] = await tx
        .select({ tipo: listaPrecio.tipo, activo: listaPrecio.activo })
        .from(listaPrecio)
        .where(eq(listaPrecio.id, listaId));
      if (!lista) throw new ErrorDeNegocio("LISTA_NO_EXISTE", "Esa lista de precios no existe.");
      validarListaAsignable(lista);
    }
    if (actual.listaPrecioId === listaId) return false;

    await tx
      .update(cliente)
      .set({ listaPrecioId: listaId, actualizadoPor: actor.id, updatedAt: new Date() })
      .where(eq(cliente.id, clienteId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cliente",
      entidadId: clienteId,
      antes: { listaPrecioId: actual.listaPrecioId },
      despues: { listaPrecioId: listaId },
      ip,
    });
    return true;
  });
}

export interface ListaParaCliente {
  id: string;
  nombre: string;
  activo: boolean;
}

/**
 * Las listas de precios de clientes (clubes, colegios), solo con su nombre, para el filtro de la
 * lista de clientes y para asignarlas (`clientes.ver`). No trae precios ni la lista base.
 */
export async function listarListasDeClientes(actor: Actor): Promise<ListaParaCliente[]> {
  autorizar(actor, "clientes.ver");
  return obtenerDb()
    .select({ id: listaPrecio.id, nombre: listaPrecio.nombre, activo: listaPrecio.activo })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "cliente"))
    .orderBy(asc(listaPrecio.nombre));
}

// --- Consentimientos --------------------------------------------------------------------------

export type CambioConsentimiento =
  | { tipo: "marketing"; acepta: boolean }
  | { tipo: "fecha_nacimiento"; consiente: false }
  | { tipo: "fecha_nacimiento"; consiente: true; fecha?: string | null };

/**
 * Da o retira un consentimiento (`clientes.editar`). Retirar el de la fecha de nacimiento borra
 * la fecha. La auditoría dice qué consentimiento cambió, nunca la fecha. Devuelve si hubo cambio.
 */
export async function cambiarConsentimiento(
  actor: Actor,
  id: string,
  cambio: CambioConsentimiento,
  ip: string | null = null,
): Promise<boolean> {
  const ahora = new Date();
  autorizar(actor, "clientes.editar", { ahora });
  const clienteId = z.uuid().parse(id);
  return obtenerDb().transaction(async (tx) => {
    const [actual] = await tx
      .select({
        aceptaMarketing: cliente.aceptaMarketing,
        consentimientoEn: cliente.consentimientoEn,
        fechaNacimiento: cliente.fechaNacimiento,
        consienteFechaNacimiento: cliente.consienteFechaNacimiento,
        consentimientoFechaNacimientoEn: cliente.consentimientoFechaNacimientoEn,
      })
      .from(cliente)
      .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")))
      .for("update");
    if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");

    let nuevo: EstadoConsentimientos;
    let evento: string;
    if (cambio.tipo === "marketing") {
      nuevo = cambio.acepta
        ? darConsentimientoMarketing(actual, ahora)
        : retirarConsentimientoMarketing(actual);
      evento = cambio.acepta ? "marketing_aceptado" : "marketing_retirado";
    } else if (!cambio.consiente) {
      nuevo = retirarConsentimientoFechaNacimiento(actual);
      evento = "fecha_nacimiento_retirada";
    } else {
      nuevo = darConsentimientoFechaNacimiento(actual, ahora);
      if (cambio.fecha) nuevo = guardarFechaNacimiento(nuevo, cambio.fecha, ahora);
      evento = "fecha_nacimiento_aceptada";
    }
    if (JSON.stringify(nuevo) === JSON.stringify(actual)) return false;

    await tx
      .update(cliente)
      .set({ ...nuevo, actualizadoPor: actor.id, updatedAt: ahora })
      .where(eq(cliente.id, clienteId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cliente",
      entidadId: clienteId,
      despues: { consentimiento: evento },
      ip,
    });
    return true;
  });
}

/**
 * El cliente pidió no recibir mensajes desde el CRM (crm.md, regla 25): retira el consentimiento
 * de marketing dentro de la transacción del contacto y lo deja en la auditoría. Quien llama ya
 * autorizó `crm.contactar` (que exige ver el contacto). Devuelve si hubo cambio.
 */
export async function retirarMarketingEn(
  tx: Ejecutor,
  usuarioId: string,
  clienteId: string,
  ip: string | null,
): Promise<boolean> {
  const [actual] = await tx
    .select({
      aceptaMarketing: cliente.aceptaMarketing,
      consentimientoEn: cliente.consentimientoEn,
      fechaNacimiento: cliente.fechaNacimiento,
      consienteFechaNacimiento: cliente.consienteFechaNacimiento,
      consentimientoFechaNacimientoEn: cliente.consentimientoFechaNacimientoEn,
    })
    .from(cliente)
    .where(eq(cliente.id, clienteId))
    .for("update");
  if (!actual) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  if (!actual.aceptaMarketing) return false;
  const nuevo = retirarConsentimientoMarketing(actual);
  const ahora = new Date();
  await tx
    .update(cliente)
    .set({ ...nuevo, actualizadoPor: usuarioId, updatedAt: ahora })
    .where(eq(cliente.id, clienteId));
  await registrarAuditoria(tx, {
    usuarioId,
    accion: "modificar",
    entidad: "cliente",
    entidadId: clienteId,
    despues: { consentimiento: "marketing_retirado", origen: "crm" },
    ip,
  });
  return true;
}

/**
 * «Número equivocado» desde el CRM (crm.md, regla 26): marca la ficha para que alguien con
 * `clientes.editar` revise el teléfono. No borra el teléfono: guarda cuál se marcó, y la ficha deja
 * de estar «a revisar» en cuanto el teléfono es otro (migración 0046).
 */
export async function marcarTelefonoARevisarEn(
  tx: Ejecutor,
  usuarioId: string,
  clienteId: string,
  ip: string | null,
): Promise<void> {
  await tx
    .update(cliente)
    .set({
      telefonoEquivocado: sql`${cliente.telefono}`,
      actualizadoPor: usuarioId,
      updatedAt: new Date(),
    })
    .where(eq(cliente.id, clienteId));
  await registrarAuditoria(tx, {
    usuarioId,
    accion: "modificar",
    entidad: "cliente",
    entidadId: clienteId,
    despues: { telefono_a_revisar: true, origen: "crm" },
    ip,
  });
}

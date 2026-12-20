// Expediente de importación (docs/modulos/importaciones.md, secciones 4 a 6 y 11): proveedor del
// exterior, factura comercial, liberación por monto (IM-P6), DUA y gastos. Nada de esto mueve
// stock: lo hacen la recepción y la liquidación.
import { obtenerDb } from "@aspire/db";
import {
  importacion,
  importacionDua,
  importacionDuaSerie,
  importacionGasto,
  importacionLinea,
  liberacionCompra,
  proveedor,
  recepcion,
  usuario,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { leerPoliticaLiberacion } from "../compras/servicio-politica";
import {
  esquemaTextoOpcional,
  verificarAlmacenDeCompra,
  verificarSkusActivos,
} from "../compras/servicio-comun";
import { aTexto, comparar, dividir, monto, multiplicar, redondear, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import type { Tx } from "../inventario/servicio-kardex";
import {
  montoParaLiberar,
  planDeLiberacion,
  validarLiberacionImportacion,
  type ImportacionPorLiberar,
} from "./liberacion";
import { montoAlCosto, validarGastoNuevo } from "./reglas";
import {
  leerGastosVigentes,
  leerImportacionBloqueada,
  leerLineas,
  type FilaImportacion,
} from "./servicio-comun";

export const LIMITE_LINEAS_IMPORTACION = 500;

const montoTexto = (decimales: number) =>
  z
    .string()
    .trim()
    .regex(
      new RegExp(`^\\d{1,9}(\\.\\d{1,${String(decimales)}})?$`),
      "Escribe un monto válido, por ejemplo 23.60.",
    );
const tipoCambio = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,3})?$/, "Escribe el tipo de cambio con hasta 3 decimales.")
  .refine((t) => comparar(monto(t), monto("0")) > 0, "El tipo de cambio debe ser mayor que cero.");
const fecha = z.iso.date();
const fechaOpcional = fecha.nullable().default(null);

const SOLO_QUIEN_LO_CREO = () =>
  new ErrorDeNegocio(
    "SOLO_QUIEN_LO_CREO",
    "Solo quien registró el expediente puede editarlo, enviarlo a liberación o retirarlo.",
  );

/** Con la auditoría del cambio de estado. */
async function auditar(
  tx: Tx,
  actor: Actor,
  accion: Parameters<typeof registrarAuditoria>[1]["accion"],
  exp: Pick<FilaImportacion, "id" | "numero">,
  antes: unknown,
  despues: Record<string, unknown>,
  ip: string | null,
  entidad = "importacion",
  entidadId?: string,
): Promise<void> {
  await registrarAuditoria(tx, {
    usuarioId: actor.id,
    accion,
    entidad,
    entidadId: entidadId ?? exp.id,
    antes,
    despues: { expediente: exp.numero, ...despues },
    ip,
  });
}

// ── Proveedor del exterior (IM-P14) ──────────────────────────────────────────────────────────

const opcional = (maximo: number) =>
  z
    .string()
    .trim()
    .max(maximo)
    .nullable()
    .default(null)
    .transform((v) => (v === null || v === "" ? null : v));

export const esquemaProveedorExterior = z.object({
  razonSocial: z.string().trim().min(2, "Escribe la razón social.").max(200),
  /** ISO 3166-1 alfa-2: CN, US, PA… */
  pais: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Elige el país (código de 2 letras)."),
  identificadorFiscal: opcional(40),
  contacto: opcional(120),
  telefono: opcional(30).refine(
    (v) => v === null || /^[0-9+ ()-]{6,30}$/.test(v),
    "El teléfono solo lleva números, espacios y + ( ) -.",
  ),
  email: opcional(200).refine(
    (v) => v === null || z.email().safeParse(v).success,
    "El correo no es válido.",
  ),
  direccion: opcional(300),
});
export type DatosProveedorExterior = z.input<typeof esquemaProveedorExterior>;

/** Registra un proveedor del exterior: tipo de documento `0`, sin RUC, con su país. */
export async function crearProveedorExterior(
  actor: Actor,
  entrada: DatosProveedorExterior,
  ip: string | null,
): Promise<{ id: string }> {
  autorizar(actor, "proveedores.gestionar");
  const datos = esquemaProveedorExterior.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const [creado] = await tx
      .insert(proveedor)
      .values({ ...datos, tipoDocumento: "0", numeroDocumento: null, createdBy: actor.id })
      .returning({ id: proveedor.id });
    if (!creado) throw new Error("No se pudo crear el proveedor del exterior.");
    // Sin contacto, teléfono ni correo en la auditoría (datos personales).
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "proveedor",
      entidadId: creado.id,
      despues: {
        tipoDocumento: "0",
        razonSocial: datos.razonSocial,
        pais: datos.pais,
        identificadorFiscal: datos.identificadorFiscal,
      },
      ip,
    });
    return creado;
  });
}

export interface ProveedorExterior {
  id: string;
  razonSocial: string;
  pais: string;
  identificadorFiscal: string | null;
  activo: boolean;
}

export async function listarProveedoresExterior(actor: Actor): Promise<ProveedorExterior[]> {
  autorizar(actor, "importaciones.gestionar");
  const filas = await obtenerDb()
    .select({
      id: proveedor.id,
      razonSocial: proveedor.razonSocial,
      pais: proveedor.pais,
      identificadorFiscal: proveedor.identificadorFiscal,
      activo: proveedor.activo,
    })
    .from(proveedor)
    .where(eq(proveedor.tipoDocumento, "0"))
    .orderBy(proveedor.razonSocial);
  return filas.map((f) => ({ ...f, pais: f.pais ?? "" }));
}

async function verificarProveedorExterior(tx: Tx, proveedorId: string): Promise<void> {
  const [fila] = await tx
    .select({ tipo: proveedor.tipoDocumento, activo: proveedor.activo })
    .from(proveedor)
    .where(eq(proveedor.id, proveedorId));
  if (!fila) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
  if (fila.tipo !== "0") {
    throw new ErrorDeNegocio(
      "PROVEEDOR_NO_ES_DEL_EXTERIOR",
      "Un expediente de importación es de un proveedor del exterior.",
    );
  }
  if (!fila.activo) {
    throw new ErrorDeNegocio(
      "PROVEEDOR_INACTIVO",
      "El proveedor está desactivado: no admite compras nuevas.",
    );
  }
}

// ── Expediente y factura comercial (sección 4) ───────────────────────────────────────────────

export const esquemaLineaImportacion = z.object({
  skuId: z.uuid(),
  cantidad: z.number().int().positive("La cantidad debe ser mayor que cero.").max(999_999),
  /** Como en compras: por unitario o por total de la línea, en la moneda del expediente. */
  fob: z.object({
    tipo: z.enum(["unitario", "total_linea"]),
    monto: montoTexto(6),
  }),
  /** Precio del mayorista local sin IGV (IM-P11), opcional. */
  precioReferenciaLocal: montoTexto(6).nullable().default(null),
});

export const esquemaImportacion = z.object({
  proveedorId: z.uuid(),
  moneda: z.enum(["USD", "PEN"]),
  incoterm: z.enum(["FOB", "FCA", "EXW", "CFR", "CIF"]).default("FOB"),
  almacenDestinoId: z.uuid(),
  fechaPedido: fecha,
  fechaEmbarque: fechaOpcional,
  fechaLlegada: fechaOpcional,
  observacion: esquemaTextoOpcional(500),
  lineas: z
    .array(esquemaLineaImportacion)
    .min(1, "Agrega al menos un producto.")
    .max(LIMITE_LINEAS_IMPORTACION),
});
export type DatosImportacion = z.input<typeof esquemaImportacion>;

const CERO = monto("0");

/** FOB unitario (6 decimales) y total de la línea (2), digitados por unitario o por total. */
export function calcularLineaImportacion(l: z.infer<typeof esquemaLineaImportacion>): {
  fobUnitario: string;
  total: string;
} {
  const cantidad = monto(String(l.cantidad));
  const digitado = monto(l.fob.monto);
  if (comparar(digitado, CERO) <= 0) {
    throw new ErrorDeNegocio("FOB_INVALIDO", "El valor FOB debe ser mayor que cero.");
  }
  const unitario =
    l.fob.tipo === "unitario" ? redondear(digitado, 6) : redondear(dividir(digitado, cantidad), 6);
  const total = redondear(multiplicar(cantidad, unitario));
  if (l.fob.tipo === "total_linea" && comparar(total, redondear(digitado)) !== 0) {
    throw new ErrorDeNegocio(
      "TOTAL_NO_CUADRA",
      "Con esa cantidad el total no se reparte en un unitario exacto: escribe el unitario.",
    );
  }
  if (comparar(total, CERO) <= 0) {
    throw new ErrorDeNegocio("FOB_INVALIDO", "El total de la línea debe ser mayor que cero.");
  }
  return { fobUnitario: aTexto(unitario, 6), total: aTexto(total) };
}

async function prepararImportacion(tx: Tx, entrada: DatosImportacion) {
  const datos = esquemaImportacion.parse(entrada);
  const vistos = new Set<string>();
  for (const l of datos.lineas) {
    if (vistos.has(l.skuId)) {
      throw new ErrorDeNegocio("SKU_REPETIDO", "Un SKU va en una sola línea del expediente.");
    }
    vistos.add(l.skuId);
  }
  if (
    (datos.fechaEmbarque !== null && datos.fechaEmbarque < datos.fechaPedido) ||
    (datos.fechaLlegada !== null && datos.fechaLlegada < datos.fechaPedido)
  ) {
    throw new ErrorDeNegocio(
      "FECHAS_INVALIDAS",
      "El embarque y la llegada van después del pedido.",
    );
  }
  await verificarProveedorExterior(tx, datos.proveedorId);
  await verificarAlmacenDeCompra(tx, datos.almacenDestinoId);
  await verificarSkusActivos(tx, [...vistos]);
  const lineas = datos.lineas.map((l) => ({
    skuId: l.skuId,
    cantidad: l.cantidad,
    ...calcularLineaImportacion(l),
    precioReferenciaLocal:
      l.precioReferenciaLocal === null ? null : aTexto(monto(l.precioReferenciaLocal), 6),
  }));
  const cabecera = {
    proveedorId: datos.proveedorId,
    moneda: datos.moneda,
    incoterm: datos.incoterm,
    almacenDestinoId: datos.almacenDestinoId,
    fechaPedido: datos.fechaPedido,
    fechaEmbarque: datos.fechaEmbarque,
    fechaLlegada: datos.fechaLlegada,
    observacion: datos.observacion,
  };
  return { cabecera, lineas };
}

/** Crea el expediente en borrador. */
export async function crearImportacion(
  actor: Actor,
  entrada: DatosImportacion,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  autorizar(actor, "importaciones.gestionar");
  return obtenerDb().transaction(async (tx) => {
    const { cabecera, lineas } = await prepararImportacion(tx, entrada);
    const [creada] = await tx
      .insert(importacion)
      .values({ ...cabecera, createdBy: actor.id })
      .returning({ id: importacion.id, numero: importacion.numero });
    if (!creada) throw new Error("No se pudo crear el expediente.");
    await tx
      .insert(importacionLinea)
      .values(lineas.map((l) => ({ ...l, importacionId: creada.id })));
    await auditar(tx, actor, "crear", creada, undefined, { ...cabecera, lineas }, ip);
    return creada;
  });
}

/** Cambia un borrador: reemplaza la cabecera y las líneas. Solo quien lo creó. */
export async function editarImportacion(
  actor: Actor,
  importacionId: string,
  entrada: DatosImportacion,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    if (exp.createdBy !== actor.id) throw SOLO_QUIEN_LO_CREO();
    if (exp.estado !== "borrador") {
      throw new ErrorDeNegocio("SOLO_EN_BORRADOR", "Solo se edita un expediente en borrador.");
    }
    const { cabecera, lineas } = await prepararImportacion(tx, entrada);
    await tx.update(importacion).set(cabecera).where(eq(importacion.id, exp.id));
    // Un borrador no tiene recepciones: sus líneas se reemplazan.
    await tx.delete(importacionLinea).where(eq(importacionLinea.importacionId, exp.id));
    await tx.insert(importacionLinea).values(lineas.map((l) => ({ ...l, importacionId: exp.id })));
    await auditar(
      tx,
      actor,
      "modificar",
      exp,
      { proveedorId: exp.proveedorId, moneda: exp.moneda },
      { ...cabecera, lineas },
      ip,
    );
  });
}

export const esquemaFechasImportacion = z.object({
  fechaEmbarque: fechaOpcional,
  fechaLlegada: fechaOpcional,
});

/** Anota el embarque y la llegada (para los días del pedido a la llegada, sección 10). */
export async function registrarFechasImportacion(
  actor: Actor,
  importacionId: string,
  entrada: z.input<typeof esquemaFechasImportacion>,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  const datos = esquemaFechasImportacion.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    validarGastoNuevo(exp.estado);
    if (
      (datos.fechaEmbarque !== null && datos.fechaEmbarque < exp.fechaPedido) ||
      (datos.fechaLlegada !== null && datos.fechaLlegada < exp.fechaPedido)
    ) {
      throw new ErrorDeNegocio(
        "FECHAS_INVALIDAS",
        "El embarque y la llegada van después del pedido.",
      );
    }
    await tx.update(importacion).set(datos).where(eq(importacion.id, exp.id));
    await auditar(
      tx,
      actor,
      "modificar",
      exp,
      { fechaEmbarque: exp.fechaEmbarque, fechaLlegada: exp.fechaLlegada },
      datos,
      ip,
    );
  });
}

// ── Liberación (IM-P6, IM-37, IM-43, IM-44, IM-46) ───────────────────────────────────────────

/**
 * Pasa el borrador a `por_liberar` y fija el monto (FOB en soles al tipo de cambio de hoy), el
 * tramo y cuántas liberaciones necesita. Solo quien lo creó.
 */
export async function enviarImportacionALiberacion(
  actor: Actor,
  importacionId: string,
  entrada: { tipoCambio: string | null },
  ip: string | null,
): Promise<{ montoSoles: string; tramo: "compras" | "gerencia"; nivelesRequeridos: number }> {
  autorizar(actor, "importaciones.gestionar");
  return obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    if (exp.createdBy !== actor.id) throw SOLO_QUIEN_LO_CREO();
    if (exp.estado !== "borrador") {
      throw new ErrorDeNegocio("SOLO_EN_BORRADOR", "Solo se envía a liberación un borrador.");
    }
    const tc = exp.moneda === "PEN" ? null : tipoCambio.parse(entrada.tipoCambio);
    const lineas = await leerLineas(tx, exp.id);
    const montoSoles = montoParaLiberar(lineas, exp.moneda, tc);
    const plan = planDeLiberacion(montoSoles, await leerPoliticaLiberacion(tx), actor.rol);
    await tx
      .update(importacion)
      .set({
        estado: "por_liberar",
        tipoCambioLiberacion: tc,
        montoLiberacion: montoSoles,
        tramoLiberacion: plan.tramo,
        nivelesRequeridos: plan.niveles,
      })
      .where(eq(importacion.id, exp.id));
    await auditar(
      tx,
      actor,
      "modificar",
      exp,
      { estado: exp.estado },
      {
        estado: "por_liberar",
        tipoCambio: tc,
        montoSoles,
        tramo: plan.tramo,
        nivelesRequeridos: plan.niveles,
        ronda: exp.ronda,
      },
      ip,
    );
    return { montoSoles, tramo: plan.tramo, nivelesRequeridos: plan.niveles };
  });
}

async function comoPorLiberar(tx: Tx, exp: FilaImportacion): Promise<ImportacionPorLiberar> {
  const [creador] = await tx
    .select({ rol: usuario.rol })
    .from(usuario)
    .where(eq(usuario.id, exp.createdBy));
  if (!creador) throw new Error(`No existe el usuario que creó el expediente ${exp.numero}.`);
  const liberaciones = await tx
    .select({
      nivel: liberacionCompra.nivel,
      usuarioId: liberacionCompra.usuarioId,
      rol: usuario.rol,
    })
    .from(liberacionCompra)
    .innerJoin(usuario, eq(usuario.id, liberacionCompra.usuarioId))
    .where(
      and(
        eq(liberacionCompra.importacionId, exp.id),
        eq(liberacionCompra.ronda, exp.ronda),
        eq(liberacionCompra.decision, "liberada"),
      ),
    );
  return {
    estado: exp.estado,
    creadoPor: exp.createdBy,
    creadoPorRol: creador.rol,
    tramo: exp.tramoLiberacion ?? "compras",
    nivelesRequeridos: (exp.nivelesRequeridos ?? 1) as ImportacionPorLiberar["nivelesRequeridos"],
    liberaciones,
  };
}

type Decision = { tipo: "liberar" } | { tipo: "rechazar"; motivo: string };

async function decidir(
  actor: Actor,
  importacionId: string,
  decision: Decision,
  ip: string | null,
): Promise<{ nivel: number; completa: boolean }> {
  return obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    // Nadie libera ni rechaza lo suyo (también lo verifica un trigger de la base).
    autorizar(actor, "compras.liberar", { creadoPor: exp.createdBy });
    const resultado = validarLiberacionImportacion(await comoPorLiberar(tx, exp), actor);
    const motivo = decision.tipo === "rechazar" ? decision.motivo.trim() : null;
    if (decision.tipo === "rechazar" && !motivo) {
      throw new ErrorDeNegocio("MOTIVO_OBLIGATORIO", "Escribe el motivo del rechazo.");
    }
    await tx.insert(liberacionCompra).values({
      importacionId: exp.id,
      ronda: exp.ronda,
      nivel: resultado.nivel,
      decision: decision.tipo === "liberar" ? "liberada" : "rechazada",
      motivo,
      usuarioId: actor.id,
    });
    const estado =
      decision.tipo === "rechazar" ? "rechazada" : resultado.completa ? "emitida" : exp.estado;
    if (estado !== exp.estado) {
      await tx.update(importacion).set({ estado }).where(eq(importacion.id, exp.id));
    }
    await auditar(
      tx,
      actor,
      decision.tipo,
      exp,
      { estado: exp.estado },
      {
        estado,
        montoSoles: exp.montoLiberacion,
        tramo: exp.tramoLiberacion,
        nivel: resultado.nivel,
        nivelesRequeridos: exp.nivelesRequeridos,
        ronda: exp.ronda,
        ...(motivo ? { motivo } : {}),
      },
      ip,
    );
    return { nivel: resultado.nivel, completa: decision.tipo === "liberar" && resultado.completa };
  });
}

/** Da la liberación que toca. Con la última, el expediente queda `emitida`. */
export function liberarImportacion(
  actor: Actor,
  importacionId: string,
  ip: string | null,
): Promise<{ nivel: number; completa: boolean }> {
  return decidir(actor, importacionId, { tipo: "liberar" }, ip);
}

/** Rechaza, con motivo, quien podría dar la liberación que toca. */
export async function rechazarImportacion(
  actor: Actor,
  importacionId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  await decidir(
    actor,
    importacionId,
    { tipo: "rechazar", motivo: z.string().max(500).parse(motivo) },
    ip,
  );
}

/** Devuelve a borrador (sube la ronda: las liberaciones dadas ya no cuentan). Solo quien lo creó. */
export async function retirarImportacionABorrador(
  actor: Actor,
  importacionId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    if (exp.createdBy !== actor.id) throw SOLO_QUIEN_LO_CREO();
    if (exp.estado !== "por_liberar") {
      throw new ErrorDeNegocio("NO_ESTA_POR_LIBERAR", "Este expediente no está por liberar.");
    }
    const ronda = exp.ronda + 1;
    await tx
      .update(importacion)
      .set({
        estado: "borrador",
        ronda,
        tipoCambioLiberacion: null,
        montoLiberacion: null,
        tramoLiberacion: null,
        nivelesRequeridos: null,
      })
      .where(eq(importacion.id, exp.id));
    await auditar(
      tx,
      actor,
      "modificar",
      exp,
      { estado: exp.estado, ronda: exp.ronda },
      {
        estado: "borrador",
        ronda,
      },
      ip,
    );
  });
}

/** Anula un expediente sin mercadería recibida (como la orden de compra). */
export async function anularImportacion(
  actor: Actor,
  importacionId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    if (!["borrador", "por_liberar", "emitida"].includes(exp.estado)) {
      throw new ErrorDeNegocio(
        "NO_SE_ANULA",
        "Solo se anula un expediente sin mercadería recibida ni liquidación.",
      );
    }
    const [conRecepcion] = await tx
      .select({ id: recepcion.id })
      .from(recepcion)
      .where(eq(recepcion.importacionId, exp.id))
      .limit(1);
    if (conRecepcion) {
      throw new ErrorDeNegocio("NO_SE_ANULA", "El expediente ya tiene mercadería recibida.");
    }
    await tx.update(importacion).set({ estado: "anulada" }).where(eq(importacion.id, exp.id));
    await auditar(tx, actor, "anular", exp, { estado: exp.estado }, { estado: "anulada" }, ip);
  });
}

// ── DUA (sección 4, IM-P3) ───────────────────────────────────────────────────────────────────

const montoSoles = montoTexto(2);

export const esquemaDua = z.object({
  numero: z.string().trim().min(1, "Escribe el número de la DUA.").max(40),
  fechaNumeracion: fecha,
  /** SUNAT venta de la fecha de numeración (IM-P5); en un expediente en soles, 1.000. */
  tipoCambio,
  tasaDespacho: montoSoles,
  igv: montoSoles,
  ipm: montoSoles,
  percepcion: montoSoles,
  series: z
    .array(
      z.object({
        numero: z.number().int().positive(),
        adValorem: montoSoles,
        /** Vacío solo si la DUA tiene una sola serie: cubre todo el expediente. */
        skuIds: z.array(z.uuid()).max(LIMITE_LINEAS_IMPORTACION).default([]),
      }),
    )
    .min(1, "La DUA tiene al menos una serie.")
    .max(LIMITE_LINEAS_IMPORTACION),
});
export type DatosDua = z.input<typeof esquemaDua>;

/**
 * Registra la DUA o la corrige antes de liquidar (reemplaza sus series). Con ella se puede
 * recibir (IM-17). Una corrección después de recibir no cambia lo ya ingresado: la diferencia
 * la absorbe la liquidación.
 */
export async function registrarDua(
  actor: Actor,
  importacionId: string,
  entrada: DatosDua,
  ip: string | null,
): Promise<{ id: string }> {
  autorizar(actor, "importaciones.gestionar");
  const datos = esquemaDua.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    validarGastoNuevo(exp.estado);
    const deLasLineas = new Set((await leerLineas(tx, exp.id)).map((l) => l.skuId));
    const numeros = new Set<number>();
    const cubiertos = new Set<string>();
    for (const s of datos.series) {
      if (numeros.has(s.numero)) {
        throw new ErrorDeNegocio("SERIE_REPETIDA", "Cada serie de la DUA va una sola vez.");
      }
      numeros.add(s.numero);
      if (s.skuIds.length === 0 && datos.series.length > 1) {
        throw new ErrorDeNegocio(
          "SERIE_SIN_SKUS",
          "Con varias series, cada una dice qué productos cubre.",
        );
      }
      for (const skuId of s.skuIds) {
        if (!deLasLineas.has(skuId)) {
          throw new ErrorDeNegocio(
            "SKU_AJENO_AL_EXPEDIENTE",
            "Una serie de la DUA nombra un SKU que no está en el expediente.",
          );
        }
        if (cubiertos.has(skuId)) {
          throw new ErrorDeNegocio("SKU_EN_DOS_SERIES", "Un producto va en una sola serie.");
        }
        cubiertos.add(skuId);
      }
    }
    const cabecera = {
      numero: datos.numero,
      fechaNumeracion: datos.fechaNumeracion,
      tipoCambio: datos.tipoCambio,
      tasaDespacho: datos.tasaDespacho,
      igv: datos.igv,
      ipm: datos.ipm,
      percepcion: datos.percepcion,
    };
    const [anterior] = await tx
      .select()
      .from(importacionDua)
      .where(eq(importacionDua.importacionId, exp.id));
    let duaId: string;
    if (anterior) {
      await tx.update(importacionDua).set(cabecera).where(eq(importacionDua.id, anterior.id));
      await tx.delete(importacionDuaSerie).where(eq(importacionDuaSerie.duaId, anterior.id));
      duaId = anterior.id;
    } else {
      const [creada] = await tx
        .insert(importacionDua)
        .values({ ...cabecera, importacionId: exp.id, createdBy: actor.id })
        .returning({ id: importacionDua.id });
      if (!creada) throw new Error("No se pudo registrar la DUA.");
      duaId = creada.id;
    }
    await tx.insert(importacionDuaSerie).values(
      datos.series.map((s) => ({
        duaId,
        numero: s.numero,
        adValorem: aTexto(monto(s.adValorem)),
        skuIds: s.skuIds,
      })),
    );
    await auditar(
      tx,
      actor,
      anterior ? "modificar" : "crear",
      exp,
      anterior
        ? {
            numero: anterior.numero,
            tipoCambio: anterior.tipoCambio,
            tasaDespacho: anterior.tasaDespacho,
          }
        : undefined,
      { ...cabecera, series: datos.series },
      ip,
      "importacion_dua",
      duaId,
    );
    return { id: duaId };
  });
}

// ── Gastos (secciones 6 y 8, IM-P9, IM-P13) ──────────────────────────────────────────────────

export const esquemaGasto = z.object({
  concepto: z.enum([
    "flete",
    "seguro",
    "derechos_antidumping",
    "agente_aduanas",
    "almacen",
    "estiba",
    "transporte_local",
    "comision_bancaria",
    "intereses",
    "itf",
    "multa",
  ]),
  proveedorId: z.uuid().nullable().default(null),
  comprobante: z.enum(["factura", "boleta", "ninguno"]),
  numeroComprobante: opcional(40),
  fechaEmision: fecha,
  moneda: z.enum(["USD", "PEN"]),
  /** El del día de emisión del comprobante (IM-03); nulo en soles. */
  tipoCambio: tipoCambio.nullable().default(null),
  base: montoSoles,
  igv: montoSoles.default("0"),
  metodo: z.enum(["fob", "cantidad"]).default("fob"),
  estimado: z.boolean().default(false),
  /** El estimado que este gasto real reemplaza. */
  reemplazaA: z.uuid().nullable().default(null),
});
export type DatosGasto = z.input<typeof esquemaGasto>;

/** Registra un gasto real o estimado; uno real puede reemplazar a un estimado (IM-P9). */
export async function registrarGasto(
  actor: Actor,
  importacionId: string,
  entrada: DatosGasto,
  ip: string | null,
): Promise<{ id: string; montoAlCosto: string | null }> {
  autorizar(actor, "importaciones.gestionar");
  const datos = esquemaGasto.parse(entrada);
  if ((datos.moneda === "USD") !== (datos.tipoCambio !== null)) {
    throw new ErrorDeNegocio(
      "TIPO_CAMBIO_INVALIDO",
      "Un gasto en dólares lleva el tipo de cambio de su comprobante; uno en soles, ninguno.",
    );
  }
  const base = monto(datos.base);
  const igv = monto(datos.igv);
  if (comparar(base, CERO) <= 0) {
    throw new ErrorDeNegocio("MONTO_INVALIDO", "El monto del gasto debe ser mayor que cero.");
  }
  if (datos.comprobante !== "factura" && comparar(igv, CERO) !== 0) {
    throw new ErrorDeNegocio(
      "IGV_SIN_FACTURA",
      "Sin factura no hay IGV que separar: escribe todo lo pagado como monto.",
    );
  }
  if (datos.estimado) {
    if (datos.reemplazaA !== null || datos.numeroComprobante !== null) {
      throw new ErrorDeNegocio(
        "ESTIMADO_INVALIDO",
        "Un gasto estimado no tiene comprobante ni reemplaza a otro.",
      );
    }
  } else if (datos.comprobante !== "ninguno" && datos.numeroComprobante === null) {
    throw new ErrorDeNegocio("FALTA_COMPROBANTE", "Escribe la serie y el número del comprobante.");
  }
  const total = aTexto(sumar(base, igv));
  const valores = {
    concepto: datos.concepto,
    proveedorId: datos.proveedorId,
    comprobante: datos.comprobante,
    numeroComprobante: datos.numeroComprobante,
    fechaEmision: datos.fechaEmision,
    moneda: datos.moneda,
    tipoCambio: datos.tipoCambio,
    base: aTexto(base),
    igv: aTexto(igv),
    total,
    metodo: datos.metodo,
    estimado: datos.estimado,
    reemplazaA: datos.reemplazaA,
  };
  const alCosto = montoAlCosto({
    id: "nuevo",
    concepto: valores.concepto,
    comprobante: valores.comprobante,
    moneda: valores.moneda,
    tipoCambio: valores.tipoCambio,
    base: valores.base,
    igv: valores.igv,
    total,
    metodo: valores.metodo,
    estimado: valores.estimado,
  });

  try {
    return await obtenerDb().transaction(async (tx) => {
      const exp = await leerImportacionBloqueada(tx, importacionId);
      validarGastoNuevo(exp.estado);
      if (datos.proveedorId !== null) {
        const [p] = await tx
          .select({ id: proveedor.id })
          .from(proveedor)
          .where(eq(proveedor.id, datos.proveedorId));
        if (!p) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
      }
      if (datos.reemplazaA !== null) {
        const vigentes = await leerGastosVigentes(tx, exp.id);
        const estimado = vigentes.find((g) => g.id === datos.reemplazaA);
        if (!estimado?.estimado) {
          throw new ErrorDeNegocio(
            "NO_ES_ESTIMADO",
            "Solo se reemplaza un gasto estimado vigente de este expediente.",
          );
        }
        if (vigentes.some((g) => g.reemplazaA === estimado.id)) {
          throw new ErrorDeNegocio("YA_REEMPLAZADO", "Ese estimado ya se reemplazó.");
        }
      }
      const [creado] = await tx
        .insert(importacionGasto)
        .values({ ...valores, importacionId: exp.id, montoAlCosto: alCosto, createdBy: actor.id })
        .returning({ id: importacionGasto.id });
      if (!creado) throw new Error("No se pudo registrar el gasto.");
      await auditar(
        tx,
        actor,
        "crear",
        exp,
        undefined,
        { ...valores, montoAlCosto: alCosto },
        ip,
        "importacion_gasto",
        creado.id,
      );
      return { id: creado.id, montoAlCosto: alCosto };
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "importacion_gasto_reemplazo_unico")) {
      throw new ErrorDeNegocio("YA_REEMPLAZADO", "Ese estimado ya se reemplazó.");
    }
    throw error;
  }
}

/** Anula, con motivo, un gasto mal digitado antes de liquidar. No se edita: se registra de nuevo. */
export async function anularGasto(
  actor: Actor,
  gastoId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  const texto = z.string().trim().min(1, "Escribe el motivo.").max(500).parse(motivo);
  await obtenerDb().transaction(async (tx) => {
    const [gasto] = await tx
      .select()
      .from(importacionGasto)
      .where(eq(importacionGasto.id, z.uuid().parse(gastoId)));
    if (!gasto) throw new ErrorDeNegocio("GASTO_NO_EXISTE", "El gasto no existe.");
    const exp = await leerImportacionBloqueada(tx, gasto.importacionId);
    validarGastoNuevo(exp.estado);
    if (gasto.anuladoEn !== null) {
      throw new ErrorDeNegocio("GASTO_ANULADO", "El gasto ya está anulado.");
    }
    // Un estimado reemplazado no se anula: se anula primero el real que lo reemplaza.
    const [reemplazo] = await tx
      .select({ id: importacionGasto.id })
      .from(importacionGasto)
      .where(
        and(eq(importacionGasto.reemplazaA, gasto.id), eq(importacionGasto.importacionId, exp.id)),
      );
    const vigentes = await leerGastosVigentes(tx, exp.id);
    if (reemplazo && vigentes.some((g) => g.id === reemplazo.id)) {
      throw new ErrorDeNegocio(
        "GASTO_REEMPLAZADO",
        "Ese estimado ya se reemplazó: anula primero el gasto real.",
      );
    }
    await tx
      .update(importacionGasto)
      .set({ anuladoEn: new Date(), anuladoPor: actor.id, motivoAnulacion: texto })
      .where(eq(importacionGasto.id, gasto.id));
    await auditar(
      tx,
      actor,
      "anular",
      exp,
      { concepto: gasto.concepto, total: gasto.total, estimado: gasto.estimado },
      { motivo: texto },
      ip,
      "importacion_gasto",
      gasto.id,
    );
  });
}

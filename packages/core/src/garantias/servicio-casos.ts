// Casos de garantía (docs/modulos/garantias.md, secciones 5, 6 y 11; aprobada 2026-12-19):
// consulta por serie o comprobante, recibir, enviar al proveedor, anotar su respuesta, cerrar con
// el cliente (la nota de crédito por la función de devolución del POS) y anular.
// Datos personales (11.3): el nombre y el teléfono solo los ve quien recibe o resuelve en esa
// tienda y el admin; no van a la auditoría ni a logs.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  cliente,
  comprobante,
  devolucionLinea,
  garantiaCaso,
  garantiaEvento,
  local,
  marca,
  numeroSerie,
  producto,
  proveedor,
  sku,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  type Accion,
  type Actor,
  type ContextoAutorizacion,
} from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { bloquearExistencias, registrarMovimientos, type Tx } from "../inventario/servicio-kardex";
import { normalizarSerie } from "../series/reglas";
import { bloquearSeriesDeSku } from "../series/servicio";
import {
  pedidoDeLaVenta,
  registrarDevolucion,
  type DatosDevolucion,
  type DevolucionRegistrada,
} from "../ventas/servicio-devolucion";
import { almacenGarantia } from "./almacen";
import {
  inicioDeGarantia,
  plazoDeGarantia,
  siguienteEstadoCaso,
  validarAnulacionCaso,
  validarAperturaCaso,
  validarCantidadCaso,
  validarCierreCaso,
  vencimientoDeUnidad,
  type CanalVenta,
  type EstadoCaso,
  type RespuestaProveedor,
} from "./reglas";

type FilaCaso = typeof garantiaCaso.$inferSelect;
const ABIERTOS: EstadoCaso[] = ["recibido", "en_proveedor", "respondido"];

// ─── Lecturas comunes ────────────────────────────────────────────────────────

function permitido(actor: Actor, accion: Accion, contexto: ContextoAutorizacion): boolean {
  try {
    autorizar(actor, accion, contexto);
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}

/** Ve nombre y teléfono del cliente quien recibe o resuelve en esa tienda (11.3). */
export function veDatosDelCliente(actor: Actor, localId: string, ahora = new Date()): boolean {
  return (
    permitido(actor, "garantias.recibir", { localId, ahora }) ||
    permitido(actor, "garantias.resolver", { localId, ahora })
  );
}

interface LineaConPlazo {
  ventaId: string;
  ventaLineaId: string;
  localId: string;
  clienteId: string;
  clienteVarios: boolean;
  skuId: string;
  productoId: string;
  controlaSerie: boolean;
  cantidad: number;
  costoUnitario: string;
  estadoVenta: string;
  fechaVenta: Date;
  canal: CanalVenta;
  mesesGarantia: number | null;
}

async function leerLinea(tx: Tx, ventaLineaId: string): Promise<LineaConPlazo> {
  const [l] = await tx
    .select({
      ventaId: venta.id,
      ventaLineaId: ventaLinea.id,
      localId: venta.localId,
      clienteId: venta.clienteId,
      tipoDocumentoCliente: cliente.tipoDocumento,
      clienteAnonimizadoEn: cliente.anonimizadaEn,
      skuId: ventaLinea.skuId,
      productoId: sku.productoId,
      controlaSerie: producto.controlaSerie,
      cantidad: ventaLinea.cantidad,
      costoUnitario: ventaLinea.costoUnitario,
      estadoVenta: venta.estado,
      fechaVenta: venta.fecha,
      canal: venta.canal,
      productoMeses: producto.garantiaMeses,
      marcaMeses: marca.garantiaMeses,
    })
    .from(ventaLinea)
    .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
    .innerJoin(cliente, eq(cliente.id, venta.clienteId))
    .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .where(eq(ventaLinea.id, ventaLineaId));
  if (!l?.skuId) {
    throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró esa línea de venta.");
  }
  return {
    ...l,
    skuId: l.skuId,
    // Con la ficha anonimizada, el caso se abre como en una venta sin cliente (clientes.md, C27).
    clienteVarios: l.tipoDocumentoCliente === "0" || l.clienteAnonimizadoEn !== null,
    mesesGarantia: plazoDeGarantia({ marcaMeses: l.marcaMeses, productoMeses: l.productoMeses }),
  };
}

/**
 * Hasta cuándo cubre la unidad (sección 5): desde la venta o el despacho, con el plazo del
 * producto o la marca. Una unidad que el cliente recibió en un cambio conserva el de la original
 * (GS-P8). Nulo: sin garantía comercial.
 */
async function venceDeLaUnidad(
  tx: Tx,
  l: LineaConPlazo,
  numeroSerieId: string | null,
): Promise<string | null> {
  let venceDeLaOriginal: string | null = null;
  if (numeroSerieId !== null) {
    const [cambio] = await tx
      .select({ vence: garantiaCaso.venceGarantia })
      .from(garantiaCaso)
      .where(
        and(
          eq(garantiaCaso.numeroSerieNuevaId, numeroSerieId),
          eq(garantiaCaso.resolucion, "cambio_misma_unidad"),
        ),
      )
      .orderBy(desc(garantiaCaso.cerradoEn))
      .limit(1);
    venceDeLaOriginal = cambio?.vence ?? null;
  }
  // Sin serie, el cambio por la misma unidad queda en la misma línea: se busca por ella.
  if (numeroSerieId === null) {
    const [cambio] = await tx
      .select({ vence: garantiaCaso.venceGarantia })
      .from(garantiaCaso)
      .where(
        and(
          eq(garantiaCaso.ventaLineaId, l.ventaLineaId),
          eq(garantiaCaso.resolucion, "cambio_misma_unidad"),
        ),
      )
      .orderBy(asc(garantiaCaso.cerradoEn))
      .limit(1);
    venceDeLaOriginal = cambio?.vence ?? null;
  }
  if (venceDeLaOriginal !== null) return venceDeLaOriginal;
  if (l.mesesGarantia === null) return null;
  const pedido = l.canal === "tienda" ? null : await pedidoDeLaVenta(tx, l.ventaId, l.canal);
  const desde = inicioDeGarantia({
    canal: l.canal,
    fechaVenta: l.fechaVenta,
    fechaEntrega: pedido?.despachadoEn ?? null,
  });
  return vencimientoDeUnidad({ desde, meses: l.mesesGarantia, venceDeLaOriginal: null });
}

async function bloquearCaso(tx: Tx, casoId: string): Promise<FilaCaso> {
  const [c] = await tx
    .select()
    .from(garantiaCaso)
    .where(eq(garantiaCaso.id, z.uuid().parse(casoId)))
    .for("update");
  if (!c) throw new ErrorDeNegocio("CASO_NO_EXISTE", "Ese caso de garantía no existe.");
  return c;
}

async function registrarEvento(
  tx: Tx,
  e: {
    casoId: string;
    accion: (typeof garantiaEvento.$inferInsert)["accion"];
    estadoAnterior: EstadoCaso | null;
    estadoNuevo: EstadoCaso;
    detalle?: string | null;
    usuarioId: string;
    fecha: Date;
  },
): Promise<void> {
  await tx.insert(garantiaEvento).values({ ...e, detalle: e.detalle ?? null });
}

function autorizarEnCaso(actor: Actor, accion: Accion, caso: FilaCaso, ahora: Date): void {
  autorizar(actor, accion, { localId: caso.localId, ahora });
}

// ─── Consulta de garantía (sección 8) ────────────────────────────────────────

export interface UnidadConsultada {
  ventaId: string;
  ventaLineaId: string;
  localId: string;
  localNombre: string;
  comprobante: string | null;
  fechaVenta: Date;
  skuId: string;
  productoNombre: string;
  serie: string | null;
  estadoSerie: string | null;
  cantidad: number;
  vence: string | null;
  vigente: boolean;
  /** Solo para quien recibe o resuelve en la tienda de la venta (11.3). */
  clienteNombre: string | null;
  clienteTelefono: string | null;
  casos: { id: string; numero: string; estado: EstadoCaso; recibidoEn: Date }[];
}

export const esquemaConsultaGarantia = z.union([
  z.object({ serie: z.string().trim().min(1).max(60) }),
  z.object({
    comprobante: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{4}-\d{1,8}$/, "Escribe el comprobante como B001-123."),
  }),
]);

/**
 * La garantía de una unidad, por serie o por comprobante (sección 8). La serie y el plazo se ven
 * en todas las tiendas; el cliente, solo en la de la venta (11.1 y 11.3).
 */
export async function consultarGarantia(
  actor: Actor,
  entrada: z.input<typeof esquemaConsultaGarantia>,
  ahora: Date = new Date(),
): Promise<UnidadConsultada[]> {
  autorizar(actor, "series.consultar", { ahora });
  const datos = esquemaConsultaGarantia.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    let pares: { ventaLineaId: string; numeroSerieId: string | null }[];
    if ("serie" in datos) {
      const series = await tx
        .select({ id: numeroSerie.id, ventaLineaId: numeroSerie.ventaLineaId })
        .from(numeroSerie)
        .where(eq(numeroSerie.serie, normalizarSerie(datos.serie)));
      pares = series.flatMap((s) =>
        s.ventaLineaId ? [{ ventaLineaId: s.ventaLineaId, numeroSerieId: s.id }] : [],
      );
    } else {
      const [serieDoc, correlativo] = datos.comprobante.split("-") as [string, string];
      const [doc] = await tx
        .select({ ventaId: comprobante.ventaId })
        .from(comprobante)
        .where(
          and(
            eq(comprobante.serie, serieDoc),
            eq(comprobante.correlativo, Number(correlativo)),
            inArray(comprobante.tipoDocumento, ["01", "03"]),
          ),
        );
      if (!doc?.ventaId) return [];
      const lineas = await tx
        .select({ id: ventaLinea.id })
        .from(ventaLinea)
        .where(and(eq(ventaLinea.ventaId, doc.ventaId), eq(ventaLinea.tipo, "producto")));
      pares = lineas.map((l) => ({ ventaLineaId: l.id, numeroSerieId: null }));
    }
    const resultado: UnidadConsultada[] = [];
    for (const par of pares) {
      const l = await leerLinea(tx, par.ventaLineaId);
      const vence = await venceDeLaUnidad(tx, l, par.numeroSerieId);
      const [extra] = await tx
        .select({
          localNombre: local.nombre,
          productoNombre: producto.nombre,
          clienteNombre: cliente.nombre,
          clienteTelefono: cliente.telefono,
        })
        .from(venta)
        .innerJoin(local, eq(local.id, venta.localId))
        .innerJoin(cliente, eq(cliente.id, venta.clienteId))
        .innerJoin(producto, eq(producto.id, l.productoId))
        .where(eq(venta.id, l.ventaId));
      const [doc] = await tx
        .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
        .from(comprobante)
        .where(
          and(eq(comprobante.ventaId, l.ventaId), inArray(comprobante.tipoDocumento, ["01", "03"])),
        );
      const [serie] = par.numeroSerieId
        ? await tx
            .select({ serie: numeroSerie.serie, estado: numeroSerie.estado })
            .from(numeroSerie)
            .where(eq(numeroSerie.id, par.numeroSerieId))
        : [];
      const casos = await tx
        .select({
          id: garantiaCaso.id,
          numero: garantiaCaso.numero,
          estado: garantiaCaso.estado,
          recibidoEn: garantiaCaso.createdAt,
        })
        .from(garantiaCaso)
        .where(
          par.numeroSerieId
            ? eq(garantiaCaso.numeroSerieId, par.numeroSerieId)
            : eq(garantiaCaso.ventaLineaId, l.ventaLineaId),
        )
        .orderBy(desc(garantiaCaso.createdAt));
      const ve = !l.clienteVarios && veDatosDelCliente(actor, l.localId, ahora);
      resultado.push({
        ventaId: l.ventaId,
        ventaLineaId: l.ventaLineaId,
        localId: l.localId,
        localNombre: extra?.localNombre ?? "",
        comprobante: doc ? `${doc.serie}-${String(doc.correlativo)}` : null,
        fechaVenta: l.fechaVenta,
        skuId: l.skuId,
        productoNombre: extra?.productoNombre ?? "",
        serie: serie?.serie ?? null,
        estadoSerie: serie?.estado ?? null,
        cantidad: l.cantidad,
        vence,
        vigente: vence !== null && diaEnLima(ahora) <= vence,
        clienteNombre: ve ? (extra?.clienteNombre ?? null) : null,
        clienteTelefono: ve ? (extra?.clienteTelefono ?? null) : null,
        casos,
      });
    }
    return resultado;
  });
}

// ─── Recibir (6.2) ───────────────────────────────────────────────────────────

export const esquemaRecibirCaso = z.object({
  /** La tienda que recibe el producto. */
  localId: z.uuid(),
  ventaLineaId: z.uuid(),
  /** Obligatoria si el producto controla serie. */
  serie: z.string().trim().max(60).optional(),
  cantidad: z.number().int().min(1).max(9999),
  /** Teléfono de contacto para avisarle (11.3). */
  telefono: z.string().trim().min(6).max(20),
  /** Solo si la venta fue sin cliente: nombre y su consentimiento para este fin. */
  contactoNombre: z.string().trim().min(2).max(120).optional(),
  consentimientoContacto: z.boolean().optional(),
  falla: z.string().trim().min(3).max(500),
  accesorios: z.string().trim().max(500),
  /** GS-P10: abrir un caso vencido o sin garantía (admin). */
  excepcion: z.object({ motivo: z.string().max(300) }).nullish(),
});
export type DatosRecibirCaso = z.input<typeof esquemaRecibirCaso>;

/**
 * Abre un caso `recibido` (6.2). Un caso abierto por unidad (`CASO_YA_ABIERTO`); vencido o sin
 * garantía, solo por excepción del admin (GS-P10). Lanza también `SERIE_REQUERIDA`,
 * `SERIE_NO_ES_DE_LA_VENTA`, `CONTACTO_REQUERIDO`, `VENTA_ANULADA` y los de las reglas.
 */
export async function recibirCaso(
  actor: Actor,
  entrada: DatosRecibirCaso,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ id: string; numero: string; vence: string | null; porExcepcion: boolean }> {
  const datos = esquemaRecibirCaso.parse(entrada);
  autorizar(actor, "garantias.recibir", { localId: datos.localId, ahora });
  return obtenerDb().transaction(async (tx) => {
    // La venta se bloquea: dos casos de la misma línea se esperan (la cantidad disponible).
    const [v] = await tx
      .select({ ventaId: ventaLinea.ventaId })
      .from(ventaLinea)
      .where(eq(ventaLinea.id, datos.ventaLineaId));
    if (!v) throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró esa línea de venta.");
    await tx.select({ id: venta.id }).from(venta).where(eq(venta.id, v.ventaId)).for("update");
    const l = await leerLinea(tx, datos.ventaLineaId);
    if (l.estadoVenta === "anulada") {
      throw new ErrorDeNegocio("VENTA_ANULADA", "Esta venta está anulada: no tiene garantía.");
    }

    let numeroSerieId: string | null = null;
    if (l.controlaSerie) {
      if (!datos.serie) {
        throw new ErrorDeNegocio("SERIE_REQUERIDA", "Escanea la serie de la unidad que trae.");
      }
      const serie = normalizarSerie(datos.serie);
      const fila = (await bloquearSeriesDeSku(tx, l.skuId, [serie])).get(serie);
      if (fila?.estado !== "vendida" || fila.ventaLineaId !== l.ventaLineaId) {
        throw new ErrorDeNegocio(
          "SERIE_NO_ES_DE_LA_VENTA",
          `La serie ${serie} no figura vendida en esta venta.`,
        );
      }
      numeroSerieId = fila.id;
    } else if (datos.serie) {
      throw new ErrorDeNegocio("SERIE_NO_APLICA", "Este producto no controla número de serie.");
    }

    // Disponible: lo vendido menos lo devuelto y lo que ya está en un caso abierto.
    const [devuelto] = await tx
      .select({ cantidad: sql<number>`coalesce(sum(${devolucionLinea.cantidad}), 0)::int` })
      .from(devolucionLinea)
      .where(eq(devolucionLinea.ventaLineaId, l.ventaLineaId));
    const [enCaso] = await tx
      .select({ cantidad: sql<number>`coalesce(sum(${garantiaCaso.cantidad}), 0)::int` })
      .from(garantiaCaso)
      .where(
        and(eq(garantiaCaso.ventaLineaId, l.ventaLineaId), inArray(garantiaCaso.estado, ABIERTOS)),
      );
    const casoAbierto =
      numeroSerieId !== null &&
      (
        await tx
          .select({ id: garantiaCaso.id })
          .from(garantiaCaso)
          .where(
            and(
              eq(garantiaCaso.numeroSerieId, numeroSerieId),
              inArray(garantiaCaso.estado, ABIERTOS),
            ),
          )
      ).length > 0;
    const vence = await venceDeLaUnidad(tx, l, numeroSerieId);
    const apertura = validarAperturaCaso({
      vence,
      ahora,
      casoAbierto,
      excepcion: datos.excepcion ?? null,
    });
    if (apertura.porExcepcion) autorizar(actor, "garantias.excepcion", { ahora });
    validarCantidadCaso({
      cantidad: datos.cantidad,
      // Con serie, la unidad ya se validó: disponible es 1.
      disponible: l.controlaSerie
        ? 1
        : l.cantidad - (devuelto?.cantidad ?? 0) - (enCaso?.cantidad ?? 0),
      controlaSerie: l.controlaSerie,
    });

    // 11.3: sin cliente en la venta, nombre y consentimiento para avisarle; con cliente, solo el teléfono.
    if (l.clienteVarios && (!datos.contactoNombre || datos.consentimientoContacto !== true)) {
      throw new ErrorDeNegocio(
        "CONTACTO_REQUERIDO",
        "La venta no tiene cliente: anota su nombre y marca que acepta que lo llamemos por su garantía.",
      );
    }

    let creado: { id: string; numero: string } | undefined;
    try {
      [creado] = await tx
        .insert(garantiaCaso)
        .values({
          localId: datos.localId,
          clienteId: l.clienteVarios ? null : l.clienteId,
          contactoNombre: l.clienteVarios ? (datos.contactoNombre ?? null) : null,
          contactoTelefono: datos.telefono,
          consentimientoContacto: l.clienteVarios,
          ventaId: l.ventaId,
          ventaLineaId: l.ventaLineaId,
          skuId: l.skuId,
          numeroSerieId,
          cantidad: datos.cantidad,
          falla: datos.falla,
          accesorios: datos.accesorios,
          venceGarantia: vence,
          porExcepcion: apertura.porExcepcion,
          motivoExcepcion: apertura.motivoExcepcion,
          createdAt: ahora,
          updatedAt: ahora,
          createdBy: actor.id,
        })
        .returning({ id: garantiaCaso.id, numero: garantiaCaso.numero });
    } catch (error) {
      if (esUnicoDuplicado(error, "garantia_caso_abierto_por_serie")) {
        throw new ErrorDeNegocio(
          "CASO_YA_ABIERTO",
          "Esta unidad ya tiene un caso de garantía abierto.",
        );
      }
      throw error;
    }
    const caso = exigir(creado, "No se pudo crear el caso.");
    await registrarEvento(tx, {
      casoId: caso.id,
      accion: "recibir",
      estadoAnterior: null,
      estadoNuevo: "recibido",
      detalle: apertura.motivoExcepcion,
      usuarioId: actor.id,
      fecha: ahora,
    });
    // Sin nombre ni teléfono (11.3).
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "garantia_caso",
      entidadId: caso.id,
      despues: {
        numero: caso.numero,
        ventaLineaId: l.ventaLineaId,
        numeroSerieId,
        cantidad: datos.cantidad,
        vence,
        porExcepcion: apertura.porExcepcion,
        motivoExcepcion: apertura.motivoExcepcion,
      },
      ip,
    });
    return { ...caso, vence, porExcepcion: apertura.porExcepcion };
  });
}

// ─── Enviar y responder (6.2) ────────────────────────────────────────────────

export const esquemaEnvioCaso = z.object({
  proveedorId: z.uuid(),
  /** Guía o número de servicio. */
  referencia: z.string().trim().max(60).optional(),
});

/** `recibido` → `en_proveedor` (`garantias.gestionar`). */
export async function enviarCaso(
  actor: Actor,
  casoId: string,
  entrada: z.input<typeof esquemaEnvioCaso>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const datos = esquemaEnvioCaso.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const caso = await bloquearCaso(tx, casoId);
    autorizarEnCaso(actor, "garantias.gestionar", caso, ahora);
    const estado = siguienteEstadoCaso(caso.estado, "enviar");
    const [prov] = await tx
      .select({ activo: proveedor.activo })
      .from(proveedor)
      .where(eq(proveedor.id, datos.proveedorId));
    if (!prov?.activo) {
      throw new ErrorDeNegocio("PROVEEDOR_INACTIVO", "Ese proveedor no existe o está desactivado.");
    }
    await tx
      .update(garantiaCaso)
      .set({
        estado,
        proveedorId: datos.proveedorId,
        referenciaEnvio: datos.referencia || null,
        enviadoEn: ahora,
        enviadoPor: actor.id,
        updatedAt: ahora,
      })
      .where(eq(garantiaCaso.id, caso.id));
    await registrarEvento(tx, {
      casoId: caso.id,
      accion: "enviar",
      estadoAnterior: caso.estado,
      estadoNuevo: estado,
      detalle: datos.referencia ?? null,
      usuarioId: actor.id,
      fecha: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "garantia_caso",
      entidadId: caso.id,
      antes: { estado: caso.estado },
      despues: { estado, proveedorId: datos.proveedorId },
      ip,
    });
  });
}

export const esquemaRespuestaCaso = z
  .object({
    respuesta: z.enum(["reparado", "reponer", "no_procede", "nota_credito_proveedor"]),
    diagnostico: z.string().trim().max(500).optional(),
    /** Costo de la reparación sin IGV, si lo hubo, y quién lo paga (sección 7). */
    reparacion: z
      .object({
        monto: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Monto inválido."),
        paga: z.enum(["empresa", "proveedor"]),
      })
      .nullish(),
  })
  .refine((d) => !d.reparacion || Number(d.reparacion.monto) > 0, {
    message: "El costo de reparación es mayor que cero.",
  });

/** `en_proveedor` → `respondido` (`garantias.gestionar`). */
export async function responderCaso(
  actor: Actor,
  casoId: string,
  entrada: z.input<typeof esquemaRespuestaCaso>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const datos = esquemaRespuestaCaso.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const caso = await bloquearCaso(tx, casoId);
    autorizarEnCaso(actor, "garantias.gestionar", caso, ahora);
    const estado = siguienteEstadoCaso(caso.estado, "responder");
    await tx
      .update(garantiaCaso)
      .set({
        estado,
        respuesta: datos.respuesta,
        diagnostico: datos.diagnostico || null,
        costoReparacion: datos.reparacion?.monto ?? null,
        pagaReparacion: datos.reparacion?.paga ?? null,
        respondidoEn: ahora,
        respondidoPor: actor.id,
        updatedAt: ahora,
      })
      .where(eq(garantiaCaso.id, caso.id));
    await registrarEvento(tx, {
      casoId: caso.id,
      accion: "responder",
      estadoAnterior: caso.estado,
      estadoNuevo: estado,
      detalle: datos.respuesta,
      usuarioId: actor.id,
      fecha: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "garantia_caso",
      entidadId: caso.id,
      antes: { estado: caso.estado },
      despues: { estado, respuesta: datos.respuesta, reparacion: datos.reparacion ?? null },
      ip,
    });
  });
}

// ─── Cerrar sin nota de crédito (6.3) ────────────────────────────────────────

export const esquemaCierreCaso = z.object({
  resolucion: z.enum(["reparado", "no_procede", "cambio_misma_unidad"]),
  /** Cambio por la misma unidad de un producto con serie: las series que recibe el cliente. */
  seriesNuevas: z.array(z.string().max(60)).max(9999).optional(),
});

/**
 * Cierra el caso con el cliente (`garantias.resolver`). Reparado y no procede no mueven stock.
 * El cambio por otra unidad igual (GS-P6, sin comprobante): sale la buena del almacén de la tienda
 * al promedio (`salida_garantia`) y entra la fallada al de garantía al costo de la venta
 * (`ingreso_garantia`); la serie nueva queda `vendida` en la misma línea y conserva el plazo (GS-P8).
 */
export async function cerrarCaso(
  actor: Actor,
  casoId: string,
  entrada: z.input<typeof esquemaCierreCaso>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const datos = esquemaCierreCaso.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const caso = await bloquearCaso(tx, casoId);
    autorizarEnCaso(actor, "garantias.resolver", caso, ahora);
    validarCierreCaso({ estado: caso.estado, resolucion: datos.resolucion });

    let numeroSerieNuevaId: string | null = null;
    let enGarantia = false;
    if (datos.resolucion === "cambio_misma_unidad") {
      const l = await leerLinea(tx, caso.ventaLineaId);
      const tienda = await almacenDeVentaDelLocal(tx, caso.localId);
      const garantia = await almacenGarantia(tx, caso.localId, actor.id);
      const seriesFallada = await seriesDelCaso(tx, caso);
      if (l.controlaSerie && (datos.seriesNuevas?.length ?? 0) !== caso.cantidad) {
        throw new ErrorDeNegocio(
          "SERIES_INCOMPLETAS",
          "Escanea la serie de la unidad que se le entrega.",
        );
      }
      const existencias = await bloquearExistencias(tx, [
        { almacenId: tienda, skuId: caso.skuId },
        { almacenId: garantia, skuId: caso.skuId },
      ]);
      const [salida] = await registrarMovimientos(tx, {
        actorId: actor.id,
        existencias,
        fecha: ahora,
        movimientos: [
          {
            almacenId: tienda,
            skuId: caso.skuId,
            pedido: { tipo: "salida_garantia", cantidad: caso.cantidad },
            origen: { garantiaCasoId: caso.id },
            series: l.controlaSerie ? datos.seriesNuevas : undefined,
            ventaLineaSerie: caso.ventaLineaId,
          },
          {
            almacenId: garantia,
            skuId: caso.skuId,
            pedido: {
              tipo: "ingreso_garantia",
              cantidad: caso.cantidad,
              costoUnitario: l.costoUnitario,
            },
            origen: { garantiaCasoId: caso.id },
            series: l.controlaSerie ? seriesFallada : undefined,
          },
        ],
      });
      numeroSerieNuevaId = salida?.numeroSerieIds[0] ?? null;
      enGarantia = true;
    } else if (datos.seriesNuevas?.length) {
      throw new ErrorDeNegocio(
        "SERIE_NO_APLICA",
        "Solo el cambio por otra unidad lleva serie nueva.",
      );
    }

    await tx
      .update(garantiaCaso)
      .set({
        estado: "cerrado",
        resolucion: datos.resolucion,
        numeroSerieNuevaId,
        unidadDestino: enGarantia ? "en_garantia" : null,
        unidadEnGarantiaDesde: enGarantia ? ahora : null,
        cerradoEn: ahora,
        cerradoPor: actor.id,
        updatedAt: ahora,
      })
      .where(eq(garantiaCaso.id, caso.id));
    await registrarEvento(tx, {
      casoId: caso.id,
      accion: "cerrar",
      estadoAnterior: caso.estado,
      estadoNuevo: "cerrado",
      detalle: datos.resolucion,
      usuarioId: actor.id,
      fecha: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cerrar",
      entidad: "garantia_caso",
      entidadId: caso.id,
      antes: { estado: caso.estado },
      despues: { estado: "cerrado", resolucion: datos.resolucion, numeroSerieNuevaId },
      ip,
    });
  });
}

/** El almacén de venta (normal) del local del caso. */
async function almacenDeVentaDelLocal(tx: Tx, localId: string): Promise<string> {
  const [a] = await tx
    .select({ id: almacen.id })
    .from(almacen)
    .where(and(eq(almacen.localId, localId), eq(almacen.tipo, "normal"), eq(almacen.activo, true)))
    .orderBy(asc(almacen.createdAt))
    .limit(1);
  return exigir(a, "La tienda del caso no tiene almacén de venta.").id;
}

/** La serie de la unidad del caso (vacío si no controla serie). */
async function seriesDelCaso(tx: Ejecutor, caso: FilaCaso): Promise<string[]> {
  if (caso.numeroSerieId === null) return [];
  const [s] = await tx
    .select({ serie: numeroSerie.serie })
    .from(numeroSerie)
    .where(eq(numeroSerie.id, caso.numeroSerieId));
  return s ? [s.serie] : [];
}

// ─── Cerrar con nota de crédito (6.1 y 6.3) ─────────────────────────────────

export const esquemaNotaDeCaso = z.object({
  resolucion: z.enum(["nota_credito", "cambio_otro_producto"]),
  condicionesConfirmadas: z.boolean(),
  /** Reembolso (efectivo o el medio de la venta) o, sin él, saldo (6.3). */
  reembolso: z
    .object({
      medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia", "pasarela"]),
      numeroOperacion: z.string().trim().max(40).nullish(),
    })
    .nullish(),
  aprobacion: z.object({ aprobadorId: z.uuid(), pin: z.string().max(20) }).nullish(),
});

/**
 * Cierra el caso con nota de crédito, **con la función de devolución del POS** (`registrarDevolucion`):
 * motivo «falla», el plazo de la garantía en vez de los 15 días y el reingreso al almacén de
 * garantía, todo en la misma transacción que el cierre (6.1). Pide `garantias.resolver` y, como
 * cualquier devolución, la caja del equipo y `ventas.devolver` (o el PIN de quien lo tiene).
 */
export async function cerrarCasoConNotaCredito(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  casoId: string,
  entrada: z.input<typeof esquemaNotaDeCaso>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<DevolucionRegistrada> {
  const datos = esquemaNotaDeCaso.parse(entrada);
  const id = z.uuid().parse(casoId);
  const [previo] = await obtenerDb().select().from(garantiaCaso).where(eq(garantiaCaso.id, id));
  if (!previo) throw new ErrorDeNegocio("CASO_NO_EXISTE", "Ese caso de garantía no existe.");
  autorizarEnCaso(actor, "garantias.resolver", previo, ahora);
  validarCierreCaso({ estado: previo.estado, resolucion: datos.resolucion });
  const series = await seriesDelCaso(obtenerDb(), previo);
  let estadoAnterior: EstadoCaso = previo.estado;

  const devolucionDatos: DatosDevolucion = {
    ventaId: previo.ventaId,
    lineas: [
      {
        ventaLineaId: previo.ventaLineaId,
        cantidad: previo.cantidad,
        ...(series.length > 0 ? { series } : {}),
      },
    ],
    motivo: "falla",
    condicionesConfirmadas: datos.condicionesConfirmadas,
    reembolso: datos.reembolso ?? null,
    aprobacion: datos.aprobacion ?? null,
  };
  const registrada = await registrarDevolucion(actor, tokenEquipo, devolucionDatos, ip, ahora, {
    async preparar(tx, d) {
      // Dentro de la transacción de la devolución, con la venta ya bloqueada.
      const caso = await bloquearCaso(tx, id);
      validarCierreCaso({ estado: caso.estado, resolucion: datos.resolucion });
      const linea = d.lineas[0];
      if (
        d.ventaId !== caso.ventaId ||
        d.lineas.length !== 1 ||
        linea?.ventaLineaId !== caso.ventaLineaId ||
        linea.cantidad !== caso.cantidad
      ) {
        throw new ErrorDeNegocio("CASO_NO_COINCIDE", "La devolución no es la del caso.");
      }
      estadoAnterior = caso.estado;
    },
    async cerrar(tx, d) {
      await tx
        .update(garantiaCaso)
        .set({
          estado: "cerrado",
          resolucion: datos.resolucion,
          devolucionId: d.devolucionId,
          notaCreditoId: d.notaCreditoId,
          unidadDestino: "en_garantia",
          unidadEnGarantiaDesde: d.ahora,
          cerradoEn: d.ahora,
          cerradoPor: actor.id,
          updatedAt: d.ahora,
        })
        .where(eq(garantiaCaso.id, id));
      await registrarEvento(tx, {
        casoId: id,
        accion: "cerrar",
        estadoAnterior,
        estadoNuevo: "cerrado",
        detalle: datos.resolucion,
        usuarioId: actor.id,
        fecha: d.ahora,
      });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "cerrar",
        entidad: "garantia_caso",
        entidadId: id,
        antes: { estado: estadoAnterior },
        despues: {
          estado: "cerrado",
          resolucion: datos.resolucion,
          devolucionId: d.devolucionId,
          notaCreditoId: d.notaCreditoId,
        },
        ip,
      });
    },
  });
  return registrada;
}

/** Cambio por otro producto: la venta nueva pagada con la nota (6.3). Solo se anota una vez. */
export async function vincularVentaDeCambio(
  actor: Actor,
  casoId: string,
  ventaId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const id = z.uuid().parse(ventaId);
  await obtenerDb().transaction(async (tx) => {
    const caso = await bloquearCaso(tx, casoId);
    autorizarEnCaso(actor, "garantias.resolver", caso, ahora);
    if (caso.resolucion !== "cambio_otro_producto" || caso.ventaCambioId !== null) {
      throw new ErrorDeNegocio(
        "TRANSICION_INVALIDA",
        "Solo un cambio por otro producto lleva su venta nueva, una vez.",
      );
    }
    const [v] = await tx
      .select({ localId: venta.localId })
      .from(venta)
      .where(and(eq(venta.id, id), ne(venta.estado, "anulada")));
    if (!v) throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró esa venta.");
    await tx
      .update(garantiaCaso)
      .set({ ventaCambioId: id, updatedAt: ahora })
      .where(eq(garantiaCaso.id, caso.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "garantia_caso",
      entidadId: caso.id,
      despues: { ventaCambioId: id },
      ip,
    });
  });
}

// ─── Anular (6.2) ────────────────────────────────────────────────────────────

/** Solo `recibido`, por error de registro, el admin o quien lo creó, con motivo. */
export async function anularCaso(
  actor: Actor,
  casoId: string,
  motivo: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const texto = z.string().max(300).parse(motivo).trim();
  await obtenerDb().transaction(async (tx) => {
    const caso = await bloquearCaso(tx, casoId);
    autorizarEnCaso(actor, "garantias.recibir", caso, ahora);
    validarAnulacionCaso({
      estado: caso.estado,
      motivo: texto,
      esAdmin: actor.rol === "admin",
      esQuienLoCreo: caso.createdBy === actor.id,
    });
    await tx
      .update(garantiaCaso)
      .set({
        estado: "anulado",
        anuladoEn: ahora,
        anuladoPor: actor.id,
        motivoAnulacion: texto,
        updatedAt: ahora,
      })
      .where(eq(garantiaCaso.id, caso.id));
    await registrarEvento(tx, {
      casoId: caso.id,
      accion: "anular",
      estadoAnterior: caso.estado,
      estadoNuevo: "anulado",
      detalle: texto,
      usuarioId: actor.id,
      fecha: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "garantia_caso",
      entidadId: caso.id,
      antes: { estado: caso.estado },
      despues: { estado: "anulado", motivo: texto },
      ip,
    });
  });
}

// ─── Ver un caso (11.3) ──────────────────────────────────────────────────────

export interface CasoVisto extends FilaCaso {
  clienteNombre: string | null;
  clienteTelefono: string | null;
  respuestaProveedor: RespuestaProveedor | null;
}

/**
 * Un caso con sus datos. Operaciones y compras lo ven sin nombre ni teléfono del cliente (11.3).
 */
export async function verCaso(
  actor: Actor,
  casoId: string,
  ahora: Date = new Date(),
): Promise<CasoVisto> {
  const [c] = await obtenerDb()
    .select({ caso: garantiaCaso, nombre: cliente.nombre })
    .from(garantiaCaso)
    .leftJoin(cliente, eq(cliente.id, garantiaCaso.clienteId))
    .where(eq(garantiaCaso.id, z.uuid().parse(casoId)));
  if (!c) throw new ErrorDeNegocio("CASO_NO_EXISTE", "Ese caso de garantía no existe.");
  autorizar(actor, "garantias.ver", { localId: c.caso.localId, ahora });
  const ve = veDatosDelCliente(actor, c.caso.localId, ahora);
  return {
    ...c.caso,
    contactoNombre: ve ? c.caso.contactoNombre : null,
    contactoTelefono: ve ? c.caso.contactoTelefono : "",
    clienteNombre: ve ? (c.nombre ?? c.caso.contactoNombre) : null,
    clienteTelefono: ve ? c.caso.contactoTelefono : null,
    respuestaProveedor: c.caso.respuesta,
  };
}

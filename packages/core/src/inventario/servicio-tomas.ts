// Tomas de inventario con conteo ciego (docs/modulos/inventario.md, sección 7).
// Abrir, contar por zona, cerrar el conteo, recontar lo que no cuadra y cerrar la toma: el cierre
// genera un ajuste en borrador (conteo o inventario inicial) que aprueba otra persona.
import { obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  ajusteLinea,
  almacen,
  categoria,
  codigoBarras,
  existencia,
  movimientoKardex,
  numeroSerie,
  producto,
  sku,
  tomaInventario,
  tomaLectura,
  tomaResultado,
  tomaZona,
} from "@aspire/db/schema";
import { and, desc, eq, gt, gte, inArray, isNotNull, or } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { asignarCostosIniciales } from "./ajustes";
import { esUnicoDuplicado } from "../errores/bd";
import { compararToma, normalizarSerie, type UbicacionSerie } from "../series/reglas";
import { skuControlaSerie } from "../series/servicio";
import { crearAjusteEn, type LineaNuevaAjuste } from "./servicio-ajustes";
import type { Tx } from "./servicio-kardex";
import {
  MAX_CANTIDAD_LECTURA,
  cerrarConteo,
  cerrarToma,
  estaEnAlcance,
  validarAperturaToma,
  validarLectura,
  type AlcanceToma,
  type SkuEnToma,
  type TipoToma,
} from "./tomas";

type FilaToma = typeof tomaInventario.$inferSelect;

async function leerAlmacen(tx: Tx, almacenId: string) {
  const [fila] = await tx
    .select({
      id: almacen.id,
      localId: almacen.localId,
      tipo: almacen.tipo,
      activo: almacen.activo,
    })
    .from(almacen)
    .where(eq(almacen.id, almacenId));
  if (!fila) throw new ErrorDeNegocio("ALMACEN_INVALIDO", "El almacén no existe.");
  return fila;
}

function contextoLocal(localId: string | null) {
  return localId === null ? {} : { localId };
}

function alcanceDe(toma: FilaToma): AlcanceToma | null {
  return toma.tipo === "ciclica"
    ? { categoriaIds: toma.alcanceCategoriaIds, marcaIds: toma.alcanceMarcaIds }
    : null;
}

/** Lee la toma bloqueándola y verifica el permiso en su local. */
async function leerToma(
  tx: Tx,
  actor: Actor,
  tomaId: string,
  accion: "inventario.ajustar" | "inventario.contar",
) {
  const [toma] = await tx
    .select()
    .from(tomaInventario)
    .where(eq(tomaInventario.id, z.uuid().parse(tomaId)))
    .for("update");
  if (!toma) throw new ErrorDeNegocio("TOMA_NO_EXISTE", "La toma no existe.");
  const alm = await leerAlmacen(tx, toma.almacenId);
  autorizar(actor, accion, contextoLocal(alm.localId));
  return toma;
}

function exigirEstado(toma: FilaToma, ...estados: FilaToma["estado"][]) {
  if (!estados.includes(toma.estado)) {
    throw new ErrorDeNegocio(
      "ESTADO_TOMA",
      toma.estado === "cerrada" || toma.estado === "anulada"
        ? `La toma ${toma.numero} ya está ${toma.estado}.`
        : `La toma ${toma.numero} está ${toma.estado === "abierta" ? "contándose" : "en recuento"}: ese paso no aplica ahora.`,
    );
  }
}

// ── Abrir ───────────────────────────────────────────────────────────────────

export const esquemaAbrirToma = z.object({
  almacenId: z.uuid(),
  tipo: z.enum(["inicial", "completa", "ciclica"]),
  categoriaIds: z.array(z.uuid()).max(50),
  marcaIds: z.array(z.uuid()).max(50),
  zonas: z.array(z.string()).max(30),
});
export type DatosAbrirToma = z.infer<typeof esquemaAbrirToma>;

export async function abrirToma(
  actor: Actor,
  entrada: DatosAbrirToma,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  const datos = esquemaAbrirToma.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const alm = await leerAlmacen(tx, datos.almacenId);
    autorizar(actor, "inventario.ajustar", contextoLocal(alm.localId));
    if (alm.tipo !== "normal" || !alm.activo) {
      throw new ErrorDeNegocio("ALMACEN_INVALIDO", "Elige un almacén activo de un local.");
    }
    const abiertas = await tx
      .select({ id: tomaInventario.id })
      .from(tomaInventario)
      .where(
        and(
          eq(tomaInventario.almacenId, alm.id),
          inArray(tomaInventario.estado, ["abierta", "en_recuento"]),
        ),
      );
    const conAlcance = datos.tipo === "ciclica";
    const zonas = validarAperturaToma({
      tipo: datos.tipo,
      alcance: conAlcance ? { categoriaIds: datos.categoriaIds, marcaIds: datos.marcaIds } : null,
      zonas: datos.zonas,
      hayTomaAbierta: abiertas.length > 0,
    });

    const [toma] = await tx
      .insert(tomaInventario)
      .values({
        almacenId: alm.id,
        tipo: datos.tipo,
        alcanceCategoriaIds: conAlcance ? datos.categoriaIds : [],
        alcanceMarcaIds: conAlcance ? datos.marcaIds : [],
        createdBy: actor.id,
      })
      .returning({ id: tomaInventario.id, numero: tomaInventario.numero });
    if (!toma) throw new Error("No se pudo abrir la toma.");
    await tx.insert(tomaZona).values(zonas.map((nombre) => ({ tomaId: toma.id, nombre })));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "toma_inventario",
      entidadId: toma.id,
      despues: { numero: toma.numero, almacenId: alm.id, tipo: datos.tipo, zonas },
      ip,
    });
    return toma;
  });
}

// ── Contar ──────────────────────────────────────────────────────────────────

/** Datos del SKU para el alcance: su categoría y la padre, y su marca. */
async function skusEnToma(tx: Tx, skuIds: readonly string[]): Promise<Map<string, SkuEnToma>> {
  if (skuIds.length === 0) return new Map();
  const filas = await tx
    .select({
      id: sku.id,
      categoriaId: producto.categoriaId,
      padreId: categoria.padreId,
      marcaId: producto.marcaId,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .innerJoin(categoria, eq(categoria.id, producto.categoriaId))
    .where(inArray(sku.id, [...skuIds]));
  return new Map(
    filas.map((f) => [
      f.id,
      {
        id: f.id,
        categoriaIds: f.padreId ? [f.categoriaId, f.padreId] : [f.categoriaId],
        marcaId: f.marcaId,
      },
    ]),
  );
}

export const esquemaLectura = z.object({
  tomaId: z.uuid(),
  /** Nulo en el recuento. */
  zonaId: z.uuid().nullable(),
  /** Código de barras o código del SKU, tal como se escaneó o escribió. */
  codigo: z.string().trim().min(1, "Escanea o escribe un código.").max(40),
  cantidad: z.number().int().min(1).max(MAX_CANTIDAD_LECTURA),
  /** En un SKU con serie se escanea la serie y cuenta 1 (garantias.md 4.5). */
  serie: z.string().max(60).optional(),
});
export type DatosLectura = z.infer<typeof esquemaLectura>;

export interface LecturaRegistrada {
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
}

/** Suma una lectura en la zona (o en el recuento). Nunca muestra el stock del sistema. */
export async function registrarLectura(
  actor: Actor,
  entrada: DatosLectura,
): Promise<LecturaRegistrada> {
  const datos = esquemaLectura.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, datos.tomaId, "inventario.contar");
    exigirEstado(toma, "abierta", "en_recuento");
    const ronda = toma.estado === "abierta" ? "conteo" : "recuento";

    if (ronda === "conteo") {
      if (!datos.zonaId) throw new ErrorDeNegocio("ZONA_REQUERIDA", "Elige la zona que cuentas.");
      const [zona] = await tx
        .select({ estado: tomaZona.estado, nombre: tomaZona.nombre })
        .from(tomaZona)
        .where(and(eq(tomaZona.id, datos.zonaId), eq(tomaZona.tomaId, toma.id)));
      if (!zona) throw new ErrorDeNegocio("ZONA_INVALIDA", "La zona no es de esta toma.");
      if (zona.estado === "contada") {
        throw new ErrorDeNegocio(
          "ZONA_CONTADA",
          `La zona «${zona.nombre}» ya se marcó como contada.`,
        );
      }
    }

    const [encontrado] = await tx
      .select({ id: sku.id, codigoSku: sku.codigoSku, producto: producto.nombre })
      .from(sku)
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(codigoBarras, eq(codigoBarras.skuId, sku.id))
      .where(
        and(
          eq(sku.activo, true),
          or(eq(codigoBarras.codigo, datos.codigo), eq(sku.codigoSku, datos.codigo.toUpperCase())),
        ),
      )
      .limit(1);
    const skuToma = encontrado ? (await skusEnToma(tx, [encontrado.id])).get(encontrado.id) : null;
    const enRecuento =
      ronda === "recuento"
        ? new Set(
            (
              await tx
                .select({ skuId: tomaResultado.skuId })
                .from(tomaResultado)
                .where(
                  and(eq(tomaResultado.tomaId, toma.id), eq(tomaResultado.requiereRecuento, true)),
                )
            ).map((r) => r.skuId),
          )
        : new Set<string>();
    validarLectura({
      sku: skuToma ?? null,
      cantidad: datos.cantidad,
      alcance: alcanceDe(toma),
      ronda,
      skusEnRecuento: enRecuento,
    });
    if (!encontrado) throw new Error("SKU validado sin datos.");

    // En la toma inicial no entra un SKU que ya tiene movimientos aquí.
    if (toma.tipo === "inicial") {
      const [conStock] = await tx
        .select({ id: existencia.id })
        .from(existencia)
        .where(and(eq(existencia.almacenId, toma.almacenId), eq(existencia.skuId, encontrado.id)));
      if (conStock) {
        throw new ErrorDeNegocio(
          "YA_TIENE_MOVIMIENTOS",
          "Este producto ya tiene stock en este almacén: se cuenta en una toma completa o cíclica.",
        );
      }
    }

    // Garantías (4.5): un SKU con serie se cuenta escaneando series, cada una vale 1.
    let serie: string | null = null;
    if (await skuControlaSerie(tx, encontrado.id)) {
      if (!datos.serie) {
        throw new ErrorDeNegocio("SERIE_REQUERIDA", "Este producto se cuenta escaneando su serie.");
      }
      if (datos.cantidad !== 1) {
        throw new ErrorDeNegocio("CANTIDAD_INVALIDA", "Cada serie cuenta 1.");
      }
      serie = normalizarSerie(datos.serie);
    } else if (datos.serie) {
      throw new ErrorDeNegocio("SERIE_NO_APLICA", "Este producto no controla número de serie.");
    }
    try {
      await tx.insert(tomaLectura).values({
        tomaId: toma.id,
        zonaId: ronda === "conteo" ? datos.zonaId : null,
        skuId: encontrado.id,
        cantidad: datos.cantidad,
        ronda,
        serie,
        createdBy: actor.id,
      });
    } catch (error) {
      if (esUnicoDuplicado(error, "toma_lectura_serie_unica")) {
        throw new ErrorDeNegocio("SERIE_DUPLICADA", `La serie ${serie ?? ""} ya se contó.`);
      }
      throw error;
    }
    return {
      skuId: encontrado.id,
      codigoSku: encontrado.codigoSku,
      producto: encontrado.producto,
      cantidad: datos.cantidad,
    };
  });
}

/** Borra la última lectura propia de la zona (o del recuento), mientras no se haya cerrado. */
export async function borrarUltimaLectura(
  actor: Actor,
  entrada: { tomaId: string; zonaId: string | null },
): Promise<void> {
  const zonaId = z.uuid().nullable().parse(entrada.zonaId);
  await obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, entrada.tomaId, "inventario.contar");
    exigirEstado(toma, "abierta", "en_recuento");
    const ronda = toma.estado === "abierta" ? "conteo" : "recuento";
    if (zonaId) {
      const [zona] = await tx
        .select({ estado: tomaZona.estado })
        .from(tomaZona)
        .where(and(eq(tomaZona.id, zonaId), eq(tomaZona.tomaId, toma.id)));
      if (zona?.estado !== "pendiente") {
        throw new ErrorDeNegocio("ZONA_CONTADA", "La zona ya se marcó como contada.");
      }
    }
    const [ultima] = await tx
      .select({ id: tomaLectura.id })
      .from(tomaLectura)
      .where(
        and(
          eq(tomaLectura.tomaId, toma.id),
          eq(tomaLectura.ronda, ronda),
          eq(tomaLectura.createdBy, actor.id),
          zonaId ? eq(tomaLectura.zonaId, zonaId) : undefined,
        ),
      )
      .orderBy(desc(tomaLectura.createdAt), desc(tomaLectura.id))
      .limit(1);
    if (!ultima) throw new ErrorDeNegocio("SIN_LECTURAS", "No tienes lecturas para borrar.");
    await tx.delete(tomaLectura).where(eq(tomaLectura.id, ultima.id));
  });
}

/** Marca la zona como contada: ya no admite lecturas. */
export async function marcarZonaContada(
  actor: Actor,
  entrada: { tomaId: string; zonaId: string },
): Promise<void> {
  const zonaId = z.uuid().parse(entrada.zonaId);
  await obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, entrada.tomaId, "inventario.contar");
    exigirEstado(toma, "abierta");
    const actualizadas = await tx
      .update(tomaZona)
      .set({ estado: "contada", contadaPor: actor.id, contadaEn: new Date() })
      .where(
        and(
          eq(tomaZona.id, zonaId),
          eq(tomaZona.tomaId, toma.id),
          eq(tomaZona.estado, "pendiente"),
        ),
      )
      .returning({ id: tomaZona.id });
    if (actualizadas.length === 0) {
      throw new ErrorDeNegocio("ZONA_CONTADA", "La zona ya estaba contada o no es de esta toma.");
    }
  });
}

// ── Cerrar ──────────────────────────────────────────────────────────────────

/**
 * Cierra el conteo: compara con el stock y deja los resultados. Si nada requiere recuento,
 * cierra la toma de una vez.
 */
export async function cerrarConteoDeToma(
  actor: Actor,
  tomaId: string,
  ip: string | null,
): Promise<{ recuento: number; ajusteId: string | null }> {
  return obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, tomaId, "inventario.ajustar");
    exigirEstado(toma, "abierta");

    const zonas = await tx
      .select({ nombre: tomaZona.nombre, estado: tomaZona.estado })
      .from(tomaZona)
      .where(eq(tomaZona.tomaId, toma.id));
    const lecturas = await tx
      .select({ skuId: tomaLectura.skuId, cantidad: tomaLectura.cantidad })
      .from(tomaLectura)
      .where(and(eq(tomaLectura.tomaId, toma.id), eq(tomaLectura.ronda, "conteo")));

    // Stock del sistema: los SKUs del alcance con saldo en el almacén (la inicial parte de cero).
    const sistema = new Map<string, number>();
    if (toma.tipo !== "inicial") {
      const saldos = await tx
        .select({ skuId: existencia.skuId, cantidad: existencia.cantidad })
        .from(existencia)
        .where(and(eq(existencia.almacenId, toma.almacenId), gt(existencia.cantidad, 0)));
      const datos = await skusEnToma(
        tx,
        saldos.map((s) => s.skuId),
      );
      const alcance = alcanceDe(toma);
      for (const s of saldos) {
        const d = datos.get(s.skuId);
        if (d && estaEnAlcance(d, alcance)) sistema.set(s.skuId, s.cantidad);
      }
    }
    const movidos = new Set(
      (
        await tx
          .selectDistinct({ skuId: movimientoKardex.skuId })
          .from(movimientoKardex)
          .where(
            and(
              eq(movimientoKardex.almacenId, toma.almacenId),
              gte(movimientoKardex.fecha, toma.createdAt),
            ),
          )
      ).map((m) => m.skuId),
    );

    const resultados = cerrarConteo({ tipo: toma.tipo, zonas, sistema, lecturas, movidos });
    if (resultados.length > 0) {
      await tx.insert(tomaResultado).values(resultados.map((r) => ({ tomaId: toma.id, ...r })));
    }
    const recuento = resultados.filter((r) => r.requiereRecuento).length;
    if (recuento > 0) {
      await tx
        .update(tomaInventario)
        .set({ estado: "en_recuento" })
        .where(eq(tomaInventario.id, toma.id));
      return { recuento, ajusteId: null };
    }
    const ajusteId = await finalizar(tx, actor, toma, ip);
    return { recuento: 0, ajusteId };
  });
}

/** Termina el recuento y cierra la toma. */
export async function cerrarTomaDeInventario(
  actor: Actor,
  tomaId: string,
  ip: string | null,
): Promise<{ ajusteId: string | null }> {
  return obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, tomaId, "inventario.ajustar");
    exigirEstado(toma, "en_recuento");
    return { ajusteId: await finalizar(tx, actor, toma, ip) };
  });
}

/** Aplica el recuento, guarda los resultados finales y genera el ajuste en borrador. */
async function finalizar(tx: Tx, actor: Actor, toma: FilaToma, ip: string | null) {
  const resultados = await tx
    .select({
      skuId: tomaResultado.skuId,
      sistema: tomaResultado.sistema,
      conteo: tomaResultado.conteo,
      movido: tomaResultado.movido,
      requiereRecuento: tomaResultado.requiereRecuento,
    })
    .from(tomaResultado)
    .where(eq(tomaResultado.tomaId, toma.id));
  const lecturasRecuento = await tx
    .select({ skuId: tomaLectura.skuId, cantidad: tomaLectura.cantidad })
    .from(tomaLectura)
    .where(and(eq(tomaLectura.tomaId, toma.id), eq(tomaLectura.ronda, "recuento")));

  const cierre = cerrarToma({
    tipo: toma.tipo,
    resultados,
    lecturasRecuento,
    recuentoTerminado: true,
  });
  for (const r of cierre.resultados) {
    await tx
      .update(tomaResultado)
      .set({ recuento: r.recuento, final: r.final })
      .where(and(eq(tomaResultado.tomaId, toma.id), eq(tomaResultado.skuId, r.skuId)));
  }

  const inicial = toma.tipo === "inicial";
  const lineasAjuste: LineaNuevaAjuste[] = inicial
    ? cierre.lineasInicial.map((l) => ({ skuId: l.skuId, cantidadContada: l.cantidad }))
    : cierre.lineasConteo.map((l) => ({ skuId: l.skuId, cantidadContada: l.cantidadContada }));
  // Garantías (4.5): un SKU con serie se compara por series, no solo por cantidad (GS-17, GS-18).
  const porSerie = await lineasPorSerie(
    tx,
    toma,
    resultados.map((r) => r.skuId),
  );
  const lineasFinales = [
    ...lineasAjuste.filter((l) => !porSerie.has(l.skuId)),
    ...[...porSerie.values()].filter((l) => (l.series?.length ?? 0) > 0),
  ];

  let ajusteId: string | null = null;
  if (lineasFinales.length > 0) {
    const creado = await crearAjusteEn(tx, {
      actorId: actor.id,
      almacenId: toma.almacenId,
      motivo: inicial ? "inventario_inicial" : "conteo",
      observacion: `Toma ${toma.numero}`,
      tomaId: toma.id,
      lineas: lineasFinales,
      ip,
    });
    ajusteId = creado.id;
  }
  await tx
    .update(tomaInventario)
    .set({
      estado: "cerrada",
      recuentoTerminado: true,
      cerradaEn: new Date(),
      cerradaPor: actor.id,
      ajusteId,
    })
    .where(eq(tomaInventario.id, toma.id));
  await registrarAuditoria(tx, {
    usuarioId: actor.id,
    accion: "aprobar",
    entidad: "toma_inventario",
    entidadId: toma.id,
    antes: { estado: toma.estado },
    despues: { estado: "cerrada", numero: toma.numero, ajusteId },
    ip,
  });
  return ajusteId;
}

/** Anula una toma que aún no se cerró. Sus lecturas quedan, pero no generan ajuste. */
export async function anularToma(actor: Actor, tomaId: string, ip: string | null): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    const toma = await leerToma(tx, actor, tomaId, "inventario.ajustar");
    exigirEstado(toma, "abierta", "en_recuento");
    await tx
      .update(tomaInventario)
      .set({ estado: "anulada" })
      .where(eq(tomaInventario.id, toma.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "toma_inventario",
      entidadId: toma.id,
      antes: { estado: toma.estado },
      despues: { estado: "anulada", numero: toma.numero },
      ip,
    });
  });
}

// ── Costos del inventario inicial ───────────────────────────────────────────

export const esquemaCostosIniciales = z.object({
  ajusteId: z.uuid(),
  porProducto: z.array(
    z.object({ productoId: z.uuid(), costo: z.string().trim().min(1), estimado: z.boolean() }),
  ),
  porSku: z.array(
    z.object({ skuId: z.uuid(), costo: z.string().trim().min(1), estimado: z.boolean() }),
  ),
});
export type DatosCostosIniciales = z.infer<typeof esquemaCostosIniciales>;

/**
 * Pone el costo (sin IGV) a las líneas de un inventario inicial en borrador: el del producto
 * vale para todas sus tallas y colores, y el del SKU lo corrige. Solo quien ve costos.
 */
export async function guardarCostosIniciales(
  actor: Actor,
  entrada: DatosCostosIniciales,
  ip: string | null,
): Promise<{ sinCosto: number }> {
  autorizar(actor, "costos.ver");
  const datos = esquemaCostosIniciales.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const [aj] = await tx
      .select({
        id: ajusteInventario.id,
        motivo: ajusteInventario.motivo,
        estado: ajusteInventario.estado,
        numero: ajusteInventario.numero,
      })
      .from(ajusteInventario)
      .where(eq(ajusteInventario.id, datos.ajusteId))
      .for("update");
    if (!aj || aj.motivo !== "inventario_inicial" || aj.estado !== "borrador") {
      throw new ErrorDeNegocio(
        "AJUSTE_NO_PENDIENTE",
        "Solo se ponen costos a un inventario inicial pendiente.",
      );
    }
    const lineas = await tx
      .select({ id: ajusteLinea.id, skuId: ajusteLinea.skuId, productoId: sku.productoId })
      .from(ajusteLinea)
      .innerJoin(sku, eq(sku.id, ajusteLinea.skuId))
      .where(eq(ajusteLinea.ajusteId, aj.id));
    const { lineas: conCosto, sinCosto } = asignarCostosIniciales({
      lineas: lineas.map((l) => ({ skuId: l.skuId, productoId: l.productoId, cantidad: 1 })),
      porProducto: new Map(
        datos.porProducto.map((p) => [p.productoId, { costo: p.costo, estimado: p.estimado }]),
      ),
      porSku: new Map(datos.porSku.map((s) => [s.skuId, { costo: s.costo, estimado: s.estimado }])),
    });
    const porSku = new Map(lineas.map((l) => [l.skuId, l.id]));
    for (const l of conCosto) {
      await tx
        .update(ajusteLinea)
        .set({ costoUnitario: l.costoUnitario, costoEstimado: l.costoEstimado })
        .where(
          eq(ajusteLinea.id, exigir(porSku.get(l.skuId), "Una línea no corresponde a la toma.")),
        );
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "ajuste_inventario",
      entidadId: aj.id,
      despues: {
        numero: aj.numero,
        costos: conCosto.map((l) => ({
          skuId: l.skuId,
          costo: l.costoUnitario,
          estimado: l.costoEstimado,
        })),
      },
      ip,
    });
    return { sinCosto: sinCosto.length };
  });
}

export type { TipoToma };

/**
 * Garantías (4.5): por cada SKU con serie de la toma, compara las series escaneadas (conteo y
 * recuento) con las `en_stock` del almacén. Faltantes salen, sobrantes entran y las que figuran en
 * otro lugar quedan marcadas: el ajuste no se aprueba hasta resolverlas. Las vendidas no se ajustan.
 */
async function lineasPorSerie(
  tx: Tx,
  toma: FilaToma,
  skuIds: readonly string[],
): Promise<Map<string, LineaNuevaAjuste>> {
  const lineas = new Map<string, LineaNuevaAjuste>();
  const leidas = await tx
    .select({ skuId: tomaLectura.skuId, serie: tomaLectura.serie })
    .from(tomaLectura)
    .where(and(eq(tomaLectura.tomaId, toma.id), isNotNull(tomaLectura.serie)));
  const todos = [...new Set([...skuIds, ...leidas.map((l) => l.skuId)])];
  for (const skuId of todos) {
    if (!(await skuControlaSerie(tx, skuId))) continue;
    const escaneadas = [
      ...new Set(leidas.filter((l) => l.skuId === skuId).map((l) => l.serie ?? "")),
    ];
    const [datos] = await tx
      .select({ productoId: sku.productoId })
      .from(sku)
      .where(eq(sku.id, skuId));
    const filas = await tx
      .select({
        serie: numeroSerie.serie,
        skuId: numeroSerie.skuId,
        estado: numeroSerie.estado,
        almacenId: numeroSerie.almacenId,
      })
      .from(numeroSerie)
      .where(
        and(
          eq(numeroSerie.productoId, exigir(datos, "SKU sin producto.").productoId),
          or(
            and(
              eq(numeroSerie.skuId, skuId),
              eq(numeroSerie.estado, "en_stock"),
              eq(numeroSerie.almacenId, toma.almacenId),
            ),
            escaneadas.length > 0 ? inArray(numeroSerie.serie, escaneadas) : undefined,
          ),
        ),
      );
    const ubicaciones = new Map<string, UbicacionSerie>(
      filas.map((f) => [
        f.serie,
        // Una serie de otra talla o color del mismo modelo se revisa como «en otro lugar».
        f.skuId === skuId
          ? { estado: f.estado, almacenId: f.almacenId }
          : { estado: "baja", almacenId: null },
      ]),
    );
    const r = compararToma({ almacenId: toma.almacenId, escaneadas, ubicaciones });
    lineas.set(skuId, {
      skuId,
      cantidadContada: r.cantidadFinal,
      series: [
        ...r.faltantes.map((serie) => ({ serie, sentido: "sale" as const })),
        ...r.sobrantes.map((serie) => ({ serie, sentido: "entra" as const })),
        ...r.enOtroLugar.map((serie) => ({ serie, sentido: "otro_lugar" as const })),
      ],
    });
  }
  return lineas;
}

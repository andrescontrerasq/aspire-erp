// Disponibilidad que ve la tienda web (docs/modulos/tienda.md, sección 4.6).
//
// Con cada movimiento del kardex, de los SKU publicados en la web se recalcula el disponible web
// (el central completo + lo que cada tienda tiene por encima de la unidad que se guarda) y su
// nivel («Disponible», «Últimas unidades», «Agotado»). El evento `disponibilidad` solo sale la
// primera vez o cuando cambia el nivel, en la misma transacción que el movimiento. El nivel
// depende de las existencias de todos los almacenes y de las reservas, así que se serializa por
// SKU con un candado de la transacción: dos movimientos casi simultáneos no emiten un nivel viejo.
import { existencia, almacen, local } from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { skusPublicadosEnWeb } from "../catalogo/web-lectura";
import type { Tx } from "../catalogo/productos";
import { unidadesGuardadasWeb } from "../maestros/servicio";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import {
  debeEmitirDisponibilidad,
  disponibleWeb,
  encolarEvento,
  guardarNivelWeb,
  leerNivelWebEn,
  nivelDeDisponible,
  type DisponibleDeAlmacen,
} from "../tienda";

export async function actualizarDisponibilidadWeb(
  tx: Tx,
  skuIds: readonly string[],
  opciones: {
    /** Emite aunque el nivel no haya cambiado (al publicar un producto: la tienda necesita todo). */
    forzar?: boolean;
    ahora?: Date;
  } = {},
): Promise<void> {
  const publicados = [...(await skusPublicadosEnWeb(tx, [...new Set(skuIds)]))].sort();
  if (publicados.length === 0) return;
  const ahora = opciones.ahora ?? new Date();

  // En orden y antes de leer: nadie más recalcula estos SKU hasta que esta transacción termine.
  for (const id of publicados) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`nivel-web:${id}`}))`);
  }

  const [unidadGuardada, reservas, filas] = await Promise.all([
    unidadesGuardadasWeb(tx),
    reservasActivasPorAlmacenSku(tx, publicados, ahora),
    tx
      .select({
        almacenId: existencia.almacenId,
        skuId: existencia.skuId,
        cantidad: existencia.cantidad,
        tipoLocal: local.tipo,
      })
      .from(existencia)
      .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
      .innerJoin(local, eq(local.id, almacen.localId))
      // El almacén de tránsito y el local virtual no venden por la web.
      .where(
        and(
          inArray(existencia.skuId, publicados),
          eq(almacen.tipo, "normal"),
          inArray(local.tipo, ["almacen", "tienda"]),
        ),
      ),
  ]);

  const porSku = new Map<string, DisponibleDeAlmacen[]>();
  for (const f of filas) {
    const reservado = reservas.get(`${f.almacenId}:${f.skuId}`) ?? 0;
    const lista = porSku.get(f.skuId) ?? [];
    lista.push({
      tipo: f.tipoLocal === "almacen" ? "central" : "tienda",
      disponible: Math.max(0, f.cantidad - reservado),
    });
    porSku.set(f.skuId, lista);
  }

  for (const skuId of publicados) {
    const nivel = nivelDeDisponible(disponibleWeb(porSku.get(skuId) ?? [], unidadGuardada));
    const anterior = await leerNivelWebEn(tx, skuId);
    if (!opciones.forzar && !debeEmitirDisponibilidad(anterior, nivel)) continue;
    await guardarNivelWeb(tx, skuId, nivel);
    await encolarEvento(tx, { tipo: "disponibilidad", entidadId: skuId, datos: { nivel } });
  }
}

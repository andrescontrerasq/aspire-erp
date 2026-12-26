// Ayudas de las pruebas de integración de la guía de remisión: locales propios con su serie `T`,
// transferencias en borrador y un doble programable de `ProveedorGuias`. Nunca llama a Nubefact.
import { obtenerDb } from "@aspire/db";
import { almacen, envioSunat, guiaRemision, local, serie, sku } from "@aspire/db/schema";
import { asc, eq } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
import type { Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import type { TrasladoIngresado } from "../facturacion/guia";
import { respuestaAceptada, respuestaGuia, traslado } from "../facturacion/guia-de-prueba";
import type { ProveedorGuias } from "../facturacion/guia-proveedor";
import type { RespuestaGuiaNubefact, ResultadoGuia } from "../facturacion/guia-respuesta";
import type { FalloNubefact } from "../facturacion/respuesta";
import { crearTransferencia } from "../inventario/servicio-transferencias";
import { cargarStockDePrueba, crearLocalDePrueba } from "../inventario/stock-de-prueba";
import { crearSkuDePrueba } from "./integracion";

/** Mediodía de hoy en Lima: así ninguna prueba cambia de día a mitad de la corrida. */
export const HOY = diaEnLima(new Date());
export const AHORA = new Date(`${HOY}T17:00:00Z`);
export const enDias = (dias: number) => new Date(AHORA.getTime() + dias * 86_400_000);

export interface LocalConSerie {
  codigo: string;
  localId: string;
  almacenId: string;
  serie: string;
}

export async function crearSerieGuia(localId: string): Promise<string> {
  // Al azar entre 36³: si la base de pruebas ya la tiene, se prueba con otra.
  for (;;) {
    const codigo = `T${randomInt(36 ** 3)
      .toString(36)
      .padStart(3, "0")
      .toUpperCase()}`;
    const creada = await obtenerDb()
      .insert(serie)
      .values({ localId, tipoDocumento: "09", serie: codigo })
      .onConflictDoNothing()
      .returning({ id: serie.id });
    if (creada.length > 0) return codigo;
  }
}

export async function localConSerie(conSerie = true): Promise<LocalConSerie> {
  const codigo = `IG${randomBytes(3).toString("hex").toUpperCase()}`;
  await crearLocalDePrueba({ codigo, creadoPor: "demo.admin" });
  const [fila] = await obtenerDb()
    .select({ localId: local.id, almacenId: almacen.id })
    .from(local)
    .innerJoin(almacen, eq(almacen.localId, local.id))
    .where(eq(local.codigo, codigo));
  if (!fila) throw new Error("No se creó el local de prueba.");
  return { codigo, ...fila, serie: conSerie ? await crearSerieGuia(fila.localId) : "" };
}

export async function skuEn(origen: LocalConSerie, cantidad: number, creadorId: string) {
  const id = await crearSkuDePrueba(creadorId);
  const [f] = await obtenerDb().select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, id));
  await cargarStockDePrueba({
    codigoSku: f?.codigo ?? "",
    codigoLocal: origen.codigo,
    cantidad,
    costo: "20.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  return id;
}

export interface TransferenciaDePrueba {
  id: string;
  numero: string;
  origen: LocalConSerie;
  destino: LocalConSerie;
  sku1: string;
  sku2: string;
}

/** TR-A de la spec: 10 × SKU-1 (de 12) y 5 × SKU-2 (de 5), entre dos locales nuevos. */
export async function transferenciaA(
  actor: Actor,
  opciones: { stock1?: number; origen?: LocalConSerie } = {},
): Promise<TransferenciaDePrueba> {
  const origen = opciones.origen ?? (await localConSerie());
  const destino = await localConSerie();
  const sku1 = await skuEn(origen, opciones.stock1 ?? 12, actor.id);
  const sku2 = await skuEn(origen, 5, actor.id);
  const tr = await crearTransferencia(
    actor,
    {
      almacenOrigenId: origen.almacenId,
      almacenDestinoId: destino.almacenId,
      observacion: "",
      lineas: [
        { skuId: sku1, cantidad: 10 },
        { skuId: sku2, cantidad: 5 },
      ],
    },
    null,
  );
  return { ...tr, origen, destino, sku1, sku2 };
}

export const trasladoHoy = (cambios: Partial<TrasladoIngresado> = {}) =>
  traslado({ fechaTraslado: HOY, ...cambios });

export async function guiaDe(id: string) {
  const [fila] = await obtenerDb().select().from(guiaRemision).where(eq(guiaRemision.id, id));
  if (!fila) throw new Error(`No existe la guía ${id}.`);
  return fila;
}

export async function intentosDeGuia(id: string) {
  return obtenerDb()
    .select()
    .from(envioSunat)
    .where(eq(envioSunat.guiaRemisionId, id))
    .orderBy(asc(envioSunat.createdAt), asc(envioSunat.id));
}

type Respuesta =
  | Partial<RespuestaGuiaNubefact>
  | { fallo: FalloNubefact; mensaje?: string }
  /** Se ejecuta en medio de la llamada (para probar dos procesos a la vez). */
  | (() => Promise<Partial<RespuestaGuiaNubefact> | { fallo: FalloNubefact; mensaje?: string }>);

export const falloGuia = (codigo: number, mensaje?: string) => ({
  fallo: {
    tipo: "nubefact" as const,
    codigo,
    ...(mensaje === undefined ? {} : { detalle: mensaje }),
  },
  ...(mensaje === undefined ? {} : { mensaje }),
});
export const sinRespuesta = { fallo: { tipo: "timeout" as const } };
/** SUNAT acepta. */
export const aceptada: Partial<RespuestaGuiaNubefact> = respuestaAceptada();

/**
 * Responde en orden con lo programado; sin programa, la emisión queda «enviado» y la consulta,
 * aceptada. La serie y el número son siempre los de la llamada.
 */
export function proveedorDeGuias(programa: { emitir?: Respuesta[]; consultar?: Respuesta[] } = {}) {
  const emitir = [...(programa.emitir ?? [])];
  const consultar = [...(programa.consultar ?? [])];
  const llamadas: { operacion: "emitir" | "consultar"; cuerpo: unknown }[] = [];
  async function responder(
    siguiente: Respuesta,
    id: { serie: string; numero: number },
  ): Promise<ResultadoGuia> {
    const r = typeof siguiente === "function" ? await siguiente() : siguiente;
    if ("fallo" in r) return { ok: false, fallo: r.fallo, mensaje: r.mensaje ?? "Fallo simulado." };
    return {
      ok: true,
      respuesta: respuestaGuia({ ...r, serie: id.serie, numero: id.numero }),
    };
  }
  const proveedor: ProveedorGuias = {
    emitirGuia(guia) {
      llamadas.push({ operacion: "emitir", cuerpo: guia });
      return responder(emitir.shift() ?? {}, guia);
    },
    consultarGuia(consulta) {
      llamadas.push({ operacion: "consultar", cuerpo: consulta });
      return responder(consultar.shift() ?? aceptada, consulta);
    },
  };
  return { proveedor, llamadas };
}

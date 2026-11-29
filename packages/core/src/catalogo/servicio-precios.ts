// Precios con historial (docs/modulos/catalogo.md, sección 4). Un precio nunca se edita:
// se cierra el vigente y se crea uno nuevo. La base de datos lo hace cumplir con un trigger.
import { obtenerDb } from "@aspire/db";
import { listaPrecio, precio } from "@aspire/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { emitirPrecioWeb } from "./publicacion-web";
import { aTexto, comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { validarEscalas, type FilaEscala } from "./precios";

type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

/**
 * Deja vigentes exactamente estas escalas para el SKU en la lista. Las que no cambian se
 * conservan; las que cambian o se quitan se cierran; las nuevas empiezan ahora.
 * Se usa dentro de otra transacción (por ejemplo, al crear un producto).
 */
export async function guardarEscalasEn(
  tx: Tx,
  actor: Actor,
  listaId: string,
  skuId: string,
  filas: readonly FilaEscala[],
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ cerradas: number; creadas: number }> {
  autorizar(actor, "precios.gestionar");

  const [lista] = await tx
    .select({ tipo: listaPrecio.tipo, activo: listaPrecio.activo })
    .from(listaPrecio)
    .where(eq(listaPrecio.id, listaId));
  if (!lista?.activo) {
    throw new ErrorDeNegocio("LISTA_INVALIDA", "La lista de precios no existe o está inactiva.");
  }
  const esBase = lista.tipo === "base";
  if (esBase && filas.length === 0) {
    throw new ErrorDeNegocio("PRECIO_BASE_REQUERIDO", "En la lista base el SKU necesita precio.");
  }
  const errores = validarEscalas(filas, { esBase });
  if (errores.length > 0) throw new ErrorDeNegocio("ESCALAS_INVALIDAS", errores.join(" "));

  const vigentes = await tx
    .select({ id: precio.id, cantidadMinima: precio.cantidadMinima, precio: precio.precio })
    .from(precio)
    .where(
      and(eq(precio.listaPrecioId, listaId), eq(precio.skuId, skuId), isNull(precio.vigenteHasta)),
    )
    .for("update");

  const nuevas = new Map(filas.map((f) => [f.cantidadMinima, monto(f.precio)]));
  const cerrar = vigentes.filter((v) => {
    const nuevo = nuevas.get(v.cantidadMinima);
    return !nuevo || comparar(nuevo, monto(v.precio)) !== 0;
  });
  const conservar = new Set(
    vigentes.filter((v) => !cerrar.includes(v)).map((v) => v.cantidadMinima),
  );
  const crear = [...nuevas].filter(([cantidad]) => !conservar.has(cantidad));
  if (cerrar.length === 0 && crear.length === 0) return { cerradas: 0, creadas: 0 };

  for (const v of cerrar) {
    await tx.update(precio).set({ vigenteHasta: ahora }).where(eq(precio.id, v.id));
  }
  if (crear.length > 0) {
    await tx.insert(precio).values(
      crear.map(([cantidadMinima, valor]) => ({
        listaPrecioId: listaId,
        skuId,
        cantidadMinima,
        precio: aTexto(valor),
        vigenteDesde: ahora,
        createdBy: actor.id,
      })),
    );
  }

  // La web solo ve el precio de la lista base desde 1 unidad (punto 3): si cambió, sale el evento.
  const cambioElPrecioDeUnaUnidad =
    cerrar.some((v) => v.cantidadMinima === 1) || crear.some(([cantidad]) => cantidad === 1);
  const unaUnidad = nuevas.get(1);
  if (esBase && cambioElPrecioDeUnaUnidad && unaUnidad) {
    await emitirPrecioWeb(tx, skuId, aTexto(unaUnidad));
  }

  await registrarAuditoria(tx, {
    usuarioId: actor.id,
    accion: "modificar",
    entidad: "precio",
    entidadId: skuId,
    antes: {
      listaId,
      escalas: vigentes.map((v) => ({ desde: v.cantidadMinima, precio: v.precio })),
    },
    despues: {
      listaId,
      escalas: [...nuevas]
        .sort(([a], [b]) => a - b)
        .map(([desde, valor]) => ({ desde, precio: aTexto(valor) })),
    },
    ip,
  });
  return { cerradas: cerrar.length, creadas: crear.length };
}

/** Versión independiente: abre su propia transacción. */
export async function guardarEscalas(
  actor: Actor,
  listaId: string,
  skuId: string,
  filas: readonly FilaEscala[],
  ip: string | null,
): Promise<{ cerradas: number; creadas: number }> {
  autorizar(actor, "precios.gestionar");
  return obtenerDb().transaction((tx) => guardarEscalasEn(tx, actor, listaId, skuId, filas, ip));
}

export async function obtenerListaBase(actor: Actor): Promise<{ id: string; nombre: string }> {
  autorizar(actor, "catalogo.ver");
  const [base] = await obtenerDb()
    .select({ id: listaPrecio.id, nombre: listaPrecio.nombre })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "base"));
  if (!base) throw new Error("No existe la lista base: corre pnpm db:seed.");
  return base;
}

/** Escalas vigentes de un SKU en una lista, ordenadas por cantidad. */
export async function escalasVigentes(
  actor: Actor,
  listaId: string,
  skuId: string,
): Promise<FilaEscala[]> {
  autorizar(actor, "catalogo.ver");
  return obtenerDb()
    .select({ cantidadMinima: precio.cantidadMinima, precio: precio.precio })
    .from(precio)
    .where(
      and(eq(precio.listaPrecioId, listaId), eq(precio.skuId, skuId), isNull(precio.vigenteHasta)),
    )
    .orderBy(asc(precio.cantidadMinima));
}

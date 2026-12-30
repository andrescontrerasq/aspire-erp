// Solo pruebas e2e y desarrollo: carga stock a un SKU como inventario inicial, creado por un
// usuario y aprobado por otro (el mismo camino que en la tienda). Se niega a correr en producción.
import { obtenerDb } from "@aspire/db";
import { almacen, local, sku, usuario } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { obtenerActor } from "../acceso/servicio";
import { esUnicoDuplicado } from "../errores/bd";
import { aprobarAjuste, crearAjusteEn } from "./servicio-ajustes";

export async function cargarStockDePrueba(datos: {
  codigoSku: string;
  codigoLocal: string;
  cantidad: number;
  /** Sin IGV. */
  costo: string;
  costoEstimado?: boolean;
  /** Usuario (nombre de ingreso) que crea el ajuste. */
  creadoPor: string;
  /** Usuario que lo aprueba: debe ser otro. */
  aprobadoPor: string;
  /** Producto con serie: una por unidad, que entran con el inventario inicial. */
  series?: readonly string[];
}): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("cargarStockDePrueba no se usa en producción.");
  }
  const db = obtenerDb();
  const idDe = async (nombre: string) => {
    const [fila] = await db
      .select({ id: usuario.id })
      .from(usuario)
      .where(eq(usuario.username, nombre));
    if (!fila) throw new Error(`No existe el usuario ${nombre}.`);
    return fila.id;
  };
  const [filaSku] = await db
    .select({ id: sku.id })
    .from(sku)
    .where(eq(sku.codigoSku, datos.codigoSku));
  const [filaAlmacen] = await db
    .select({ id: almacen.id })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    // El principal: una tienda puede tener también «Personalización» y «Garantía».
    .where(and(eq(local.codigo, datos.codigoLocal), eq(almacen.tipo, "normal")));
  if (!filaSku || !filaAlmacen) throw new Error("SKU o local inexistente.");

  const creador = await idDe(datos.creadoPor);
  const aprobador = await obtenerActor(await idDe(datos.aprobadoPor));
  if (!aprobador) throw new Error(`No existe el usuario ${datos.aprobadoPor}.`);

  const { id } = await db.transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: creador,
      almacenId: filaAlmacen.id,
      motivo: "inventario_inicial",
      observacion: "Stock de prueba",
      lineas: [
        {
          skuId: filaSku.id,
          cantidadContada: datos.cantidad,
          costoUnitario: datos.costo,
          costoEstimado: datos.costoEstimado ?? false,
          ...(datos.series
            ? { series: datos.series.map((serie) => ({ serie, sentido: "entra" as const })) }
            : {}),
        },
      ],
      ip: null,
    }),
  );
  await aprobarAjuste(aprobador, id, null);
}

/** Solo pruebas: un local tienda con su almacén, con el primer código de establecimiento libre. */
export async function crearLocalDePrueba(datos: {
  codigo: string;
  creadoPor: string;
}): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("crearLocalDePrueba no se usa en producción.");
  }
  const db = obtenerDb();
  const [creador] = await db
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, datos.creadoPor));
  if (!creador) throw new Error(`No existe el usuario ${datos.creadoPor}.`);
  // Dos pruebas en paralelo pueden elegir el mismo código libre: se reintenta con otro.
  for (let intento = 0; ; intento++) {
    try {
      await insertarLocal(datos.codigo, creador.id);
      return;
    } catch (error) {
      if (intento >= 4 || !esUnicoDuplicado(error, "local_establecimiento_unico")) throw error;
    }
  }
}

async function insertarLocal(codigo: string, creadorId: string): Promise<void> {
  const db = obtenerDb();
  const usados = new Set(
    (await db.select({ c: local.codigoEstablecimientoSunat }).from(local)).map((f) => f.c),
  );
  const libres: string[] = [];
  for (let n = 9999; n >= 1000 && libres.length < 50; n--) {
    if (!usados.has(String(n))) libres.push(String(n));
  }
  // Uno al azar entre los primeros libres, para no chocar siempre con el mismo.
  const establecimiento = libres[Math.floor(Math.random() * libres.length)] ?? "";
  const datos = { codigo };
  const creador = { id: creadorId };
  await db.transaction(async (tx) => {
    const [l] = await tx
      .insert(local)
      .values({
        codigo: datos.codigo,
        nombre: `Local ${datos.codigo}`,
        tipo: "tienda",
        direccion: "Dirección de prueba",
        ubigeo: "150101",
        codigoEstablecimientoSunat: establecimiento,
        createdBy: creador.id,
      })
      .returning({ id: local.id });
    if (!l) throw new Error("No se pudo crear el local de prueba.");
    await tx.insert(almacen).values({ localId: l.id, nombre: "Principal", createdBy: creador.id });
  });
}

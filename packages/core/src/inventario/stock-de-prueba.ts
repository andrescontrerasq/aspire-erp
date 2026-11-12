// Solo pruebas e2e y desarrollo: carga stock a un SKU como inventario inicial, creado por un
// usuario y aprobado por otro (el mismo camino que en la tienda). Se niega a correr en producción.
import { obtenerDb } from "@aspire/db";
import { almacen, local, sku, usuario } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { obtenerActor } from "../acceso/servicio";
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
    .where(eq(local.codigo, datos.codigoLocal));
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
        },
      ],
      ip: null,
    }),
  );
  await aprobarAjuste(aprobador, id, null);
}

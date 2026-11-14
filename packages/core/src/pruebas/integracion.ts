// Ayudas para las pruebas de integración contra el PostgreSQL local (`pnpm test:integracion`).
// Requieren `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`. No corren en la CI
// (allí no hay base todavía) ni en `pnpm test`.
import { obtenerDb } from "@aspire/db";
import { almacen, categoria, local, producto, sku, usuario } from "@aspire/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { obtenerActor, type ActorConDatos } from "../acceso/servicio";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

export async function actorDemo(nombreUsuario: string): Promise<ActorConDatos> {
  const [fila] = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, nombreUsuario));
  const actor = fila && (await obtenerActor(fila.id));
  if (!actor) throw new Error(`Falta el usuario ${nombreUsuario}: corre pnpm db:seed:usuarios.`);
  return actor;
}

export async function almacenDeLocal(codigoLocal: string): Promise<string> {
  const [fila] = await obtenerDb()
    .select({ id: almacen.id })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(eq(local.codigo, codigoLocal));
  if (!fila) throw new Error(`Falta el local ${codigoLocal}: corre pnpm db:seed:demo.`);
  return fila.id;
}

export async function almacenTransito(): Promise<string> {
  const [fila] = await obtenerDb()
    .select({ id: almacen.id })
    .from(almacen)
    .where(and(eq(almacen.tipo, "transito"), isNull(almacen.localId)));
  if (!fila) throw new Error("Falta el almacén de tránsito: corre pnpm db:seed.");
  return fila.id;
}

/** Un producto con un solo SKU, nuevo en cada llamada (los datos de prueba se acumulan). */
export async function crearSkuDePrueba(actorId: string): Promise<string> {
  const db = obtenerDb();
  const [cat] = await db.select({ id: categoria.id }).from(categoria).limit(1);
  if (!cat) throw new Error("No hay categorías: corre pnpm db:seed:demo.");
  const codigo = `IT${randomBytes(5).toString("hex").toUpperCase()}`;
  const [prod] = await db
    .insert(producto)
    .values({
      codigo,
      nombre: `Prueba integración ${codigo}`,
      categoriaId: cat.id,
      createdBy: actorId,
    })
    .returning({ id: producto.id });
  if (!prod) throw new Error("No se pudo crear el producto de prueba.");
  const [fila] = await db
    .insert(sku)
    .values({ productoId: prod.id, codigoSku: codigo, createdBy: actorId })
    .returning({ id: sku.id });
  if (!fila) throw new Error("No se pudo crear el SKU de prueba.");
  return fila.id;
}

const PESOS_RUC = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** RUC ficticio al azar con dígito verificador válido (los datos de prueba se acumulan). */
export function rucAlAzar(): string {
  const base = `20${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const suma = PESOS_RUC.reduce((acc, peso, i) => acc + Number(base[i]) * peso, 0);
  const resto = 11 - (suma % 11);
  return `${base}${resto === 10 ? 0 : resto === 11 ? 1 : resto}`;
}

/** El código del error de negocio con que falló la promesa (o `undefined` si no falló). */
export async function codigoDe(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    return (error as { codigo?: string }).codigo ?? String(error);
  }
}

export function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

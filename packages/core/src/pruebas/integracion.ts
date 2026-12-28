// Ayudas para las pruebas de integración contra el PostgreSQL local (`pnpm test:integracion`).
// Requieren `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`. No corren en la CI
// (allí no hay base todavía) ni en `pnpm test`.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  categoria,
  cliente,
  local,
  outbox,
  producto,
  sku,
  usuario,
} from "@aspire/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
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
    // El principal: desde la 0054 una tienda puede tener también su almacén «Personalización».
    .where(and(eq(local.codigo, codigoLocal), eq(almacen.tipo, "normal")));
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

/**
 * Un DNI ficticio que ninguna ficha usa todavía. Los datos de prueba se acumulan y la base la
 * comparten todos los archivos: uno al azar sin comprobar termina chocando (`CLIENTE_YA_EXISTE`).
 */
export async function dniLibre(): Promise<string> {
  for (;;) {
    const dni = String(randomInt(10_000_000, 100_000_000));
    const [usado] = await obtenerDb()
      .select({ id: cliente.id })
      .from(cliente)
      .where(eq(cliente.numeroDocumento, dni))
      .limit(1);
    if (!usado) return dni;
  }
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

/**
 * Desde cuándo rige un precio de prueba: hace un minuto. Con el `now()` de la base, un reloj de
 * Docker unos milisegundos adelantado deja el precio «sin regir» para lo que se vende enseguida.
 */
export function vigenteHaceUnMinuto(): Date {
  return new Date(Date.now() - 60_000);
}

export function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

/**
 * Cierra los eventos que dejó una prueba en el `outbox` (es de toda la base): lo pendiente queda
 * `enviado` para que ningún publicador real lo mande a la tienda, y cada fallido que siga siendo el
 * último de su entidad recibe una copia ya `enviada`, para que no quede el aviso de eventos fallidos
 * en el encabezado de la base local. Un fallido no se puede modificar ni borrar (migración 0025).
 */
export async function cerrarEventosDePrueba(entidades: readonly string[]): Promise<void> {
  if (entidades.length === 0) return;
  const db = obtenerDb();
  await db
    .update(outbox)
    .set({ estado: "enviado", enviadoEn: new Date() })
    .where(and(inArray(outbox.entidadId, [...entidades]), eq(outbox.estado, "pendiente")));
  const fallidos = await db
    .select({ tipo: outbox.tipo, entidadId: outbox.entidadId, datos: outbox.datos })
    .from(outbox)
    .where(
      and(
        inArray(outbox.entidadId, [...entidades]),
        eq(outbox.estado, "fallido"),
        sql`not exists (
          select 1 from "erp"."outbox" "mas_nuevo"
          where "mas_nuevo"."tipo" = ${outbox.tipo}
            and "mas_nuevo"."entidad_id" = ${outbox.entidadId}
            and "mas_nuevo"."version" > ${outbox.version}
        )`,
      ),
    );
  if (fallidos.length > 0) {
    await db
      .insert(outbox)
      .values(fallidos.map((f) => ({ ...f, estado: "enviado" as const, enviadoEn: new Date() })));
  }
}

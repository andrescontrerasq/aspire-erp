import { getTableColumns, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";

/**
 * Un `INSERT` que nombra solo las columnas que trae la fila.
 *
 * Drizzle escribe todas las columnas de la tabla (las que no vienen, con `default`), y PostgreSQL
 * pide permiso de INSERT sobre cada columna nombrada. El rol `aspire_api` tiene permisos por
 * columna (ADR 0017): no puede elegir el `id`, el `numero`, el `estado` ni la `venta_id` de un
 * pedido, así que inserta con esto. Las filas deben traer las mismas claves (la primera manda).
 * Los valores pasan por el codificador de cada columna, igual que en `.values()`.
 */
export async function insertarPorColumna<T extends PgTable>(
  tx: { execute: (consulta: SQL) => PromiseLike<unknown> },
  tabla: T,
  filas: readonly Partial<T["$inferInsert"]>[],
  devolver: readonly (keyof T["_"]["columns"] & string)[] = [],
  opciones: { ignorarDuplicado?: boolean } = {},
): Promise<Record<string, unknown>[]> {
  const primera = filas[0];
  if (!primera) return [];
  const columnas = getTableColumns(tabla) as Record<string, PgColumn>;
  const claves = Object.keys(primera).filter(
    (k) => (primera as Record<string, unknown>)[k] !== undefined,
  );
  for (const k of claves) {
    if (!columnas[k]) throw new Error(`La tabla no tiene la columna ${k}.`);
  }
  const config = getTableConfig(tabla);
  const nombreTabla = config.schema
    ? sql`${sql.identifier(config.schema)}.${sql.identifier(config.name)}`
    : sql.identifier(config.name);
  const nombres = sql.join(
    claves.map((k) => sql.identifier(columnas[k]!.name)),
    sql`, `,
  );
  const valores = sql.join(
    filas.map(
      (f) =>
        sql`(${sql.join(
          claves.map((k) => {
            const v = (f as Record<string, unknown>)[k];
            return v === null ? sql`null` : sql.param(v, columnas[k]);
          }),
          sql`, `,
        )})`,
    ),
    sql`, `,
  );
  const retorno =
    devolver.length > 0
      ? sql` returning ${sql.join(
          devolver.map((k) => sql`${sql.identifier(columnas[k]!.name)} as ${sql.identifier(k)}`),
          sql`, `,
        )}`
      : sql``;
  // Sin columnas de conflicto: PostgreSQL pediría permiso de SELECT sobre ellas, y el rol de la API
  // no lo tiene. Una fila repetida no se inserta ni se devuelve.
  const conflicto = opciones.ignorarDuplicado ? sql` on conflict do nothing` : sql``;
  const resultado = await tx.execute(
    sql`insert into ${nombreTabla} (${nombres}) values ${valores}${conflicto}${retorno}`,
  );
  return Array.from(resultado as Iterable<Record<string, unknown>>);
}

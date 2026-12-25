// Pruebas de integración de los permisos del rol de la app (ADR 0017). La conexión que usa
// `obtenerDb()` es la de `aspire_app`: aquí se comprueba lo que NO puede hacer, porque eso es lo que
// impide que un error o un script apague los triggers de inmutabilidad.
// Se corren con `pnpm test:integracion` (requieren `pnpm db:roles` y `pnpm db:migrate`).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

// Las demás pruebas de integración cargan el .env vía `pruebas/integracion`; esta no lo importa.
try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const SIN_PERMISO = "42501"; // insufficient_privilege

afterAll(async () => {
  await cerrarDb();
});

/** Código SQLSTATE con el que PostgreSQL rechazó la sentencia (undefined si se ejecutó). */
async function codigoDeRechazo(texto: string): Promise<string | undefined> {
  try {
    await obtenerDb().execute(sql.raw(texto));
    return undefined;
  } catch (error) {
    const causa = (error as { cause?: { code?: string } }).cause ?? (error as { code?: string });
    return causa.code;
  }
}

interface Privilegios {
  tabla: string;
  seleccionar: boolean;
  insertar: boolean;
  actualizar: boolean;
  borrar: boolean;
  truncar: boolean;
  referenciar: boolean;
  disparar: boolean;
}

/** Privilegios a nivel de tabla del usuario actual sobre todas las tablas de erp y auditoria. */
async function privilegiosPorTabla(): Promise<Privilegios[]> {
  const filas = await obtenerDb().execute<{
    tabla: string;
    seleccionar: boolean;
    insertar: boolean;
    actualizar: boolean;
    borrar: boolean;
    truncar: boolean;
    referenciar: boolean;
    disparar: boolean;
  }>(sql`
    select n.nspname || '.' || c.relname as tabla,
      has_table_privilege(current_user, c.oid, 'SELECT') as seleccionar,
      has_table_privilege(current_user, c.oid, 'INSERT') as insertar,
      has_table_privilege(current_user, c.oid, 'UPDATE') as actualizar,
      has_table_privilege(current_user, c.oid, 'DELETE') as borrar,
      has_table_privilege(current_user, c.oid, 'TRUNCATE') as truncar,
      has_table_privilege(current_user, c.oid, 'REFERENCES') as referenciar,
      has_table_privilege(current_user, c.oid, 'TRIGGER') as disparar
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('erp', 'auditoria') and c.relkind = 'r'
    order by 1`);
  return [...filas];
}

async function tienePermisoDeColumna(tabla: string, columna: string): Promise<boolean> {
  const filas = await obtenerDb().execute<{ ok: boolean }>(
    sql`select has_column_privilege(current_user, ${tabla}, ${columna}, 'UPDATE') as ok`,
  );
  return filas[0]?.ok === true;
}

/** Lo único que core borra de verdad (migraciones 0015, 0024, 0025, 0026, 0038, 0042 y 0043; `outbox` solo lo viejo, lo acota su trigger). */
const CON_DELETE = [
  // Claves de idempotencia de la API vencidas (más de 30 días; pedido-web.md, PW-36).
  "erp.clave_idempotencia",
  "erp.codigo_barras",
  // Rehacer las líneas de un expediente en borrador y las series de su DUA antes de liquidar
  // (importaciones.md, secciones 4 y 11a; auditado en core).
  "erp.importacion_dua_serie",
  "erp.importacion_linea",
  // Eliminar una campaña en borrador (crm.md, S15); su trigger rechaza las lanzadas.
  "erp.crm_campana",
  "erp.orden_compra_linea",
  "erp.outbox",
  "erp.pedido_mensaje_linea",
  "erp.producto_deporte",
  "erp.sesion",
  // Quitar un stock mínimo (inventario.md, sección 16.6; auditado en core).
  "erp.stock_minimo",
  "erp.toma_lectura",
  // Quitar el 2FA de alguien borra su secreto cifrado (acceso.md, 13.2.7; auditado en core).
  "erp.two_factor",
  "erp.usuario_local",
  "erp.verificacion",
  // Quitar un destino de su zona de envío (envios.md, sección 6; auditado en core).
  "erp.zona_envio_destino",
];

describe("el rol de la app (aspire_app)", () => {
  it("no es superusuario ni puede crear roles, bases ni saltarse la seguridad", async () => {
    const [fila] = await obtenerDb().execute<{
      usuario: string;
      super: boolean;
      bases: boolean;
      roles: boolean;
      bypass: boolean;
    }>(sql`
      select current_user as usuario, rolsuper as super, rolcreatedb as bases,
             rolcreaterole as roles, rolbypassrls as bypass
      from pg_roles where rolname = current_user`);
    expect(fila).toEqual({
      usuario: "aspire_app",
      super: false,
      bases: false,
      roles: false,
      bypass: false,
    });
  });

  it("no puede apagar triggers ni crear, borrar o vaciar objetos del ERP", async () => {
    const rechazadas = {
      apagarTriggers: 'alter table "erp"."movimiento_kardex" disable trigger all',
      sinReglas: "set session_replication_role = replica",
      crearTabla: 'create table "erp"."intruso" (id int)',
      crearEsquema: "create schema intruso",
      borrarTabla: 'drop table "erp"."venta"',
      borrarTrigger: 'drop trigger "kardex_solo_insertar" on "erp"."movimiento_kardex"',
      vaciar: 'truncate "erp"."producto"',
    };
    for (const [nombre, texto] of Object.entries(rechazadas)) {
      expect(await codigoDeRechazo(texto), nombre).toBe(SIN_PERMISO);
    }
  });

  it("no puede leer ni borrar el historial de migraciones", async () => {
    expect(await codigoDeRechazo('select 1 from "drizzle"."__drizzle_migrations"')).toBe(
      SIN_PERMISO,
    );
  });

  it("la auditoría solo se inserta y se lee: UPDATE y DELETE se rechazan", async () => {
    expect(await codigoDeRechazo(`update "auditoria"."registro" set accion = 'crear'`)).toBe(
      SIN_PERMISO,
    );
    expect(await codigoDeRechazo('delete from "auditoria"."registro"')).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo('truncate "auditoria"."registro"')).toBe(SIN_PERMISO);
  });

  it("ninguna tabla otorga TRUNCATE, REFERENCES ni TRIGGER, y solo auditoria.registro es de lectura e inserción", async () => {
    const tablas = await privilegiosPorTabla();
    expect(tablas.length).toBeGreaterThan(50);
    for (const t of tablas) {
      expect(t.seleccionar, `${t.tabla} SELECT`).toBe(true);
      expect(t.truncar, `${t.tabla} TRUNCATE`).toBe(false);
      expect(t.referenciar, `${t.tabla} REFERENCES`).toBe(false);
      expect(t.disparar, `${t.tabla} TRIGGER`).toBe(false);
    }
    const registro = tablas.find((t) => t.tabla === "auditoria.registro");
    expect(registro).toMatchObject({ insertar: true, actualizar: false, borrar: false });
  });

  it("solo puede borrar en las tablas que core borra de verdad", async () => {
    const conDelete = (await privilegiosPorTabla()).filter((t) => t.borrar).map((t) => t.tabla);
    expect(conDelete.sort()).toEqual([...CON_DELETE].sort());
  });

  it("toda tabla con un trigger que rechaza UPDATE o DELETE tampoco da ese permiso", async () => {
    // Un trigger de fila BEFORE UPDATE/DELETE marca una tabla inmutable o casi inmutable (ADR 0005).
    // Si una tabla así tiene UPDATE a nivel de tabla, la base ya no es la segunda barrera.
    const filas = await obtenerDb().execute<{
      tabla: string;
      en_update: boolean;
      en_delete: boolean;
    }>(sql`
      select n.nspname || '.' || c.relname as tabla,
        bool_or((t.tgtype & 16) <> 0) as en_update,
        bool_or((t.tgtype & 8) <> 0) as en_delete
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where not t.tgisinternal and (t.tgtype & 1) <> 0 and (t.tgtype & 2) <> 0
        and n.nspname in ('erp', 'auditoria')
      group by 1`);
    const privilegios = new Map((await privilegiosPorTabla()).map((t) => [t.tabla, t]));
    expect(filas.length).toBeGreaterThan(5);
    for (const fila of filas) {
      const p = privilegios.get(fila.tabla);
      if (fila.en_update) expect(p?.actualizar, `${fila.tabla} UPDATE`).toBe(false);
      // Las líneas de un pedido nuevo sí se borran: su trigger lo permite solo en estado `nuevo`.
      if (fila.en_delete && !CON_DELETE.includes(fila.tabla))
        expect(p?.borrar, `${fila.tabla} DELETE`).toBe(false);
    }
  });

  it("en precio, venta, venta_pago, comprobante y guia_remision solo se actualizan las columnas que permite el trigger", async () => {
    const permitidas: Record<string, string[]> = {
      "erp.precio": ["vigente_hasta"],
      "erp.venta": ["estado", "anulada_por", "anulada_en", "motivo_anulacion", "updated_at"],
      "erp.venta_pago": ["reemplazado_en"],
      "erp.comprobante": [
        "estado_sunat",
        "codigo_respuesta",
        "descripcion_respuesta",
        "hash",
        "enlace_xml",
        "enlace_cdr",
        "enlace_pdf",
        "qr_cadena",
        "ticket_baja",
        "por_dar_de_baja",
        "updated_at",
      ],
      "erp.guia_remision": [
        "estado_sunat",
        "codigo_respuesta",
        "descripcion_respuesta",
        "qr_cadena",
        "enlace_pdf",
        "enlace_xml",
        "enlace_cdr",
        "aceptada_en",
        "sustituida_en",
        "proximo_intento_en",
        "tomada_hasta",
        "emisiones_iniciadas",
        "baja_fecha",
        "baja_motivo",
        "baja_por",
        "baja_en",
        "evento_numero",
        "evento_nota",
        "evento_por",
        "evento_en",
        "viajo_con_sobrante",
        "updated_at",
      ],
      "erp.guia_remision_linea": [],
    };
    for (const [tabla, columnas] of Object.entries(permitidas)) {
      const todas = await obtenerDb().execute<{ columna: string }>(sql`
        select a.attname as columna from pg_attribute a
        where a.attrelid = ${tabla}::regclass and a.attnum > 0 and not a.attisdropped`);
      expect(todas.length).toBeGreaterThan(columnas.length);
      for (const { columna } of todas) {
        const esperado = columnas.includes(columna);
        expect(await tienePermisoDeColumna(tabla, columna), `${tabla}.${columna}`).toBe(esperado);
      }
    }
  });
});

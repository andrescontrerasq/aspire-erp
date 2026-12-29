// Permisos del rol de la API (`aspire_api`; ADR 0017 y docs/modulos/tienda.md, sección 11). La API
// es lo único del ERP que recibe tráfico de fuera, así que su conexión a la base es de solo
// lectura y no ve costos, márgenes, proveedores ni datos de clientes: aunque alguien la comprometa,
// la base no se los da. Es la segunda barrera de la regla «costos y márgenes nunca salen».
// Requiere `pnpm db:roles`, `pnpm db:migrate` y `API_DATABASE_URL` en el .env.
// Se corren con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leerApartadoPorGuias } from "../facturacion/guia-transferencia";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const SIN_PERMISO = "42501"; // insufficient_privilege

beforeAll(() => {
  // Todo este archivo corre con el rol de la API.
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
});

async function codigoDeRechazo(texto: string): Promise<string | undefined> {
  try {
    await obtenerDb().execute(sql.raw(texto));
    return undefined;
  } catch (error) {
    const causa = (error as { cause?: { code?: string } }).cause ?? (error as { code?: string });
    return causa.code;
  }
}

/** Tablas que la API lee completas (todas sus columnas). */
const TABLAS_COMPLETAS = [
  "erp.outbox",
  "erp.token_servicio",
  // POST /v1/pedidos (pedido-web.md, sección 6): la clave y la respuesta guardada de cada reintento.
  "erp.clave_idempotencia",
  // Validar el cupón del pedido web (cupones.md): sus reglas, sin datos de clientes.
  "erp.cupon",
];

/**
 * Las únicas columnas «sensibles» que la API lee, y por qué (pedido-web.md, sección 6):
 * - el costo promedio, para que un cupón no deje una línea bajo costo sin aprobación de `admin`
 *   (tienda.md 9.3); nunca sale en una respuesta (PW-30, prueba de `sin-costos`);
 * - el documento de los usos de un cupón, para contar los usos por DNI o RUC (usos por documento);
 * - la dirección de un local: es la de la tienda donde se recoge, no la de una persona
 *   (recojo-tienda.md).
 * Las demás coinciden solo por el nombre: la clave de idempotencia (la manda la tienda, no es un
 * secreto) y las reglas del cupón (si se aprobó bajo costo y cuántos usos por documento).
 */
const SENSIBLES_PERMITIDAS = [
  "erp.clave_idempotencia.clave",
  "erp.cupon.aprobado_bajo_costo_en",
  "erp.cupon.aprobado_bajo_costo_por",
  "erp.cupon.usos_por_documento",
  "erp.cupon_uso.numero_documento",
  "erp.cupon_uso.tipo_documento",
  "erp.existencia.costo_promedio",
  "erp.local.direccion",
];

/** Tablas de las que la API lee solo algunas columnas: lo que necesitan sus dos rutas. */
const COLUMNAS_PERMITIDAS: Record<string, string[]> = {
  "erp.sku": ["id", "producto_id", "activo"],
  "erp.producto": [
    "id",
    "publicado_web",
    "activo",
    // Alcance del cupón y líneas en liquidación (cupones.md).
    "categoria_id",
    "marca_id",
    "en_liquidacion",
    // Para calcular un cupón: una bolsa plástica nunca participa (bolsas.md, regla 5).
    "paga_icbper",
  ],
  "erp.categoria": ["id", "padre_id"],
  // GET /v1/fotos/{id} (catalogo.md 13.7): sin quién la subió.
  "erp.producto_foto": [
    "id",
    "producto_id",
    "archivo",
    "hash",
    "reemplazada_en",
    "archivo_borrado_en",
  ],
  "erp.precio": ["sku_id", "lista_precio_id", "cantidad_minima", "precio", "vigente_hasta"],
  "erp.lista_precio": ["id", "tipo", "activo"],
  "erp.existencia": ["almacen_id", "sku_id", "cantidad", "costo_promedio"],
  "erp.almacen": ["id", "local_id", "tipo"],
  // GET /v1/locales (recojo-tienda.md, 2.5): lo que la clienta ve de cada tienda; nunca el
  // establecimiento SUNAT.
  "erp.local": [
    "id",
    "tipo",
    "codigo",
    "nombre",
    "direccion",
    "ubigeo",
    "activo",
    "horario_atencion",
  ],
  // Lo apartado por una guía de remisión (facturacion.md, 13.5): nunca el conductor, la placa ni
  // las direcciones.
  "erp.guia_remision": ["id", "transferencia_id", "estado_sunat"],
  "erp.guia_remision_linea": ["guia_remision_id", "sku_id", "cantidad"],
  "erp.transferencia": ["id", "almacen_origen_id", "estado"],
  "erp.reserva_stock": [
    "id",
    "origen",
    "origen_id",
    "almacen_id",
    "sku_id",
    "cantidad",
    "estado",
    "vence_en",
  ],
  // POST /v1/pedidos y /cancelar (pedido-web.md): nunca nombre, documento, correo, teléfono ni
  // dirección, aunque los inserta.
  // + `venta_id` desde la 0040 (pago-web.md, sección 7): enlazar el número del comprobante.
  "erp.pedido_web": ["id", "numero", "pedido_tienda_id", "estado", "vence_en", "venta_id"],
  // El aviso de pago guardado (pago-web.md, sección 7): sin monto, tarjeta ni transacción.
  "erp.pago_pasarela": ["id", "estado", "resultado"],
  // GET /v1/pedidos/{id}: solo el número del comprobante (sin cliente ni montos).
  "erp.comprobante": ["venta_id", "serie", "correlativo"],
  "erp.cupon_uso": [
    "id",
    "cupon_id",
    "estado",
    "vence_en",
    "tipo_documento",
    "numero_documento",
    "pedido_mensaje_id",
    "pedido_web_id",
  ],
  "erp.empresa": ["unidades_guardadas_web"],
  // POST /v1/reconciliacion (tienda.md 8.1): lo justo para reconocer un reintento; nunca quién lo vio.
  "erp.reconciliacion_web": [
    "id",
    "fecha",
    "corrio_en",
    "dif_producto",
    "dif_precio",
    "dif_disponibilidad",
    "dif_tarifa_envio",
  ],
  // POST /v1/envio/cotizacion (envios.md, sección 7): el tarifario, sin quién lo creó.
  "erp.zona_envio": ["id", "nombre", "tipo", "activa"],
  "erp.zona_envio_destino": ["codigo", "zona_id"],
  "erp.tarifa_envio": [
    "id",
    "zona_id",
    "tarifa",
    "envio_gratis_desde",
    "dias_min",
    "dias_max",
    "vigente_desde",
    "vigente_hasta",
  ],
};

type ColumnaConPermiso = {
  tabla: string;
  columna: string;
  leer: boolean;
  escribir: boolean;
};

async function columnasConPermisos(): Promise<ColumnaConPermiso[]> {
  const filas = await obtenerDb().execute<ColumnaConPermiso>(sql`
    select n.nspname || '.' || c.relname as tabla, a.attname as columna,
      has_column_privilege(current_user, c.oid, a.attnum, 'SELECT') as leer,
      has_column_privilege(current_user, c.oid, a.attnum, 'UPDATE') as escribir
    from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('erp', 'auditoria') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    order by 1, 2`);
  return [...filas];
}

describe("quién es y qué puede ser", () => {
  it("la conexión es de aspire_api y el rol no es superusuario ni puede crear nada", async () => {
    const [fila] = await obtenerDb().execute<{
      usuario: string;
      super: boolean;
      roles: boolean;
      bases: boolean;
      bypass: boolean;
      replicacion: boolean;
    }>(sql`
      select current_user as usuario, r.rolsuper as super, r.rolcreaterole as roles,
        r.rolcreatedb as bases, r.rolbypassrls as bypass, r.rolreplication as replicacion
      from pg_roles r where r.rolname = current_user`);
    expect(fila).toEqual({
      usuario: "aspire_api",
      super: false,
      roles: false,
      bases: false,
      bypass: false,
      replicacion: false,
    });
  });

  it("tiene pocas conexiones y un tope de tiempo por consulta (un ataque a la API no ahoga la base)", async () => {
    const [fila] = await obtenerDb().execute<{ limite: number; tope: string }>(sql`
      select r.rolconnlimit as limite, current_setting('statement_timeout') as tope
      from pg_roles r where r.rolname = current_user`);
    expect(fila?.limite).toBe(10);
    expect(fila?.tope).toBe("5s");
  });

  it("puede restar lo apartado por las guías de remisión, y no leer al conductor", async () => {
    await expect(
      leerApartadoPorGuias(obtenerDb(), ["00000000-0000-7000-8000-000000000000"]),
    ).resolves.toEqual(new Map());
    expect(
      await codigoDeRechazo("select conductor_numero_documento from erp.guia_remision limit 1"),
    ).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("select 1 from erp.conductor_traslado limit 1")).toBe(SIN_PERMISO);
  });

  it("no puede cambiarse a otro rol", async () => {
    expect(await codigoDeRechazo("set role aspire_app")).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("set role aspire_migrator")).toBe(SIN_PERMISO);
  });
});

describe("solo lee lo que necesita: ni costos, ni clientes, ni usuarios", () => {
  it("las columnas que puede leer son exactamente las permitidas, y ninguna más", async () => {
    const columnas = await columnasConPermisos();
    const porTabla = new Map<string, ColumnaConPermiso[]>();
    for (const c of columnas) porTabla.set(c.tabla, [...(porTabla.get(c.tabla) ?? []), c]);

    for (const tabla of TABLAS_COMPLETAS) {
      expect(porTabla.has(tabla), `Falta la tabla ${tabla}`).toBe(true);
      for (const c of porTabla.get(tabla) ?? []) {
        expect(c.leer, `${tabla}.${c.columna} debería poder leerse`).toBe(true);
      }
    }
    for (const [tabla, permitidas] of Object.entries(COLUMNAS_PERMITIDAS)) {
      expect(porTabla.has(tabla), `Falta la tabla ${tabla}`).toBe(true);
      for (const c of porTabla.get(tabla) ?? []) {
        expect(c.leer, `${tabla}.${c.columna}`).toBe(permitidas.includes(c.columna));
      }
    }
    // Cualquier otra tabla: ninguna columna legible.
    const conocidas = new Set([...TABLAS_COMPLETAS, ...Object.keys(COLUMNAS_PERMITIDAS)]);
    const demas = columnas.filter((c) => !conocidas.has(c.tabla) && c.leer);
    expect(demas.map((c) => `${c.tabla}.${c.columna}`)).toEqual([]);
  });

  it("42. no puede leer a los clientes ni su historial de contacto (datos personales, Ley 29733)", async () => {
    for (const consulta of [
      "select 1 from erp.cliente limit 1",
      "select telefono from erp.cliente limit 1",
      "select email from erp.cliente limit 1",
      "select 1 from erp.cliente_contacto_historial limit 1",
      "select valor_nuevo from erp.cliente_contacto_historial limit 1",
    ]) {
      expect(await codigoDeRechazo(consulta), consulta).toBe(SIN_PERMISO);
    }
    for (const escritura of [
      "update erp.cliente set activo = false where false",
      "insert into erp.cliente_contacto_historial (cliente_id, campo, origen) select id, 'email', 'erp' from erp.cliente where false",
    ]) {
      expect(await codigoDeRechazo(escritura), escritura).toBe(SIN_PERMISO);
    }
  });

  it("ninguna columna de costo, margen, proveedor, clave, teléfono, correo, documento o dirección se puede leer", async () => {
    const sensibles =
      /costo|margen|valor_unitario|proveedor|clave|password|pin_|telefono|correo|email|documento|direccion/;
    const legibles = (await columnasConPermisos()).filter(
      (c) => c.leer && sensibles.test(c.columna),
    );
    expect(legibles.map((c) => `${c.tabla}.${c.columna}`)).toEqual(SENSIBLES_PERMITIDAS);
  });

  it("de la existencia lee la cantidad y el costo promedio, nada más", async () => {
    expect(await codigoDeRechazo("select cantidad from erp.existencia limit 1")).toBeUndefined();
    expect(
      await codigoDeRechazo("select costo_promedio from erp.existencia limit 1"),
    ).toBeUndefined();
    // `select *` pide todas las columnas: no pasa.
    expect(await codigoDeRechazo("select * from erp.existencia limit 1")).toBe(SIN_PERMISO);
  });

  it("PW-29: del pedido web no lee nombre, documento, correo, teléfono ni dirección", async () => {
    for (const columna of [
      "nombre",
      "numero_documento",
      "correo",
      "telefono",
      "direccion",
      "referencia",
      "razon_social",
      "total",
    ]) {
      expect(await codigoDeRechazo(`select ${columna} from erp.pedido_web limit 1`), columna).toBe(
        SIN_PERMISO,
      );
    }
    expect(await codigoDeRechazo("select * from erp.pedido_web_linea limit 1")).toBe(SIN_PERMISO);
  });

  it.each([
    "erp.movimiento_kardex",
    "erp.venta",
    "erp.venta_linea",
    "erp.venta_pago",
    "erp.cliente",
    // La cola de correo lleva el correo de la clienta (correo.md, sección 5).
    "erp.correo",
    "erp.usuario",
    "erp.proveedor",
    "erp.orden_compra",
    "auditoria.registro",
    // Puntos (0047): solo por las funciones de la 0049 (PP-12).
    "erp.puntos_cuenta",
    "erp.puntos_canje",
    "erp.puntos_movimiento",
    "erp.puntos_parametro",
  ])("no puede leer %s", async (tabla) => {
    expect(await codigoDeRechazo(`select 1 from ${tabla} limit 1`)).toBe(SIN_PERMISO);
  });

  it("sí puede leer lo que necesita: el outbox, los tokens y los precios", async () => {
    expect(await codigoDeRechazo("select count(*) from erp.outbox")).toBeUndefined();
    expect(
      await codigoDeRechazo("select hash, activo from erp.token_servicio limit 1"),
    ).toBeUndefined();
    expect(
      await codigoDeRechazo(
        "select sku_id, precio from erp.precio where vigente_hasta is null limit 1",
      ),
    ).toBeUndefined();
    expect(
      await codigoDeRechazo("select unidades_guardadas_web from erp.empresa limit 1"),
    ).toBeUndefined();
  });
});

/**
 * Lo único que la API lee del pedido fuera de sus columnas, por funciones `SECURITY DEFINER` de la
 * migración 0041 (pago-web.md, sección 11, 2026-12-12): el total y el correo de UN pedido que
 * espera el pago (P17) y el courier y la guía de UN pedido despachado. No abren la tabla. Desde la
 * 0062, también cómo va cada cobro de UN pedido (pago-web.md, sección 12), sin monto ni motivo.
 */
const FUNCIONES_API = {
  "erp.pedido_web_para_pago(text)":
    "TABLE(estado text, vence_en timestamp with time zone, total numeric, correo text)",
  "erp.pedido_web_despacho(text)": "TABLE(courier text, guia text)",
  "erp.pedido_web_pago(text)":
    "TABLE(estado text, resultado text, resolucion text, resuelto_en timestamp with time zone)",
  // «Mis compras» (mis-compras.md, regla 1 y MC-17; migración 0044): la API no lee cliente, venta
  // ni correo; pide el código, lo confirma, lee las compras de la ficha vinculada y desvincula.
  "erp.cliente_web_pedir_codigo(uuid,text,text,text,text,integer,integer,integer)":
    "TABLE(resultado text, correo_enmascarado text)",
  "erp.cliente_web_confirmar_codigo(uuid,text,integer)": "text",
  "erp.cliente_web_tiene_vinculo(uuid)": "boolean",
  "erp.cliente_web_compras(uuid,timestamp with time zone,uuid,integer)":
    "TABLE(venta_id uuid, fecha timestamp with time zone, canal text, local text, tipo_comprobante text, serie text, correlativo integer, total text, estado text, pedido text, lineas jsonb, notas jsonb)",
  "erp.cliente_web_desvincular(uuid)": "boolean",
  // Puntos por la web (puntos.md, sección 10, PP-12; migración 0049): la API no lee ni escribe las
  // tablas de puntos; lee el saldo y el pedido, inscribe, pide, confirma y quita el canje, y suelta
  // la reserva del pedido que canceló.
  "erp.puntos_web_leer(uuid,text,boolean)": "jsonb",
  "erp.puntos_web_inscribir(uuid,text)": "text",
  "erp.puntos_web_pedir_canje(uuid,text,uuid,integer,numeric,text,text,integer,integer)":
    "TABLE(resultado text, correo_enmascarado text)",
  "erp.puntos_web_confirmar_canje(uuid,text,uuid,text,integer)":
    "TABLE(resultado text, puntos integer, monto numeric, total_a_pagar numeric)",
  "erp.puntos_web_quitar_canje(uuid,text)": "text",
  "erp.pedido_web_liberar_canjes(uuid)": "integer",
};

// Funciones SECURITY DEFINER que no son de la API (clientes.md, sección 13; migración 0050):
// `fusionar_cliente_mover` solo la ejecuta la app (mueve lo inmutable al unir dos fichas) y
// `documentos_unidos` la ejecutan la app y la API (límite del cupón por documento, F17).
const FUNCIONES_DEFINER_FUSION = {
  "erp.fusionar_cliente_mover(uuid,uuid,uuid,uuid)": "jsonb",
  "erp.documentos_unidos(text,text)": "TABLE(tipo_documento text, numero_documento text)",
  // 0053: anonimizar al titular (clientes.md, sección 14).
  "erp.anonimizar_cliente(uuid[],uuid,timestamp with time zone)": "jsonb",
};

describe("lectura estrecha por funciones (migraciones 0041, 0044 y 0049)", () => {
  it("las ejecuta; aspire_app y PUBLIC no", async () => {
    for (const funcion of Object.keys(FUNCIONES_API)) {
      const [fila] = await obtenerDb().execute<{ api: boolean; app: boolean; publico: boolean }>(
        sql`select has_function_privilege(current_user, ${funcion}::regprocedure, 'EXECUTE') as api,
          has_function_privilege('aspire_app', ${funcion}::regprocedure, 'EXECUTE') as app,
          exists (select 1 from pg_proc p, aclexplode(p.proacl) a
            where p.oid = ${funcion}::regprocedure and a.grantee = 0) as publico`,
      );
      expect(fila, funcion).toEqual({ api: true, app: false, publico: false });
    }
    expect(
      await codigoDeRechazo("select * from erp.pedido_web_para_pago('PW-999999')"),
    ).toBeUndefined();
    expect(
      await codigoDeRechazo("select * from erp.pedido_web_despacho('PW-999999')"),
    ).toBeUndefined();
  });

  it("las de la fusión (0050): mover solo la app; los documentos unidos, la app y la API", async () => {
    const permisos = async (funcion: string) =>
      (
        await obtenerDb().execute<{ api: boolean; app: boolean; publico: boolean }>(
          sql`select has_function_privilege(current_user, ${funcion}::regprocedure, 'EXECUTE') as api,
            has_function_privilege('aspire_app', ${funcion}::regprocedure, 'EXECUTE') as app,
            exists (select 1 from pg_proc p, aclexplode(p.proacl) a
              where p.oid = ${funcion}::regprocedure and a.grantee = 0) as publico`,
        )
      )[0];
    expect(await permisos("erp.fusionar_cliente_mover(uuid,uuid,uuid,uuid)")).toEqual({
      api: false,
      app: true,
      publico: false,
    });
    expect(await permisos("erp.documentos_unidos(text,text)")).toEqual({
      api: true,
      app: true,
      publico: false,
    });
    expect(await permisos("erp.anonimizar_cliente(uuid[],uuid,timestamp with time zone)")).toEqual({
      api: false,
      app: true,
      publico: false,
    });
  });

  it("corren como aspire_migrator, con search_path fijo, y devuelven solo lo acordado", async () => {
    const filas = await obtenerDb().execute<{
      funcion: string;
      dueno: string;
      definer: boolean;
      config: string[] | null;
      resultado: string;
    }>(sql`select p.oid::regprocedure::text as funcion, pg_get_userbyid(p.proowner) as dueno,
        p.prosecdef as definer, p.proconfig as config,
        pg_get_function_result(p.oid) as resultado
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'erp' and p.prosecdef and p.prorettype <> 'trigger'::regtype
      order by 1`);
    expect([...filas]).toEqual(
      Object.entries({ ...FUNCIONES_API, ...FUNCIONES_DEFINER_FUSION })
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([funcion, resultado]) => ({
          funcion,
          dueno: "aspire_migrator",
          definer: true,
          config: ["search_path=pg_catalog, pg_temp"],
          resultado,
        })),
    );
  });

  it("fuera de los triggers, solo ejecuta esas (y una de la 0018 que corre con sus permisos)", async () => {
    const filas = await obtenerDb().execute<{ funcion: string }>(sql`
      select p.oid::regprocedure::text as funcion
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'erp' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege(current_user, p.oid, 'EXECUTE')
      order by 1`);
    // `existencia_cuadra` (0018) es de PUBLIC pero corre con los permisos de quien la llama: la API
    // no lee el kardex, así que no le sirve para nada.
    expect([...filas].map((f) => f.funcion)).toEqual(
      [
        "erp.existencia_cuadra(uuid,uuid)",
        // 0050: la marca de la fusión que leen los triggers (solo dice sí o no) y los documentos
        // unidos para el límite del cupón por documento.
        "erp.en_fusion_cliente()",
        "erp.documentos_unidos(text,text)",
        // 0053: la marca de la anonimización que leen los triggers (solo dice sí o no).
        "erp.en_anonimizar_cliente()",
        ...Object.keys(FUNCIONES_API),
      ].sort(),
    );
    expect(
      await codigoDeRechazo(
        "select erp.existencia_cuadra('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000')",
      ),
    ).toBe(SIN_PERMISO);
  });

  it("sigue sin leer el correo ni el total del pedido por columna", async () => {
    for (const columna of ["correo", "total", "courier", "guia_courier"]) {
      expect(await codigoDeRechazo(`select ${columna} from erp.pedido_web limit 1`), columna).toBe(
        SIN_PERMISO,
      );
    }
  });
});

/** Lo único que la API escribe, por columna (pedido-web.md, sección 6; tienda.md 8.1). */
const INSERTA: Record<string, string[]> = {
  // El aviso con firma válida (pago-web.md, sección 7). Sin `tipo` (siempre `cobro`), ni
  // resultado, ni quién lo resolvió: la API no pide devoluciones ni procesa el pago.
  "erp.pago_pasarela": [
    "proveedor",
    "pedido_web_id",
    "transaccion_id",
    "estado",
    "monto",
    "moneda",
    "marca_tarjeta",
    "ultimos_digitos",
    "recibido_en",
    "created_at",
    "updated_at",
  ],
  "erp.reconciliacion_web": [
    "corrio_en",
    "dif_disponibilidad",
    "dif_precio",
    "dif_producto",
    "dif_tarifa_envio",
    "fecha",
    "token_id",
  ],
  // Sin id, número, estado, cliente ni venta: el pedido nace «esperando pago» y sin ficha (PW2).
  "erp.pedido_web": [
    "pedido_tienda_id",
    "token_id",
    "tipo_documento",
    "numero_documento",
    "nombre",
    "correo",
    "telefono",
    "cliente_web_id",
    "consentimiento_en",
    "tipo_comprobante",
    "razon_social",
    "entrega",
    "local_recojo_id",
    "direccion",
    "referencia",
    "ubigeo",
    "almacen_origen_id",
    "costo_envio",
    "descuento_envio",
    "motivo_envio",
    "cupon_id",
    "total",
    "vence_en",
    "created_at",
    "updated_at",
  ],
  "erp.pedido_web_linea": [
    "pedido_id",
    "sku_id",
    "cantidad",
    "precio_unitario",
    "descuento",
    "cupon_id",
    "afectacion_igv",
    "valor_unitario",
    "base_imponible",
    "igv",
    "total",
    "created_at",
  ],
  "erp.clave_idempotencia": [
    "token_id",
    "clave",
    "ruta",
    "hash_cuerpo",
    "estado_http",
    "respuesta",
    "creada_en",
    "vence_en",
  ],
  // Sin estado: la reserva nace activa.
  "erp.reserva_stock": [
    "origen",
    "origen_id",
    "sku_id",
    "almacen_id",
    "cantidad",
    "vence_en",
    "created_at",
    "updated_at",
  ],
  "erp.cupon_uso": [
    "cupon_id",
    "canal",
    "tipo_documento",
    "numero_documento",
    "cliente_id",
    "venta_id",
    "pedido_mensaje_id",
    "pedido_web_id",
    "estado",
    "vence_en",
    "consumido_en",
    "descuento_total",
    "created_by",
  ],
};

/** Lo único que la API actualiza: el último uso del token y cancelar o vencer su pedido. */
const ACTUALIZA = [
  "erp.token_servicio.ultimo_uso_en",
  "erp.pedido_web.estado",
  "erp.pedido_web.motivo_cancelacion",
  "erp.pedido_web.cancelado_en",
  "erp.pedido_web.niveles_pendientes",
  "erp.pedido_web.updated_at",
  "erp.reserva_stock.estado",
  "erp.reserva_stock.updated_at",
  "erp.cupon_uso.estado",
  "erp.cupon_uso.liberado_en",
  // Solo para el candado FOR UPDATE del cupón (PostgreSQL lo exige); la API no lo cambia.
  "erp.cupon.updated_at",
];

describe("solo escribe el pedido web, su reserva, el uso del cupón y lo de antes", () => {
  it("no tiene UPDATE, DELETE, TRUNCATE, REFERENCES ni TRIGGER en ninguna tabla; INSERT solo en las claves", async () => {
    const filas = await obtenerDb().execute<{ tabla: string; privilegio: string }>(sql`
      select n.nspname || '.' || c.relname as tabla, p.privilegio
      from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'))
          as p(privilegio)
      where n.nspname in ('erp', 'auditoria') and c.relkind = 'r'
        and has_table_privilege(current_user, c.oid, p.privilegio)`);
    // Todas las columnas de la clave de idempotencia las pone la API.
    expect([...filas]).toEqual([{ tabla: "erp.clave_idempotencia", privilegio: "INSERT" }]);
  });

  it("solo actualiza las columnas permitidas", async () => {
    const escribibles = (await columnasConPermisos()).filter((c) => c.escribir);
    expect(escribibles.map((c) => `${c.tabla}.${c.columna}`).sort()).toEqual([...ACTUALIZA].sort());
  });

  it("no puede cambiar ni borrar las líneas del pedido web ni la clave guardada", async () => {
    for (const texto of [
      "update erp.pedido_web_linea set cantidad = 1 where false",
      "delete from erp.pedido_web_linea where false",
      "update erp.clave_idempotencia set respuesta = '{}' where false",
      "delete from erp.clave_idempotencia where false",
      "delete from erp.pedido_web where false",
      "update erp.pedido_web set total = 0 where false",
      "update erp.pedido_web set venta_id = null where false",
    ]) {
      expect(await codigoDeRechazo(texto), texto).toBe(SIN_PERMISO);
    }
  });

  it("solo inserta las columnas permitidas (el informe de la reconciliación, sin «visto»)", async () => {
    const filas = await obtenerDb().execute<{ columna: string }>(sql`
      select n.nspname || '.' || c.relname || '.' || a.attname as columna
      from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('erp', 'auditoria') and c.relkind = 'r' and a.attnum > 0
        and not a.attisdropped and has_column_privilege(current_user, c.oid, a.attnum, 'INSERT')
      order by 1`);
    const esperadas = Object.entries(INSERTA).flatMap(([tabla, cols]) =>
      cols.map((c) => `${tabla}.${c}`),
    );
    expect([...filas].map((f) => f.columna).sort()).toEqual(esperadas.sort());
    expect(
      await codigoDeRechazo("update erp.reconciliacion_web set dif_precio = 0 where false"),
    ).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("delete from erp.reconciliacion_web where false")).toBe(
      SIN_PERMISO,
    );
    expect(
      await codigoDeRechazo(
        "insert into erp.reconciliacion_web (fecha, corrio_en, dif_producto, dif_precio, dif_disponibilidad, dif_tarifa_envio, token_id, visto_en) select current_date, now(), 0, 0, 0, 0, id, now() from erp.token_servicio where false",
      ),
    ).toBe(SIN_PERMISO);
  });

  it("no puede insertar, borrar ni tocar el contenido de un token", async () => {
    expect(await codigoDeRechazo("update erp.token_servicio set activo = true where false")).toBe(
      SIN_PERMISO,
    );
    expect(await codigoDeRechazo("update erp.token_servicio set hash = hash where false")).toBe(
      SIN_PERMISO,
    );
    expect(await codigoDeRechazo("delete from erp.token_servicio where false")).toBe(SIN_PERMISO);
    expect(
      await codigoDeRechazo("update erp.token_servicio set ultimo_uso_en = now() where false"),
    ).toBeUndefined();
  });

  it("pago_pasarela: no pide devoluciones ni cambia un aviso guardado (pago-web.md, sección 7)", async () => {
    const pedir = `insert into erp.pago_pasarela (proveedor, pedido_web_id, tipo, transaccion_id,
      estado, monto, moneda) select 'simulador', id, 'devolucion', 't', 'pendiente', 1, 'PEN'
      from erp.pedido_web where false`;
    expect(await codigoDeRechazo(pedir)).toBe(SIN_PERMISO);
    for (const texto of [
      "update erp.pago_pasarela set estado = 'aprobado' where false",
      "update erp.pago_pasarela set resultado = 'pagado' where false",
      "delete from erp.pago_pasarela where false",
      "select monto from erp.pago_pasarela limit 1",
      "select transaccion_id from erp.pago_pasarela limit 1",
      "insert into erp.correo (tipo, entidad, entidad_id, para) select 'pedido_confirmado', 'pedido_web', id, 'x@y.pe' from erp.pedido_web where false",
      "insert into erp.venta_pago (venta_id, medio_pago, monto, numero_operacion) select id, 'pasarela', 1, 't' from erp.venta where false",
      "select total from erp.comprobante limit 1",
      "select cliente_nombre from erp.comprobante limit 1",
    ]) {
      expect(await codigoDeRechazo(texto), texto).toBe(SIN_PERMISO);
    }
    // Un cobro sí, por columna y sin elegir el tipo.
    expect(
      await codigoDeRechazo(`insert into erp.pago_pasarela (proveedor, pedido_web_id,
        transaccion_id, estado, monto, moneda) select 'simulador', id, 't', 'aprobado', 1, 'PEN'
        from erp.pedido_web where false on conflict do nothing returning id`),
    ).toBeUndefined();
  });

  it("no puede escribir en el outbox ni en los precios", async () => {
    expect(await codigoDeRechazo("update erp.outbox set estado = 'enviado' where false")).toBe(
      SIN_PERMISO,
    );
    expect(await codigoDeRechazo("delete from erp.outbox where false")).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("update erp.precio set precio = 1 where false")).toBe(SIN_PERMISO);
  });

  it("solo usa la secuencia del número de pedido web (no puede sacar versiones de eventos)", async () => {
    const filas = await obtenerDb().execute<{ secuencia: string }>(sql`
      select n.nspname || '.' || c.relname as secuencia
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('erp', 'auditoria') and c.relkind = 'S'
        and (has_sequence_privilege(current_user, c.oid, 'USAGE')
          or has_sequence_privilege(current_user, c.oid, 'UPDATE'))`);
    expect([...filas]).toEqual([{ secuencia: "erp.pedido_web_numero_seq" }]);
    expect(await codigoDeRechazo("select nextval('erp.evento_version_seq')")).toBe(SIN_PERMISO);
  });
});

describe("no puede crear ni destruir nada", () => {
  it("no crea tablas, ni en erp ni en public", async () => {
    expect(await codigoDeRechazo("create table erp.api_intrusa (id int)")).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("create table public.api_intrusa (id int)")).toBe(SIN_PERMISO);
  });

  it("no borra, vacía ni apaga triggers", async () => {
    expect(await codigoDeRechazo("drop table erp.outbox")).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("truncate erp.outbox")).toBe(SIN_PERMISO);
    expect(await codigoDeRechazo("alter table erp.outbox disable trigger all")).toBe(SIN_PERMISO);
  });

  it("solo ve el esquema erp: no entra a auditoria, pgboss, analytics ni ml", async () => {
    const filas = await obtenerDb().execute<{ esquema: string; uso: boolean; crear: boolean }>(sql`
      select nspname as esquema,
        has_schema_privilege(current_user, nspname, 'USAGE') as uso,
        has_schema_privilege(current_user, nspname, 'CREATE') as crear
      from pg_namespace where nspname in ('erp', 'auditoria', 'pgboss', 'analytics', 'ml', 'public')`);
    const porNombre = new Map([...filas].map((f) => [f.esquema, f]));
    expect(porNombre.get("erp")).toMatchObject({ uso: true, crear: false });
    for (const esquema of ["auditoria", "pgboss", "analytics", "ml"]) {
      const f = porNombre.get(esquema);
      if (f) expect(f, esquema).toMatchObject({ uso: false, crear: false });
    }
    expect(porNombre.get("public")?.crear).toBe(false);
  });
});

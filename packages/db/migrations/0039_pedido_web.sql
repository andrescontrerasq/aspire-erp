CREATE SEQUENCE "erp"."pedido_web_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."clave_idempotencia" (
	"token_id" uuid NOT NULL,
	"clave" uuid NOT NULL,
	"ruta" text NOT NULL,
	"hash_cuerpo" char(64) NOT NULL,
	"estado_http" integer NOT NULL,
	"respuesta" jsonb NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"vence_en" timestamp with time zone NOT NULL,
	CONSTRAINT "clave_idempotencia_pk" PRIMARY KEY("token_id","clave"),
	CONSTRAINT "clave_idempotencia_hash_formato" CHECK ("erp"."clave_idempotencia"."hash_cuerpo" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "clave_idempotencia_estado_valido" CHECK ("erp"."clave_idempotencia"."estado_http" IN (201, 409, 422)),
	CONSTRAINT "clave_idempotencia_vence_despues" CHECK ("erp"."clave_idempotencia"."vence_en" > "erp"."clave_idempotencia"."creada_en")
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_web" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'PW-' || lpad(nextval('erp.pedido_web_numero_seq')::text, 6, '0') NOT NULL,
	"pedido_tienda_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"estado" text DEFAULT 'esperando_pago' NOT NULL,
	"tipo_documento" char(1) NOT NULL,
	"numero_documento" text NOT NULL,
	"nombre" text NOT NULL,
	"correo" text NOT NULL,
	"telefono" text NOT NULL,
	"cliente_web_id" uuid NOT NULL,
	"consentimiento_en" timestamp with time zone NOT NULL,
	"tipo_comprobante" char(2) NOT NULL,
	"razon_social" text,
	"entrega" text NOT NULL,
	"local_recojo_id" uuid,
	"direccion" text,
	"referencia" text,
	"ubigeo" char(6),
	"almacen_origen_id" uuid NOT NULL,
	"costo_envio" numeric(14, 2) NOT NULL,
	"descuento_envio" numeric(14, 2) NOT NULL,
	"motivo_envio" text NOT NULL,
	"cupon_id" uuid,
	"total" numeric(14, 2) NOT NULL,
	"vence_en" timestamp with time zone NOT NULL,
	"motivo_cancelacion" text,
	"cancelado_en" timestamp with time zone,
	"cliente_id" uuid,
	"venta_id" uuid,
	"niveles_pendientes" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_web_numero_unique" UNIQUE("numero"),
	CONSTRAINT "pedido_web_pedido_tienda_id_unique" UNIQUE("pedido_tienda_id"),
	CONSTRAINT "pedido_web_estado_valido" CHECK (estado IN ('esperando_pago', 'pagado', 'despachado', 'vencido', 'cancelado')),
	CONSTRAINT "pedido_web_documento_valido" CHECK (tipo_documento IN ('1', '4', '6')),
	CONSTRAINT "pedido_web_documento_formato" CHECK (("erp"."pedido_web"."tipo_documento" = '1' AND "erp"."pedido_web"."numero_documento" ~ '^[0-9]{8}$')
        OR ("erp"."pedido_web"."tipo_documento" = '6' AND "erp"."pedido_web"."numero_documento" ~ '^[0-9]{11}$')
        OR ("erp"."pedido_web"."tipo_documento" = '4' AND "erp"."pedido_web"."numero_documento" ~ '^[A-Za-z0-9]{9,12}$')),
	CONSTRAINT "pedido_web_tipo_comprobante_valido" CHECK (tipo_comprobante IN ('01', '03')),
	CONSTRAINT "pedido_web_entrega_valida" CHECK (entrega IN ('despacho', 'recojo')),
	CONSTRAINT "pedido_web_motivo_envio_valido" CHECK (motivo_envio IN ('tarifa', 'monto', 'cupon', 'recojo')),
	CONSTRAINT "pedido_web_contacto" CHECK (btrim("erp"."pedido_web"."nombre") <> '' AND btrim("erp"."pedido_web"."correo") <> '' AND btrim("erp"."pedido_web"."telefono") <> ''),
	CONSTRAINT "pedido_web_factura_con_ruc" CHECK (CASE "erp"."pedido_web"."tipo_comprobante"
        WHEN '01' THEN "erp"."pedido_web"."tipo_documento" = '6' AND btrim(coalesce(razon_social, '')) <> ''
        ELSE "erp"."pedido_web"."razon_social" IS NULL
      END),
	CONSTRAINT "pedido_web_entrega_segun_tipo" CHECK (CASE "erp"."pedido_web"."entrega"
        WHEN 'despacho' THEN btrim(coalesce(direccion, '')) <> '' AND "erp"."pedido_web"."ubigeo" ~ '^[0-9]{6}$'
          AND "erp"."pedido_web"."local_recojo_id" IS NULL AND "erp"."pedido_web"."motivo_envio" <> 'recojo'
        ELSE "erp"."pedido_web"."local_recojo_id" IS NOT NULL AND "erp"."pedido_web"."direccion" IS NULL AND "erp"."pedido_web"."referencia" IS NULL
          AND "erp"."pedido_web"."ubigeo" IS NULL AND "erp"."pedido_web"."costo_envio" = 0 AND "erp"."pedido_web"."motivo_envio" = 'recojo'
      END),
	CONSTRAINT "pedido_web_envio_coherente" CHECK ("erp"."pedido_web"."costo_envio" >= 0
        AND CASE "erp"."pedido_web"."motivo_envio"
          WHEN 'tarifa' THEN "erp"."pedido_web"."descuento_envio" = 0
          WHEN 'recojo' THEN "erp"."pedido_web"."costo_envio" = 0 AND "erp"."pedido_web"."descuento_envio" = 0
          ELSE "erp"."pedido_web"."descuento_envio" = "erp"."pedido_web"."costo_envio"
        END
        AND ("erp"."pedido_web"."motivo_envio" <> 'cupon' OR "erp"."pedido_web"."cupon_id" IS NOT NULL)),
	CONSTRAINT "pedido_web_total_no_negativo" CHECK ("erp"."pedido_web"."total" >= 0),
	CONSTRAINT "pedido_web_cancelacion_completa" CHECK (("erp"."pedido_web"."estado" = 'cancelado') = ("erp"."pedido_web"."motivo_cancelacion" IS NOT NULL)
        AND ("erp"."pedido_web"."estado" = 'cancelado') = ("erp"."pedido_web"."cancelado_en" IS NOT NULL)),
	CONSTRAINT "pedido_web_venta_si_pagado" CHECK (("erp"."pedido_web"."estado" IN ('pagado', 'despachado')) = ("erp"."pedido_web"."venta_id" IS NOT NULL) OR "erp"."pedido_web"."estado" = 'cancelado')
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_web_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_unitario" numeric(14, 2) NOT NULL,
	"descuento" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cupon_id" uuid,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_web_linea_un_sku" UNIQUE("pedido_id","sku_id"),
	CONSTRAINT "pedido_web_linea_cantidad" CHECK ("erp"."pedido_web_linea"."cantidad" BETWEEN 1 AND 10),
	CONSTRAINT "pedido_web_linea_precio_positivo" CHECK ("erp"."pedido_web_linea"."precio_unitario" > 0),
	CONSTRAINT "pedido_web_linea_descuento_no_negativo" CHECK ("erp"."pedido_web_linea"."descuento" >= 0),
	CONSTRAINT "pedido_web_linea_descuento_con_cupon" CHECK (("erp"."pedido_web_linea"."descuento" > 0) = ("erp"."pedido_web_linea"."cupon_id" IS NOT NULL)),
	CONSTRAINT "pedido_web_linea_afectacion_valida" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "pedido_web_linea_total_positivo" CHECK ("erp"."pedido_web_linea"."total" > 0),
	CONSTRAINT "pedido_web_linea_montos_cuadran" CHECK ("erp"."pedido_web_linea"."total" = "erp"."pedido_web_linea"."base_imponible" + "erp"."pedido_web_linea"."igv"
        AND "erp"."pedido_web_linea"."total" = "erp"."pedido_web_linea"."precio_unitario" * "erp"."pedido_web_linea"."cantidad" - "erp"."pedido_web_linea"."descuento")
);
--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD COLUMN "pedido_web_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."clave_idempotencia" ADD CONSTRAINT "clave_idempotencia_token_id_token_servicio_id_fk" FOREIGN KEY ("token_id") REFERENCES "erp"."token_servicio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_token_id_token_servicio_id_fk" FOREIGN KEY ("token_id") REFERENCES "erp"."token_servicio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_local_recojo_id_local_id_fk" FOREIGN KEY ("local_recojo_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_almacen_origen_id_almacen_id_fk" FOREIGN KEY ("almacen_origen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web_linea" ADD CONSTRAINT "pedido_web_linea_pedido_id_pedido_web_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_web"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web_linea" ADD CONSTRAINT "pedido_web_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web_linea" ADD CONSTRAINT "pedido_web_linea_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clave_idempotencia_vence" ON "erp"."clave_idempotencia" USING btree ("vence_en");--> statement-breakpoint
CREATE INDEX "pedido_web_estado_vence" ON "erp"."pedido_web" USING btree ("estado","vence_en");--> statement-breakpoint
CREATE INDEX "pedido_web_niveles_pendientes" ON "erp"."pedido_web" USING btree ("id") WHERE "erp"."pedido_web"."niveles_pendientes";--> statement-breakpoint
CREATE INDEX "pedido_web_token" ON "erp"."pedido_web" USING btree ("token_id");--> statement-breakpoint
CREATE INDEX "pedido_web_almacen_origen" ON "erp"."pedido_web" USING btree ("almacen_origen_id");--> statement-breakpoint
CREATE INDEX "pedido_web_local_recojo" ON "erp"."pedido_web" USING btree ("local_recojo_id");--> statement-breakpoint
CREATE INDEX "pedido_web_cupon" ON "erp"."pedido_web" USING btree ("cupon_id");--> statement-breakpoint
CREATE INDEX "pedido_web_cliente" ON "erp"."pedido_web" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "pedido_web_venta" ON "erp"."pedido_web" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "pedido_web_linea_sku" ON "erp"."pedido_web_linea" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "pedido_web_linea_cupon" ON "erp"."pedido_web_linea" USING btree ("cupon_id");--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_pedido_web_id_pedido_web_id_fk" FOREIGN KEY ("pedido_web_id") REFERENCES "erp"."pedido_web"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cupon_uso_pedido_web" ON "erp"."cupon_uso" USING btree ("pedido_web_id");--> statement-breakpoint
-- Las líneas del pedido web se insertan con el pedido y no cambian (pedido-web.md, sección 6).
CREATE TRIGGER "pedido_web_linea_inmutable"
  BEFORE UPDATE OR DELETE ON "erp"."pedido_web_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "pedido_web_linea_sin_truncate"
  BEFORE TRUNCATE ON "erp"."pedido_web_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015). Las líneas y
-- las claves no se editan; las claves vencidas las borra la tarea diaria del worker (PW4).
REVOKE UPDATE ON "erp"."pedido_web_linea", "erp"."clave_idempotencia" FROM aspire_app;
--> statement-breakpoint
GRANT DELETE ON "erp"."clave_idempotencia" TO aspire_app;
--> statement-breakpoint
-- aspire_api (POST /v1/pedidos y /cancelar). Por columna y solo lo que usan esas rutas
-- (rol-api.integracion.test.ts lo fija). Los datos personales del pedido se insertan pero no se
-- leen; la tabla `cliente` no se toca (PW2). El costo promedio se lee para decidir si el cupón
-- deja una línea bajo costo (tienda.md 9.3); nunca sale en una respuesta (sección 7).
GRANT USAGE ON SEQUENCE "erp"."pedido_web_numero_seq" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "numero", "pedido_tienda_id", "estado", "vence_en") ON "erp"."pedido_web" TO aspire_api;
--> statement-breakpoint
GRANT INSERT ("pedido_tienda_id", "token_id", "tipo_documento", "numero_documento", "nombre",
  "correo", "telefono", "cliente_web_id", "consentimiento_en", "tipo_comprobante", "razon_social",
  "entrega", "local_recojo_id", "direccion", "referencia", "ubigeo", "almacen_origen_id",
  "costo_envio", "descuento_envio", "motivo_envio", "cupon_id", "total", "vence_en", "created_at",
  "updated_at") ON "erp"."pedido_web" TO aspire_api;
--> statement-breakpoint
GRANT UPDATE ("estado", "motivo_cancelacion", "cancelado_en", "niveles_pendientes", "updated_at")
  ON "erp"."pedido_web" TO aspire_api;
--> statement-breakpoint
GRANT INSERT ("pedido_id", "sku_id", "cantidad", "precio_unitario", "descuento", "cupon_id",
  "afectacion_igv", "valor_unitario", "base_imponible", "igv", "total", "created_at")
  ON "erp"."pedido_web_linea" TO aspire_api;
--> statement-breakpoint
GRANT SELECT, INSERT ON "erp"."clave_idempotencia" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "origen", "origen_id") ON "erp"."reserva_stock" TO aspire_api;
--> statement-breakpoint
GRANT INSERT ("origen", "origen_id", "sku_id", "almacen_id", "cantidad", "vence_en", "created_at",
  "updated_at") ON "erp"."reserva_stock" TO aspire_api;
--> statement-breakpoint
GRANT UPDATE ("estado", "updated_at") ON "erp"."reserva_stock" TO aspire_api;
--> statement-breakpoint
-- El cupón se valida con un candado sobre su fila (FOR UPDATE, como la caja y el chat): PostgreSQL
-- lo exige con permiso de UPDATE en alguna columna; se da solo `updated_at`, que la API no cambia.
GRANT SELECT ON "erp"."cupon" TO aspire_api;
--> statement-breakpoint
GRANT UPDATE ("updated_at") ON "erp"."cupon" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "cupon_id", "estado", "vence_en", "tipo_documento", "numero_documento",
  "pedido_mensaje_id", "pedido_web_id") ON "erp"."cupon_uso" TO aspire_api;
--> statement-breakpoint
GRANT INSERT ("cupon_id", "canal", "tipo_documento", "numero_documento", "cliente_id", "venta_id",
  "pedido_mensaje_id", "pedido_web_id", "estado", "vence_en", "consumido_en", "descuento_total",
  "created_by") ON "erp"."cupon_uso" TO aspire_api;
--> statement-breakpoint
GRANT UPDATE ("estado", "liberado_en") ON "erp"."cupon_uso" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("categoria_id", "marca_id", "en_liquidacion") ON "erp"."producto" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "padre_id") ON "erp"."categoria" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("costo_promedio") ON "erp"."existencia" TO aspire_api;
--> statement-breakpoint
-- La 0032 llenó `nombre_busqueda` con «ñ» → «u» (la lista de reemplazos estaba corrida un lugar:
-- «Muñoz» → «muuoz»). Se recalcula con «ñ» → «n», como `normalizarNombre` de core. Solo las
-- fichas con «ñ»; el nombre que se muestra no cambia.
UPDATE "erp"."cliente" SET
  "nombre_busqueda" = btrim(regexp_replace(
    lower(translate("nombre", 'áéíóúüàèìòùâêîôûäëïöñÁÉÍÓÚÜÑ', 'aeiouuaeiouaeiouaeionAEIOUUN')),
    '\s+', ' ', 'g'))
WHERE "nombre" ~ '[ñÑ]';

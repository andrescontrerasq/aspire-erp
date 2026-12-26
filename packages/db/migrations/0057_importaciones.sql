CREATE SEQUENCE "erp"."importacion_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."importacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'IM-' || lpad(nextval('erp.importacion_numero_seq')::text, 6, '0') NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"moneda" char(3) NOT NULL,
	"incoterm" text DEFAULT 'FOB' NOT NULL,
	"almacen_destino_id" uuid NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"fecha_pedido" date NOT NULL,
	"fecha_embarque" date,
	"fecha_llegada" date,
	"observacion" text,
	"tipo_cambio_liberacion" numeric(8, 3),
	"monto_liberacion" numeric(14, 2),
	"tramo_liberacion" text,
	"niveles_requeridos" integer,
	"ronda" integer DEFAULT 0 NOT NULL,
	"pendiente_cerrado" boolean DEFAULT false NOT NULL,
	"liquidada_por" uuid,
	"liquidada_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "importacion_numero_unique" UNIQUE("numero"),
	CONSTRAINT "importacion_estado_valido" CHECK (estado IN ('borrador', 'por_liberar', 'emitida', 'recibida_parcial', 'recibida', 'liquidada', 'rechazada', 'anulada')),
	CONSTRAINT "importacion_moneda_valida" CHECK (moneda IN ('USD', 'PEN')),
	CONSTRAINT "importacion_incoterm_valido" CHECK (incoterm IN ('FOB', 'FCA', 'EXW', 'CFR', 'CIF')),
	CONSTRAINT "importacion_tramo_valido" CHECK ("erp"."importacion"."tramo_liberacion" IS NULL OR "erp"."importacion"."tramo_liberacion" IN ('compras', 'gerencia')),
	CONSTRAINT "importacion_niveles" CHECK ("erp"."importacion"."niveles_requeridos" IS NULL OR "erp"."importacion"."niveles_requeridos" BETWEEN 1 AND 3),
	CONSTRAINT "importacion_liberacion_segun_estado" CHECK ("erp"."importacion"."estado" IN ('borrador', 'anulada') OR ("erp"."importacion"."niveles_requeridos" IS NOT NULL AND "erp"."importacion"."tramo_liberacion" IS NOT NULL AND "erp"."importacion"."monto_liberacion" IS NOT NULL)),
	CONSTRAINT "importacion_tipo_cambio_liberacion" CHECK ("erp"."importacion"."tipo_cambio_liberacion" IS NULL OR "erp"."importacion"."tipo_cambio_liberacion" > 0),
	CONSTRAINT "importacion_ronda" CHECK ("erp"."importacion"."ronda" >= 0),
	CONSTRAINT "importacion_liquidada_con_datos" CHECK (("erp"."importacion"."estado" = 'liquidada') = ("erp"."importacion"."liquidada_por" IS NOT NULL AND "erp"."importacion"."liquidada_en" IS NOT NULL)),
	CONSTRAINT "importacion_liquida_otra_persona" CHECK ("erp"."importacion"."liquidada_por" IS DISTINCT FROM "erp"."importacion"."created_by"),
	CONSTRAINT "importacion_fechas" CHECK (("erp"."importacion"."fecha_embarque" IS NULL OR "erp"."importacion"."fecha_embarque" >= "erp"."importacion"."fecha_pedido") AND ("erp"."importacion"."fecha_llegada" IS NULL OR "erp"."importacion"."fecha_llegada" >= "erp"."importacion"."fecha_pedido"))
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_ajuste" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"liquidacion_linea_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"unidades" integer NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"promedio_anterior" numeric(14, 6) NOT NULL,
	"promedio_nuevo" numeric(14, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "importacion_ajuste_almacen" UNIQUE("liquidacion_linea_id","almacen_id"),
	CONSTRAINT "importacion_ajuste_unidades" CHECK ("erp"."importacion_ajuste"."unidades" > 0),
	CONSTRAINT "importacion_ajuste_monto" CHECK ("erp"."importacion_ajuste"."monto" <> 0),
	CONSTRAINT "importacion_ajuste_promedios" CHECK ("erp"."importacion_ajuste"."promedio_anterior" >= 0 AND "erp"."importacion_ajuste"."promedio_nuevo" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_dua" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"importacion_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"fecha_numeracion" date NOT NULL,
	"tipo_cambio" numeric(8, 3) NOT NULL,
	"tasa_despacho" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"ipm" numeric(14, 2) NOT NULL,
	"percepcion" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "importacion_dua_una_por_expediente" UNIQUE("importacion_id"),
	CONSTRAINT "importacion_dua_numero" CHECK (char_length(btrim("erp"."importacion_dua"."numero")) BETWEEN 1 AND 40),
	CONSTRAINT "importacion_dua_tipo_cambio" CHECK ("erp"."importacion_dua"."tipo_cambio" > 0),
	CONSTRAINT "importacion_dua_montos" CHECK ("erp"."importacion_dua"."tasa_despacho" >= 0 AND "erp"."importacion_dua"."igv" >= 0 AND "erp"."importacion_dua"."ipm" >= 0 AND "erp"."importacion_dua"."percepcion" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_dua_serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"dua_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"ad_valorem" numeric(14, 2) NOT NULL,
	"sku_ids" uuid[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "importacion_dua_serie_numero" UNIQUE("dua_id","numero"),
	CONSTRAINT "importacion_dua_serie_numero_valido" CHECK ("erp"."importacion_dua_serie"."numero" > 0),
	CONSTRAINT "importacion_dua_serie_ad_valorem" CHECK ("erp"."importacion_dua_serie"."ad_valorem" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_gasto" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"importacion_id" uuid NOT NULL,
	"concepto" text NOT NULL,
	"proveedor_id" uuid,
	"comprobante" text NOT NULL,
	"numero_comprobante" text,
	"fecha_emision" date NOT NULL,
	"moneda" char(3) NOT NULL,
	"tipo_cambio" numeric(8, 3),
	"base" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"monto_al_costo" numeric(14, 2),
	"metodo" text DEFAULT 'fob' NOT NULL,
	"estimado" boolean DEFAULT false NOT NULL,
	"reemplaza_a" uuid,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"motivo_anulacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "importacion_gasto_concepto_valido" CHECK (concepto IN ('flete', 'seguro', 'derechos_antidumping', 'agente_aduanas', 'almacen', 'estiba', 'transporte_local', 'comision_bancaria', 'intereses', 'itf', 'multa')),
	CONSTRAINT "importacion_gasto_comprobante_valido" CHECK (comprobante IN ('factura', 'boleta', 'ninguno')),
	CONSTRAINT "importacion_gasto_moneda_valida" CHECK (moneda IN ('USD', 'PEN')),
	CONSTRAINT "importacion_gasto_metodo_valido" CHECK (metodo IN ('fob', 'cantidad')),
	CONSTRAINT "importacion_gasto_tipo_cambio" CHECK (("erp"."importacion_gasto"."moneda" = 'PEN') = ("erp"."importacion_gasto"."tipo_cambio" IS NULL) AND ("erp"."importacion_gasto"."tipo_cambio" IS NULL OR "erp"."importacion_gasto"."tipo_cambio" > 0)),
	CONSTRAINT "importacion_gasto_montos" CHECK ("erp"."importacion_gasto"."base" > 0 AND "erp"."importacion_gasto"."igv" >= 0 AND "erp"."importacion_gasto"."total" = "erp"."importacion_gasto"."base" + "erp"."importacion_gasto"."igv" AND ("erp"."importacion_gasto"."monto_al_costo" IS NULL OR "erp"."importacion_gasto"."monto_al_costo" > 0)),
	CONSTRAINT "importacion_gasto_igv_con_factura" CHECK ("erp"."importacion_gasto"."comprobante" = 'factura' OR "erp"."importacion_gasto"."igv" = 0),
	CONSTRAINT "importacion_gasto_estimado" CHECK (NOT "erp"."importacion_gasto"."estimado" OR ("erp"."importacion_gasto"."numero_comprobante" IS NULL AND "erp"."importacion_gasto"."reemplaza_a" IS NULL)),
	CONSTRAINT "importacion_gasto_reemplazo_distinto" CHECK ("erp"."importacion_gasto"."reemplaza_a" IS DISTINCT FROM "erp"."importacion_gasto"."id"),
	CONSTRAINT "importacion_gasto_anulado" CHECK (("erp"."importacion_gasto"."anulado_en" IS NULL) = ("erp"."importacion_gasto"."anulado_por" IS NULL) AND ("erp"."importacion_gasto"."anulado_en" IS NULL OR char_length(btrim(coalesce("erp"."importacion_gasto"."motivo_anulacion", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"importacion_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"cantidad_recibida" integer DEFAULT 0 NOT NULL,
	"fob_unitario" numeric(14, 6) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"precio_referencia_local" numeric(14, 6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "importacion_linea_sku" UNIQUE("importacion_id","sku_id"),
	CONSTRAINT "importacion_linea_cantidad" CHECK ("erp"."importacion_linea"."cantidad" > 0),
	CONSTRAINT "importacion_linea_recibida" CHECK ("erp"."importacion_linea"."cantidad_recibida" BETWEEN 0 AND "erp"."importacion_linea"."cantidad"),
	CONSTRAINT "importacion_linea_montos" CHECK ("erp"."importacion_linea"."fob_unitario" > 0 AND "erp"."importacion_linea"."total" > 0),
	CONSTRAINT "importacion_linea_referencia" CHECK ("erp"."importacion_linea"."precio_referencia_local" IS NULL OR "erp"."importacion_linea"."precio_referencia_local" > 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."importacion_liquidacion_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"importacion_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad_recibida" integer NOT NULL,
	"fob_soles" numeric(14, 2) NOT NULL,
	"costo_ingresado" numeric(14, 2) NOT NULL,
	"costo_final" numeric(14, 2) NOT NULL,
	"costo_unitario_final" numeric(14, 6) NOT NULL,
	"diferencia" numeric(14, 2) NOT NULL,
	"unidades_aplicadas" integer NOT NULL,
	"parte_stock" numeric(14, 2) NOT NULL,
	"parte_costo_ventas" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "importacion_liquidacion_sku" UNIQUE("importacion_id","sku_id"),
	CONSTRAINT "importacion_liquidacion_recibida" CHECK ("erp"."importacion_liquidacion_linea"."cantidad_recibida" > 0),
	CONSTRAINT "importacion_liquidacion_aplicadas" CHECK ("erp"."importacion_liquidacion_linea"."unidades_aplicadas" BETWEEN 0 AND "erp"."importacion_liquidacion_linea"."cantidad_recibida"),
	CONSTRAINT "importacion_liquidacion_diferencia" CHECK ("erp"."importacion_liquidacion_linea"."diferencia" = "erp"."importacion_liquidacion_linea"."costo_final" - "erp"."importacion_liquidacion_linea"."costo_ingresado"),
	CONSTRAINT "importacion_liquidacion_reparto" CHECK ("erp"."importacion_liquidacion_linea"."parte_stock" + "erp"."importacion_liquidacion_linea"."parte_costo_ventas" = "erp"."importacion_liquidacion_linea"."diferencia"),
	CONSTRAINT "importacion_liquidacion_costos" CHECK ("erp"."importacion_liquidacion_linea"."costo_final" > 0 AND "erp"."importacion_liquidacion_linea"."costo_ingresado" > 0 AND "erp"."importacion_liquidacion_linea"."costo_unitario_final" > 0 AND "erp"."importacion_liquidacion_linea"."fob_soles" > 0)
);
--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" DROP CONSTRAINT "liberacion_un_documento";--> statement-breakpoint
ALTER TABLE "erp"."proveedor" DROP CONSTRAINT "proveedor_ruc_formato";--> statement-breakpoint
ALTER TABLE "erp"."proveedor" DROP CONSTRAINT "proveedor_tipo_documento_valido";--> statement-breakpoint
ALTER TABLE "erp"."recepcion" DROP CONSTRAINT "recepcion_niveles_segun_orden";--> statement-breakpoint
ALTER TABLE "erp"."recepcion" DROP CONSTRAINT "recepcion_con_orden_liberada";--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" DROP CONSTRAINT "recepcion_linea_origen_segun_orden";--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" DROP CONSTRAINT "recepcion_linea_costo_origen";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_cantidad_no_cero";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ALTER COLUMN "numero_documento" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD COLUMN "importacion_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ADD COLUMN "pais" char(2);--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ADD COLUMN "identificador_fiscal" text;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD COLUMN "importacion_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD COLUMN "importacion_linea_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "importacion_ajuste_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."importacion" ADD CONSTRAINT "importacion_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion" ADD CONSTRAINT "importacion_almacen_destino_id_almacen_id_fk" FOREIGN KEY ("almacen_destino_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion" ADD CONSTRAINT "importacion_liquidada_por_usuario_id_fk" FOREIGN KEY ("liquidada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion" ADD CONSTRAINT "importacion_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_ajuste" ADD CONSTRAINT "importacion_ajuste_liquidacion_linea_id_importacion_liquidacion_linea_id_fk" FOREIGN KEY ("liquidacion_linea_id") REFERENCES "erp"."importacion_liquidacion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_ajuste" ADD CONSTRAINT "importacion_ajuste_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_ajuste" ADD CONSTRAINT "importacion_ajuste_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_dua" ADD CONSTRAINT "importacion_dua_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_dua" ADD CONSTRAINT "importacion_dua_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_dua_serie" ADD CONSTRAINT "importacion_dua_serie_dua_id_importacion_dua_id_fk" FOREIGN KEY ("dua_id") REFERENCES "erp"."importacion_dua"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_gasto" ADD CONSTRAINT "importacion_gasto_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_gasto" ADD CONSTRAINT "importacion_gasto_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_gasto" ADD CONSTRAINT "importacion_gasto_reemplaza_a_importacion_gasto_id_fk" FOREIGN KEY ("reemplaza_a") REFERENCES "erp"."importacion_gasto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_gasto" ADD CONSTRAINT "importacion_gasto_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_gasto" ADD CONSTRAINT "importacion_gasto_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_linea" ADD CONSTRAINT "importacion_linea_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_linea" ADD CONSTRAINT "importacion_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_liquidacion_linea" ADD CONSTRAINT "importacion_liquidacion_linea_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_liquidacion_linea" ADD CONSTRAINT "importacion_liquidacion_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."importacion_liquidacion_linea" ADD CONSTRAINT "importacion_liquidacion_linea_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "importacion_estado" ON "erp"."importacion" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "importacion_proveedor_idx" ON "erp"."importacion" USING btree ("proveedor_id");--> statement-breakpoint
CREATE INDEX "importacion_almacen_destino_idx" ON "erp"."importacion" USING btree ("almacen_destino_id");--> statement-breakpoint
CREATE INDEX "importacion_ajuste_almacen_idx" ON "erp"."importacion_ajuste" USING btree ("almacen_id");--> statement-breakpoint
CREATE UNIQUE INDEX "importacion_gasto_reemplazo_unico" ON "erp"."importacion_gasto" USING btree ("reemplaza_a") WHERE "erp"."importacion_gasto"."reemplaza_a" IS NOT NULL AND "erp"."importacion_gasto"."anulado_en" IS NULL;--> statement-breakpoint
CREATE INDEX "importacion_gasto_importacion_idx" ON "erp"."importacion_gasto" USING btree ("importacion_id");--> statement-breakpoint
CREATE INDEX "importacion_gasto_proveedor_idx" ON "erp"."importacion_gasto" USING btree ("proveedor_id");--> statement-breakpoint
CREATE INDEX "importacion_linea_sku_idx" ON "erp"."importacion_linea" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "importacion_liquidacion_linea_sku_idx" ON "erp"."importacion_liquidacion_linea" USING btree ("sku_id");--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD CONSTRAINT "liberacion_compra_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_importacion_id_importacion_id_fk" FOREIGN KEY ("importacion_id") REFERENCES "erp"."importacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_importacion_linea_id_importacion_linea_id_fk" FOREIGN KEY ("importacion_linea_id") REFERENCES "erp"."importacion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_importacion_ajuste_id_importacion_ajuste_id_fk" FOREIGN KEY ("importacion_ajuste_id") REFERENCES "erp"."importacion_ajuste"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_importacion_nivel" ON "erp"."liberacion_compra" USING btree ("importacion_id","ronda","nivel") WHERE "erp"."liberacion_compra"."importacion_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_importacion_usuario" ON "erp"."liberacion_compra" USING btree ("importacion_id","ronda","usuario_id") WHERE "erp"."liberacion_compra"."importacion_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "recepcion_importacion_idx" ON "erp"."recepcion" USING btree ("importacion_id");--> statement-breakpoint
CREATE INDEX "recepcion_linea_importacion_linea_idx" ON "erp"."recepcion_linea" USING btree ("importacion_linea_id");--> statement-breakpoint
CREATE UNIQUE INDEX "kardex_importacion_ajuste" ON "erp"."movimiento_kardex" USING btree ("importacion_ajuste_id") WHERE "erp"."movimiento_kardex"."importacion_ajuste_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD CONSTRAINT "liberacion_un_documento" CHECK (num_nonnulls("erp"."liberacion_compra"."orden_compra_id", "erp"."liberacion_compra"."recepcion_id", "erp"."liberacion_compra"."importacion_id") = 1);--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ADD CONSTRAINT "proveedor_documento_segun_tipo" CHECK (("erp"."proveedor"."tipo_documento" = '6' AND "erp"."proveedor"."numero_documento" ~ '^[0-9]{11}$' AND "erp"."proveedor"."pais" IS NULL AND "erp"."proveedor"."identificador_fiscal" IS NULL)
        OR ("erp"."proveedor"."tipo_documento" = '0' AND "erp"."proveedor"."numero_documento" IS NULL AND "erp"."proveedor"."pais" ~ '^[A-Z]{2}$'));--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ADD CONSTRAINT "proveedor_tipo_documento_valido" CHECK (tipo_documento IN ('6', '0'));--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_un_origen" CHECK (num_nonnulls("erp"."recepcion"."orden_compra_id", "erp"."recepcion"."importacion_id") <= 1);--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_niveles_segun_origen" CHECK (("erp"."recepcion"."orden_compra_id" IS NULL AND "erp"."recepcion"."importacion_id" IS NULL) = ("erp"."recepcion"."niveles_requeridos" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_con_origen_liberada" CHECK (("erp"."recepcion"."orden_compra_id" IS NULL AND "erp"."recepcion"."importacion_id" IS NULL) OR "erp"."recepcion"."estado" = 'liberada');--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_origen_segun_documento" CHECK (("erp"."recepcion_linea"."costo_origen" = 'orden') = ("erp"."recepcion_linea"."orden_compra_linea_id" IS NOT NULL) AND ("erp"."recepcion_linea"."costo_origen" = 'importacion') = ("erp"."recepcion_linea"."importacion_linea_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_costo_origen" CHECK (costo_origen IN ('orden', 'manual', 'importacion'));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_cantidad_segun_tipo" CHECK (("erp"."movimiento_kardex"."cantidad" = 0) = ("erp"."movimiento_kardex"."tipo" = 'ajuste_costo'));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_ajuste_costo_de_importacion" CHECK (("erp"."movimiento_kardex"."tipo" = 'ajuste_costo') = ("erp"."movimiento_kardex"."importacion_ajuste_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_tipo_valido" CHECK (tipo IN ('inventario_inicial', 'ingreso_compra', 'salida_venta', 'ingreso_devolucion', 'salida_transferencia', 'ingreso_transferencia', 'ajuste_ingreso', 'ajuste_salida', 'ajuste_costo'));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id", "erp"."movimiento_kardex"."venta_linea_id", "erp"."movimiento_kardex"."devolucion_linea_id", "erp"."movimiento_kardex"."personalizacion_linea_id", "erp"."movimiento_kardex"."importacion_ajuste_id") = 1);--> statement-breakpoint
-- Importaciones (importaciones.md, secciones 4 y 9). La liberación de un expediente usa la misma
-- tabla y las mismas reglas de base que la orden de compra: quien lo registró no lo libera ni lo
-- rechaza, y la liberación es de la ronda vigente.
CREATE OR REPLACE FUNCTION "erp"."liberacion_compra_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  creador uuid;
  ronda_vigente integer;
BEGIN
  IF NEW.orden_compra_id IS NOT NULL THEN
    SELECT created_by, ronda INTO creador, ronda_vigente
      FROM "erp"."orden_compra" WHERE id = NEW.orden_compra_id FOR SHARE;
  ELSIF NEW.importacion_id IS NOT NULL THEN
    SELECT created_by, ronda INTO creador, ronda_vigente
      FROM "erp"."importacion" WHERE id = NEW.importacion_id FOR SHARE;
  ELSE
    SELECT created_by, 0 INTO creador, ronda_vigente
      FROM "erp"."recepcion" WHERE id = NEW.recepcion_id FOR SHARE;
  END IF;
  IF creador = NEW.usuario_id THEN
    RAISE EXCEPTION 'Quien registró la compra no la libera'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'liberacion_no_del_creador';
  END IF;
  IF NEW.ronda <> ronda_vigente THEN
    RAISE EXCEPTION 'La liberación no es de la ronda vigente del documento'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'liberacion_ronda_vigente';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Un expediente liquidado no se reabre ni cambia (IM-35, IM-P13). Va DESPUÉS de la fila (AFTER)
-- y no antes: la tabla no es inmutable (el borrador se edita y aspire_app tiene UPDATE), y un
-- trigger BEFORE UPDATE marca en este repo una tabla inmutable sin ese permiso
-- (roles-bd.integracion.test.ts). La excepción igual revierte el cambio.
CREATE FUNCTION "erp"."importacion_liquidada_no_cambia"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'liquidada' THEN
    RAISE EXCEPTION 'El expediente % ya se liquidó: no cambia', OLD.numero
      USING ERRCODE = 'check_violation', CONSTRAINT = 'importacion_liquidada_no_cambia';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "importacion_liquidada_no_cambia" AFTER UPDATE ON "erp"."importacion"
  FOR EACH ROW EXECUTE FUNCTION "erp"."importacion_liquidada_no_cambia"();
--> statement-breakpoint
-- La liquidación por SKU y sus ajustes por almacén no se editan ni se borran (sección 9).
CREATE TRIGGER "importacion_liquidacion_linea_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."importacion_liquidacion_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "importacion_ajuste_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."importacion_ajuste"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "importacion_liquidacion_linea_sin_truncate" BEFORE TRUNCATE ON "erp"."importacion_liquidacion_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "importacion_ajuste_sin_truncate" BEFORE TRUNCATE ON "erp"."importacion_ajuste"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "importacion_sin_truncate" BEFORE TRUNCATE ON "erp"."importacion"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "importacion_gasto_sin_truncate" BEFORE TRUNCATE ON "erp"."importacion_gasto"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- El cuadre de `existencia` con el kardex (0018) compara la existencia con el saldo del último
-- movimiento del par: un `ajuste_costo` (cantidad 0, saldo de unidades igual, promedio nuevo)
-- cuadra si la existencia guarda ese promedio en la misma transacción. No necesita cambios.
--
-- Privilegios de aspire_app (por defecto SELECT, INSERT, UPDATE, 0015):
-- - La liquidación y sus ajustes solo se insertan.
REVOKE UPDATE, DELETE ON "erp"."importacion_liquidacion_linea", "erp"."importacion_ajuste" FROM aspire_app;
--> statement-breakpoint
-- - Un gasto no se edita: solo se anula (con motivo) antes de liquidar.
REVOKE UPDATE, DELETE ON "erp"."importacion_gasto" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("anulado_en", "anulado_por", "motivo_anulacion", "updated_at") ON "erp"."importacion_gasto" TO aspire_app;
--> statement-breakpoint
-- - Las líneas de un borrador se reemplazan (como las de la orden, 0015) y las series de la DUA
--   se reemplazan al corregirla antes de liquidar.
GRANT DELETE ON "erp"."importacion_linea", "erp"."importacion_dua_serie" TO aspire_app;
--> statement-breakpoint
-- La API de la tienda no lee importaciones; analytics, cuando haga falta, por una vista.
REVOKE ALL ON "erp"."importacion", "erp"."importacion_linea", "erp"."importacion_dua",
  "erp"."importacion_dua_serie", "erp"."importacion_gasto", "erp"."importacion_liquidacion_linea",
  "erp"."importacion_ajuste" FROM aspire_api, aspire_analytics;

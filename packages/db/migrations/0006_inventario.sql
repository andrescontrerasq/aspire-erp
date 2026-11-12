CREATE SEQUENCE "erp"."ajuste_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "erp"."toma_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "erp"."transferencia_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."ajuste_inventario" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'AJ-' || lpad(nextval('erp.ajuste_numero_seq')::text, 6, '0') NOT NULL,
	"almacen_id" uuid NOT NULL,
	"motivo" text NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"observacion" text,
	"aprobado_por" uuid,
	"aprobado_en" timestamp with time zone,
	"toma_id" uuid,
	"transferencia_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "ajuste_inventario_numero_unique" UNIQUE("numero"),
	CONSTRAINT "ajuste_motivo_valido" CHECK (motivo IN ('inventario_inicial', 'conteo', 'merma', 'dañado', 'robo', 'diferencia_transferencia', 'otro')),
	CONSTRAINT "ajuste_estado_valido" CHECK (estado IN ('borrador', 'aprobado', 'rechazado')),
	CONSTRAINT "ajuste_aprobado_con_datos" CHECK (("erp"."ajuste_inventario"."estado" = 'aprobado') = ("erp"."ajuste_inventario"."aprobado_por" IS NOT NULL AND "erp"."ajuste_inventario"."aprobado_en" IS NOT NULL)),
	CONSTRAINT "ajuste_aprobador_distinto" CHECK ("erp"."ajuste_inventario"."aprobado_por" IS DISTINCT FROM "erp"."ajuste_inventario"."created_by")
);
--> statement-breakpoint
CREATE TABLE "erp"."ajuste_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"ajuste_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad_sistema" integer,
	"cantidad_contada" integer,
	"diferencia" integer,
	"costo_unitario" numeric(14, 6),
	"costo_estimado" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ajuste_linea_sku" UNIQUE("ajuste_id","sku_id"),
	CONSTRAINT "ajuste_linea_contada" CHECK ("erp"."ajuste_linea"."cantidad_contada" IS NULL OR "erp"."ajuste_linea"."cantidad_contada" >= 0),
	CONSTRAINT "ajuste_linea_costo" CHECK ("erp"."ajuste_linea"."costo_unitario" IS NULL OR "erp"."ajuste_linea"."costo_unitario" > 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."existencia" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"almacen_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_promedio" numeric(14, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "existencia_almacen_sku" UNIQUE("almacen_id","sku_id"),
	CONSTRAINT "existencia_cantidad_no_negativa" CHECK ("erp"."existencia"."cantidad" >= 0),
	CONSTRAINT "existencia_costo_no_negativo" CHECK ("erp"."existencia"."costo_promedio" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."movimiento_kardex" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"almacen_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"tipo" text NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" numeric(14, 6) NOT NULL,
	"costo_total" numeric(14, 2) NOT NULL,
	"saldo_cantidad" integer NOT NULL,
	"saldo_costo_promedio" numeric(14, 6) NOT NULL,
	"transferencia_linea_id" uuid,
	"ajuste_linea_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "kardex_tipo_valido" CHECK (tipo IN ('inventario_inicial', 'ingreso_compra', 'salida_venta', 'ingreso_devolucion', 'salida_transferencia', 'ingreso_transferencia', 'ajuste_ingreso', 'ajuste_salida')),
	CONSTRAINT "kardex_cantidad_no_cero" CHECK ("erp"."movimiento_kardex"."cantidad" <> 0),
	CONSTRAINT "kardex_signo_segun_tipo" CHECK (("erp"."movimiento_kardex"."cantidad" > 0) = ("erp"."movimiento_kardex"."tipo" IN ('inventario_inicial', 'ingreso_compra', 'ingreso_devolucion', 'ingreso_transferencia', 'ajuste_ingreso'))),
	CONSTRAINT "kardex_costo_no_negativo" CHECK ("erp"."movimiento_kardex"."costo_unitario" >= 0),
	CONSTRAINT "kardex_saldo_no_negativo" CHECK ("erp"."movimiento_kardex"."saldo_cantidad" >= 0),
	CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp"."toma_inventario" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'TI-' || lpad(nextval('erp.toma_numero_seq')::text, 6, '0') NOT NULL,
	"almacen_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"alcance_categoria_ids" uuid[] DEFAULT '{}' NOT NULL,
	"alcance_marca_ids" uuid[] DEFAULT '{}' NOT NULL,
	"estado" text DEFAULT 'abierta' NOT NULL,
	"recuento_terminado" boolean DEFAULT false NOT NULL,
	"cerrada_en" timestamp with time zone,
	"cerrada_por" uuid,
	"ajuste_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "toma_inventario_numero_unique" UNIQUE("numero"),
	CONSTRAINT "toma_tipo_valido" CHECK (tipo IN ('inicial', 'completa', 'ciclica')),
	CONSTRAINT "toma_estado_valido" CHECK (estado IN ('abierta', 'en_recuento', 'cerrada', 'anulada'))
);
--> statement-breakpoint
CREATE TABLE "erp"."toma_lectura" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"toma_id" uuid NOT NULL,
	"zona_id" uuid,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"ronda" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "toma_lectura_ronda_valida" CHECK (ronda IN ('conteo', 'recuento')),
	CONSTRAINT "toma_lectura_cantidad" CHECK ("erp"."toma_lectura"."cantidad" BETWEEN 1 AND 999),
	CONSTRAINT "toma_lectura_zona_segun_ronda" CHECK (("erp"."toma_lectura"."ronda" = 'conteo') = ("erp"."toma_lectura"."zona_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."toma_resultado" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"toma_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"sistema" integer NOT NULL,
	"conteo" integer NOT NULL,
	"movido" boolean NOT NULL,
	"requiere_recuento" boolean NOT NULL,
	"recuento" integer,
	"final" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "toma_resultado_sku" UNIQUE("toma_id","sku_id"),
	CONSTRAINT "toma_resultado_no_negativos" CHECK ("erp"."toma_resultado"."sistema" >= 0 AND "erp"."toma_resultado"."conteo" >= 0 AND coalesce("erp"."toma_resultado"."recuento", 0) >= 0 AND coalesce("erp"."toma_resultado"."final", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."toma_zona" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"toma_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"contada_por" uuid,
	"contada_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "toma_zona_nombre" UNIQUE("toma_id","nombre"),
	CONSTRAINT "toma_zona_estado_valido" CHECK (estado IN ('pendiente', 'contada')),
	CONSTRAINT "toma_zona_nombre_largo" CHECK (char_length("erp"."toma_zona"."nombre") BETWEEN 1 AND 40)
);
--> statement-breakpoint
CREATE TABLE "erp"."transferencia" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'TR-' || lpad(nextval('erp.transferencia_numero_seq')::text, 6, '0') NOT NULL,
	"almacen_origen_id" uuid NOT NULL,
	"almacen_destino_id" uuid NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"enviada_en" timestamp with time zone,
	"enviada_por" uuid,
	"recibida_en" timestamp with time zone,
	"recibida_por" uuid,
	"observacion" text,
	"guia_remision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "transferencia_numero_unique" UNIQUE("numero"),
	CONSTRAINT "transferencia_estado_valido" CHECK (estado IN ('borrador', 'enviada', 'recibida', 'recibida_con_diferencias', 'anulada')),
	CONSTRAINT "transferencia_origen_distinto" CHECK ("erp"."transferencia"."almacen_origen_id" <> "erp"."transferencia"."almacen_destino_id"),
	CONSTRAINT "transferencia_enviada_con_datos" CHECK (("erp"."transferencia"."estado" IN ('borrador', 'anulada')) = ("erp"."transferencia"."enviada_en" IS NULL)),
	CONSTRAINT "transferencia_recibida_con_datos" CHECK (("erp"."transferencia"."estado" IN ('recibida', 'recibida_con_diferencias')) = ("erp"."transferencia"."recibida_en" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."transferencia_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transferencia_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad_enviada" integer NOT NULL,
	"cantidad_recibida" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transferencia_linea_sku" UNIQUE("transferencia_id","sku_id"),
	CONSTRAINT "transferencia_linea_enviada" CHECK ("erp"."transferencia_linea"."cantidad_enviada" > 0),
	CONSTRAINT "transferencia_linea_recibida" CHECK ("erp"."transferencia_linea"."cantidad_recibida" IS NULL OR "erp"."transferencia_linea"."cantidad_recibida" BETWEEN 0 AND "erp"."transferencia_linea"."cantidad_enviada")
);
--> statement-breakpoint
ALTER TABLE "erp"."ajuste_inventario" ADD CONSTRAINT "ajuste_inventario_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_inventario" ADD CONSTRAINT "ajuste_inventario_aprobado_por_usuario_id_fk" FOREIGN KEY ("aprobado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_inventario" ADD CONSTRAINT "ajuste_inventario_toma_id_toma_inventario_id_fk" FOREIGN KEY ("toma_id") REFERENCES "erp"."toma_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_inventario" ADD CONSTRAINT "ajuste_inventario_transferencia_id_transferencia_id_fk" FOREIGN KEY ("transferencia_id") REFERENCES "erp"."transferencia"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_inventario" ADD CONSTRAINT "ajuste_inventario_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_linea" ADD CONSTRAINT "ajuste_linea_ajuste_id_ajuste_inventario_id_fk" FOREIGN KEY ("ajuste_id") REFERENCES "erp"."ajuste_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_linea" ADD CONSTRAINT "ajuste_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."existencia" ADD CONSTRAINT "existencia_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."existencia" ADD CONSTRAINT "existencia_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_transferencia_linea_id_transferencia_linea_id_fk" FOREIGN KEY ("transferencia_linea_id") REFERENCES "erp"."transferencia_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_ajuste_linea_id_ajuste_linea_id_fk" FOREIGN KEY ("ajuste_linea_id") REFERENCES "erp"."ajuste_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_inventario" ADD CONSTRAINT "toma_inventario_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_inventario" ADD CONSTRAINT "toma_inventario_cerrada_por_usuario_id_fk" FOREIGN KEY ("cerrada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_inventario" ADD CONSTRAINT "toma_inventario_ajuste_id_ajuste_inventario_id_fk" FOREIGN KEY ("ajuste_id") REFERENCES "erp"."ajuste_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_inventario" ADD CONSTRAINT "toma_inventario_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD CONSTRAINT "toma_lectura_toma_id_toma_inventario_id_fk" FOREIGN KEY ("toma_id") REFERENCES "erp"."toma_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD CONSTRAINT "toma_lectura_zona_id_toma_zona_id_fk" FOREIGN KEY ("zona_id") REFERENCES "erp"."toma_zona"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD CONSTRAINT "toma_lectura_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD CONSTRAINT "toma_lectura_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_resultado" ADD CONSTRAINT "toma_resultado_toma_id_toma_inventario_id_fk" FOREIGN KEY ("toma_id") REFERENCES "erp"."toma_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_resultado" ADD CONSTRAINT "toma_resultado_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_zona" ADD CONSTRAINT "toma_zona_toma_id_toma_inventario_id_fk" FOREIGN KEY ("toma_id") REFERENCES "erp"."toma_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."toma_zona" ADD CONSTRAINT "toma_zona_contada_por_usuario_id_fk" FOREIGN KEY ("contada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_almacen_origen_id_almacen_id_fk" FOREIGN KEY ("almacen_origen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_almacen_destino_id_almacen_id_fk" FOREIGN KEY ("almacen_destino_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_enviada_por_usuario_id_fk" FOREIGN KEY ("enviada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_recibida_por_usuario_id_fk" FOREIGN KEY ("recibida_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia_linea" ADD CONSTRAINT "transferencia_linea_transferencia_id_transferencia_id_fk" FOREIGN KEY ("transferencia_id") REFERENCES "erp"."transferencia"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia_linea" ADD CONSTRAINT "transferencia_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ajuste_estado" ON "erp"."ajuste_inventario" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "existencia_sku" ON "erp"."existencia" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "kardex_almacen_sku_fecha" ON "erp"."movimiento_kardex" USING btree ("almacen_id","sku_id","fecha","id");--> statement-breakpoint
CREATE UNIQUE INDEX "toma_una_abierta_por_almacen" ON "erp"."toma_inventario" USING btree ("almacen_id") WHERE "erp"."toma_inventario"."estado" IN ('abierta', 'en_recuento');--> statement-breakpoint
CREATE INDEX "toma_lectura_toma_ronda" ON "erp"."toma_lectura" USING btree ("toma_id","ronda");--> statement-breakpoint
CREATE INDEX "transferencia_estado" ON "erp"."transferencia" USING btree ("estado");
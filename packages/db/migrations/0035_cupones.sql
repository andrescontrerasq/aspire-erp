CREATE TABLE "erp"."cupon" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"codigo" text NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"tipo" text NOT NULL,
	"valor" numeric(14, 2),
	"alcance" text NOT NULL,
	"categoria_id" uuid,
	"marca_id" uuid,
	"canal_web" boolean NOT NULL,
	"canal_tienda" boolean NOT NULL,
	"canal_chat" boolean NOT NULL,
	"vigente_desde" timestamp with time zone,
	"vigente_hasta" timestamp with time zone,
	"usos_maximos" integer,
	"usos_por_documento" integer,
	"compra_minima" numeric(14, 2),
	"tope_descuento" numeric(14, 2),
	"estado" text NOT NULL,
	"aprobado_bajo_costo_por" uuid,
	"aprobado_bajo_costo_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "cupon_codigo_formato" CHECK ("erp"."cupon"."codigo" ~ '^[A-Z0-9-]{3,30}$'),
	CONSTRAINT "cupon_tipo_valido" CHECK (tipo IN ('porcentaje', 'monto_fijo', 'envio_gratis')),
	CONSTRAINT "cupon_alcance_valido" CHECK (alcance IN ('pedido', 'categoria', 'marca')),
	CONSTRAINT "cupon_estado_valido" CHECK (estado IN ('activo', 'por_aprobar', 'desactivado')),
	CONSTRAINT "cupon_valor_segun_tipo" CHECK (CASE "erp"."cupon"."tipo"
        WHEN 'porcentaje' THEN "erp"."cupon"."valor" > 0 AND "erp"."cupon"."valor" < 100
        WHEN 'monto_fijo' THEN "erp"."cupon"."valor" > 0
        ELSE "erp"."cupon"."valor" IS NULL END),
	CONSTRAINT "cupon_alcance_coherente" CHECK (("erp"."cupon"."alcance" = 'categoria') = ("erp"."cupon"."categoria_id" IS NOT NULL)
        AND ("erp"."cupon"."alcance" = 'marca') = ("erp"."cupon"."marca_id" IS NOT NULL)),
	CONSTRAINT "cupon_algun_canal" CHECK ("erp"."cupon"."canal_web" OR "erp"."cupon"."canal_tienda" OR "erp"."cupon"."canal_chat"),
	CONSTRAINT "cupon_envio_gratis_sin_caja" CHECK ("erp"."cupon"."tipo" <> 'envio_gratis' OR NOT "erp"."cupon"."canal_tienda"),
	CONSTRAINT "cupon_vigencia_ordenada" CHECK ("erp"."cupon"."vigente_desde" IS NULL OR "erp"."cupon"."vigente_hasta" IS NULL OR "erp"."cupon"."vigente_desde" < "erp"."cupon"."vigente_hasta"),
	CONSTRAINT "cupon_usos_positivos" CHECK (("erp"."cupon"."usos_maximos" IS NULL OR "erp"."cupon"."usos_maximos" > 0)
        AND ("erp"."cupon"."usos_por_documento" IS NULL OR "erp"."cupon"."usos_por_documento" > 0)),
	CONSTRAINT "cupon_limites_positivos" CHECK (("erp"."cupon"."compra_minima" IS NULL OR "erp"."cupon"."compra_minima" > 0)
        AND ("erp"."cupon"."tope_descuento" IS NULL OR "erp"."cupon"."tope_descuento" > 0)),
	CONSTRAINT "cupon_tope_solo_porcentaje" CHECK ("erp"."cupon"."tope_descuento" IS NULL OR "erp"."cupon"."tipo" = 'porcentaje'),
	CONSTRAINT "cupon_aprobacion_completa" CHECK (("erp"."cupon"."aprobado_bajo_costo_por" IS NULL) = ("erp"."cupon"."aprobado_bajo_costo_en" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."cupon_uso" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cupon_id" uuid NOT NULL,
	"canal" text NOT NULL,
	"tipo_documento" text,
	"numero_documento" text,
	"cliente_id" uuid,
	"venta_id" uuid,
	"pedido_mensaje_id" uuid,
	"estado" text NOT NULL,
	"vence_en" timestamp with time zone,
	"consumido_en" timestamp with time zone,
	"liberado_en" timestamp with time zone,
	"descuento_total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "cupon_uso_canal_valido" CHECK (canal IN ('web', 'tienda', 'chat')),
	CONSTRAINT "cupon_uso_estado_valido" CHECK (estado IN ('reservado', 'consumido', 'liberado')),
	CONSTRAINT "cupon_uso_documento_completo" CHECK (("erp"."cupon_uso"."tipo_documento" IS NULL) = ("erp"."cupon_uso"."numero_documento" IS NULL)),
	CONSTRAINT "cupon_uso_fechas_segun_estado" CHECK (("erp"."cupon_uso"."estado" <> 'reservado' OR "erp"."cupon_uso"."vence_en" IS NOT NULL)
        AND ("erp"."cupon_uso"."estado" = 'consumido') = ("erp"."cupon_uso"."consumido_en" IS NOT NULL)
        AND ("erp"."cupon_uso"."estado" = 'liberado') = ("erp"."cupon_uso"."liberado_en" IS NOT NULL)),
	CONSTRAINT "cupon_uso_descuento_no_negativo" CHECK ("erp"."cupon_uso"."descuento_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" DROP CONSTRAINT "pedido_linea_motivo_valido";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_motivo_valido";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_precios_positivos";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_total_positivo";--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "en_liquidacion" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD COLUMN "cupon_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD COLUMN "descuento_envio" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD COLUMN "cupon_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD COLUMN "cupon_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cupon" ADD CONSTRAINT "cupon_categoria_id_categoria_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "erp"."categoria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon" ADD CONSTRAINT "cupon_marca_id_marca_id_fk" FOREIGN KEY ("marca_id") REFERENCES "erp"."marca"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon" ADD CONSTRAINT "cupon_aprobado_bajo_costo_por_usuario_id_fk" FOREIGN KEY ("aprobado_bajo_costo_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon" ADD CONSTRAINT "cupon_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_pedido_mensaje_id_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_mensaje_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cupon_uso" ADD CONSTRAINT "cupon_uso_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cupon_codigo_unico" ON "erp"."cupon" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX "cupon_categoria" ON "erp"."cupon" USING btree ("categoria_id");--> statement-breakpoint
CREATE INDEX "cupon_marca" ON "erp"."cupon" USING btree ("marca_id");--> statement-breakpoint
CREATE INDEX "cupon_uso_cupon_estado" ON "erp"."cupon_uso" USING btree ("cupon_id","estado");--> statement-breakpoint
CREATE INDEX "cupon_uso_cupon_documento" ON "erp"."cupon_uso" USING btree ("cupon_id","tipo_documento","numero_documento");--> statement-breakpoint
CREATE INDEX "cupon_uso_venta" ON "erp"."cupon_uso" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "cupon_uso_pedido" ON "erp"."cupon_uso" USING btree ("pedido_mensaje_id");--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_mensaje_linea_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_cupon_id_cupon_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "erp"."cupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pedido_linea_cupon" ON "erp"."pedido_mensaje_linea" USING btree ("cupon_id");--> statement-breakpoint
CREATE INDEX "venta_linea_cupon" ON "erp"."venta_linea" USING btree ("cupon_id");--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_descuento_envio_por_cupon" CHECK ("erp"."pedido_mensaje"."descuento_envio" = 0 OR ("erp"."pedido_mensaje"."cupon_id" IS NOT NULL AND "erp"."pedido_mensaje"."descuento_envio" = "erp"."pedido_mensaje"."costo_envio"));--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_linea_cupon_con_motivo" CHECK (("erp"."pedido_mensaje_linea"."cupon_id" IS NOT NULL) = ("erp"."pedido_mensaje_linea"."descuento_motivo" IS NOT DISTINCT FROM 'cupon'));--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_linea_motivo_valido" CHECK ("erp"."pedido_mensaje_linea"."descuento_motivo" IS NULL OR descuento_motivo IN ('cliente_frecuente', 'producto_con_falla', 'ajuste_precio', 'liquidacion', 'otro', 'cupon'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_cupon_con_motivo" CHECK (("erp"."venta_linea"."cupon_id" IS NOT NULL) = ("erp"."venta_linea"."descuento_motivo" IS NOT DISTINCT FROM 'cupon'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_motivo_valido" CHECK ("erp"."venta_linea"."descuento_motivo" IS NULL OR descuento_motivo IN ('cliente_frecuente', 'producto_con_falla', 'ajuste_precio', 'liquidacion', 'otro', 'cupon'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_precios_positivos" CHECK ("erp"."venta_linea"."precio_lista" > 0 AND ("erp"."venta_linea"."precio_unitario" > 0 OR ("erp"."venta_linea"."tipo" = 'servicio'
        AND "erp"."venta_linea"."descuento_motivo" = 'cupon' AND "erp"."venta_linea"."precio_unitario" = 0)));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_total_positivo" CHECK ("erp"."venta_linea"."total" > 0 OR ("erp"."venta_linea"."tipo" = 'servicio' AND "erp"."venta_linea"."descuento_motivo" = 'cupon' AND "erp"."venta_linea"."total" = 0));
CREATE SEQUENCE "erp"."garantia_caso_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."ajuste_linea_serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"ajuste_linea_id" uuid NOT NULL,
	"serie" text NOT NULL,
	"sentido" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ajuste_linea_serie_unica" UNIQUE("ajuste_linea_id","serie"),
	CONSTRAINT "ajuste_linea_serie_sentido" CHECK (sentido IN ('entra', 'sale', 'otro_lugar'))
);
--> statement-breakpoint
CREATE TABLE "erp"."garantia_caso" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'GR-' || lpad(nextval('erp.garantia_caso_numero_seq')::text, 6, '0') NOT NULL,
	"local_id" uuid NOT NULL,
	"cliente_id" uuid,
	"contacto_nombre" text,
	"contacto_telefono" text NOT NULL,
	"consentimiento_contacto" boolean DEFAULT false NOT NULL,
	"venta_id" uuid NOT NULL,
	"venta_linea_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"numero_serie_id" uuid,
	"cantidad" integer NOT NULL,
	"falla" text NOT NULL,
	"accesorios" text NOT NULL,
	"estado" text DEFAULT 'recibido' NOT NULL,
	"vence_garantia" date,
	"por_excepcion" boolean DEFAULT false NOT NULL,
	"motivo_excepcion" text,
	"proveedor_id" uuid,
	"referencia_envio" text,
	"enviado_en" timestamp with time zone,
	"enviado_por" uuid,
	"respuesta" text,
	"diagnostico" text,
	"costo_reparacion" numeric(14, 2),
	"paga_reparacion" text,
	"respondido_en" timestamp with time zone,
	"respondido_por" uuid,
	"resolucion" text,
	"devolucion_id" uuid,
	"nota_credito_id" uuid,
	"numero_serie_nueva_id" uuid,
	"venta_cambio_id" uuid,
	"cerrado_en" timestamp with time zone,
	"cerrado_por" uuid,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"motivo_anulacion" text,
	"unidad_destino" text,
	"unidad_en_garantia_desde" timestamp with time zone,
	"nota_proveedor_numero" text,
	"nota_proveedor_monto" numeric(14, 2),
	"ajuste_danado_id" uuid,
	"numero_serie_repuesta_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "garantia_caso_numero_unique" UNIQUE("numero"),
	CONSTRAINT "garantia_caso_estado_valido" CHECK (estado IN ('recibido', 'en_proveedor', 'respondido', 'cerrado', 'anulado')),
	CONSTRAINT "garantia_caso_listas" CHECK (("erp"."garantia_caso"."respuesta" IS NULL OR respuesta IN ('reparado', 'reponer', 'no_procede', 'nota_credito_proveedor'))
        AND ("erp"."garantia_caso"."resolucion" IS NULL OR resolucion IN ('reparado', 'cambio_misma_unidad', 'cambio_otro_producto', 'nota_credito', 'no_procede'))
        AND ("erp"."garantia_caso"."paga_reparacion" IS NULL OR paga_reparacion IN ('empresa', 'proveedor'))
        AND ("erp"."garantia_caso"."unidad_destino" IS NULL OR unidad_destino IN ('en_garantia', 'repuesta', 'nota_credito_proveedor', 'danado'))),
	CONSTRAINT "garantia_caso_cantidad" CHECK ("erp"."garantia_caso"."cantidad" >= 1),
	CONSTRAINT "garantia_caso_serie_una_unidad" CHECK ("erp"."garantia_caso"."numero_serie_id" IS NULL OR "erp"."garantia_caso"."cantidad" = 1),
	CONSTRAINT "garantia_caso_textos" CHECK (char_length(btrim("erp"."garantia_caso"."falla")) BETWEEN 3 AND 500
        AND char_length("erp"."garantia_caso"."accesorios") <= 500
        AND char_length(btrim("erp"."garantia_caso"."contacto_telefono")) BETWEEN 6 AND 20),
	CONSTRAINT "garantia_caso_contacto" CHECK (("erp"."garantia_caso"."cliente_id" IS NULL) = ("erp"."garantia_caso"."contacto_nombre" IS NOT NULL)
        AND ("erp"."garantia_caso"."contacto_nombre" IS NULL OR "erp"."garantia_caso"."consentimiento_contacto")),
	CONSTRAINT "garantia_caso_excepcion" CHECK ("erp"."garantia_caso"."por_excepcion" = (btrim(coalesce("erp"."garantia_caso"."motivo_excepcion", '')) <> '')),
	CONSTRAINT "garantia_caso_envio" CHECK (("erp"."garantia_caso"."enviado_en" IS NULL) = ("erp"."garantia_caso"."enviado_por" IS NULL)
        AND ("erp"."garantia_caso"."enviado_en" IS NULL OR "erp"."garantia_caso"."proveedor_id" IS NOT NULL)
        AND ("erp"."garantia_caso"."estado" NOT IN ('en_proveedor', 'respondido') OR "erp"."garantia_caso"."enviado_en" IS NOT NULL)),
	CONSTRAINT "garantia_caso_respuesta" CHECK (("erp"."garantia_caso"."respuesta" IS NULL) = ("erp"."garantia_caso"."respondido_en" IS NULL)
        AND ("erp"."garantia_caso"."respondido_en" IS NULL) = ("erp"."garantia_caso"."respondido_por" IS NULL)
        AND ("erp"."garantia_caso"."estado" <> 'respondido' OR "erp"."garantia_caso"."respuesta" IS NOT NULL)),
	CONSTRAINT "garantia_caso_reparacion" CHECK (("erp"."garantia_caso"."costo_reparacion" IS NULL) = ("erp"."garantia_caso"."paga_reparacion" IS NULL)
        AND ("erp"."garantia_caso"."costo_reparacion" IS NULL OR "erp"."garantia_caso"."costo_reparacion" > 0)),
	CONSTRAINT "garantia_caso_cierre" CHECK (("erp"."garantia_caso"."estado" = 'cerrado') = ("erp"."garantia_caso"."resolucion" IS NOT NULL AND "erp"."garantia_caso"."cerrado_en" IS NOT NULL AND "erp"."garantia_caso"."cerrado_por" IS NOT NULL)),
	CONSTRAINT "garantia_caso_anulacion" CHECK (("erp"."garantia_caso"."estado" = 'anulado') = ("erp"."garantia_caso"."anulado_en" IS NOT NULL AND "erp"."garantia_caso"."anulado_por" IS NOT NULL
        AND btrim(coalesce("erp"."garantia_caso"."motivo_anulacion", '')) <> '')),
	CONSTRAINT "garantia_caso_nota_segun_resolucion" CHECK (("erp"."garantia_caso"."resolucion" IN ('nota_credito', 'cambio_otro_producto')) =
        ("erp"."garantia_caso"."devolucion_id" IS NOT NULL AND "erp"."garantia_caso"."nota_credito_id" IS NOT NULL)),
	CONSTRAINT "garantia_caso_unidad_segun_resolucion" CHECK (("erp"."garantia_caso"."resolucion" IN ('nota_credito', 'cambio_otro_producto', 'cambio_misma_unidad')) =
        ("erp"."garantia_caso"."unidad_destino" IS NOT NULL AND "erp"."garantia_caso"."unidad_en_garantia_desde" IS NOT NULL)),
	CONSTRAINT "garantia_caso_nota_proveedor" CHECK (("erp"."garantia_caso"."unidad_destino" = 'nota_credito_proveedor') =
        ("erp"."garantia_caso"."nota_proveedor_monto" IS NOT NULL AND btrim(coalesce("erp"."garantia_caso"."nota_proveedor_numero", '')) <> '')
        AND ("erp"."garantia_caso"."nota_proveedor_monto" IS NULL OR "erp"."garantia_caso"."nota_proveedor_monto" > 0)),
	CONSTRAINT "garantia_caso_danado" CHECK (("erp"."garantia_caso"."unidad_destino" = 'danado') = ("erp"."garantia_caso"."ajuste_danado_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."garantia_evento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"caso_id" uuid NOT NULL,
	"accion" text NOT NULL,
	"estado_anterior" text,
	"estado_nuevo" text NOT NULL,
	"detalle" text,
	"usuario_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "garantia_evento_accion" CHECK (accion IN ('recibir', 'enviar', 'responder', 'cerrar', 'anular', 'liquidar_unidad', 'costo')),
	CONSTRAINT "garantia_evento_estados" CHECK (("erp"."garantia_evento"."estado_anterior" IS NULL OR estado_anterior IN ('recibido', 'en_proveedor', 'respondido', 'cerrado', 'anulado'))
        AND estado_nuevo IN ('recibido', 'en_proveedor', 'respondido', 'cerrado', 'anulado'))
);
--> statement-breakpoint
CREATE TABLE "erp"."numero_serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"producto_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"serie" text NOT NULL,
	"estado" text NOT NULL,
	"almacen_id" uuid,
	"venta_linea_id" uuid,
	"origen" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "numero_serie_por_producto" UNIQUE("producto_id","serie"),
	CONSTRAINT "numero_serie_estado_valido" CHECK (estado IN ('en_stock', 'en_transito', 'vendida', 'en_garantia', 'baja', 'devuelta_proveedor')),
	CONSTRAINT "numero_serie_origen_valido" CHECK (origen IN ('inicial', 'compra', 'ajuste', 'reposicion_proveedor')),
	CONSTRAINT "numero_serie_formato" CHECK ("erp"."numero_serie"."serie" ~ '^[A-Z0-9/-]{4,40}$' AND "erp"."numero_serie"."serie" !~ '^-' AND "erp"."numero_serie"."serie" !~ '-$'),
	CONSTRAINT "numero_serie_almacen_segun_estado" CHECK (CASE WHEN "erp"."numero_serie"."estado" IN ('en_stock', 'en_garantia') THEN "erp"."numero_serie"."almacen_id" IS NOT NULL
        WHEN "erp"."numero_serie"."estado" = 'en_transito' THEN true
        ELSE "erp"."numero_serie"."almacen_id" IS NULL END),
	CONSTRAINT "numero_serie_vendida_con_linea" CHECK ("erp"."numero_serie"."estado" <> 'vendida' OR "erp"."numero_serie"."venta_linea_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "erp"."numero_serie_movimiento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero_serie_id" uuid NOT NULL,
	"movimiento_kardex_id" uuid,
	"estado_anterior" text,
	"estado_nuevo" text NOT NULL,
	"almacen_anterior_id" uuid,
	"almacen_nuevo_id" uuid,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "numero_serie_movimiento_estados" CHECK (("erp"."numero_serie_movimiento"."estado_anterior" IS NULL OR estado_anterior IN ('en_stock', 'en_transito', 'vendida', 'en_garantia', 'baja', 'devuelta_proveedor'))
        AND estado_nuevo IN ('en_stock', 'en_transito', 'vendida', 'en_garantia', 'baja', 'devuelta_proveedor')),
	CONSTRAINT "numero_serie_movimiento_sin_kardex_solo_al_nacer" CHECK ("erp"."numero_serie_movimiento"."movimiento_kardex_id" IS NOT NULL OR "erp"."numero_serie_movimiento"."estado_anterior" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "erp"."recepcion_linea_serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"recepcion_linea_id" uuid NOT NULL,
	"serie" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recepcion_linea_serie_unica" UNIQUE("recepcion_linea_id","serie")
);
--> statement-breakpoint
CREATE TABLE "erp"."transferencia_linea_serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transferencia_linea_id" uuid NOT NULL,
	"numero_serie_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transferencia_linea_serie_unica" UNIQUE("transferencia_linea_id","numero_serie_id")
);
--> statement-breakpoint
CREATE TABLE "erp"."venta_linea_serie_pendiente" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"venta_linea_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venta_linea_serie_pendiente_venta_linea_id_unique" UNIQUE("venta_linea_id"),
	CONSTRAINT "venta_linea_serie_pendiente_cantidad" CHECK ("erp"."venta_linea_serie_pendiente"."cantidad" >= 0)
);
--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_signo_segun_tipo";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."almacen" DROP CONSTRAINT "almacen_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."marca" ADD COLUMN "garantia_meses" smallint;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "garantia_meses" smallint;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "garantia_proveedor_meses" smallint;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "garantia_caso_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD COLUMN "serie" text;--> statement-breakpoint
ALTER TABLE "erp"."ajuste_linea_serie" ADD CONSTRAINT "ajuste_linea_serie_ajuste_linea_id_ajuste_linea_id_fk" FOREIGN KEY ("ajuste_linea_id") REFERENCES "erp"."ajuste_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_numero_serie_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_enviado_por_usuario_id_fk" FOREIGN KEY ("enviado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_respondido_por_usuario_id_fk" FOREIGN KEY ("respondido_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_nota_credito_id_comprobante_id_fk" FOREIGN KEY ("nota_credito_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_numero_serie_nueva_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_nueva_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_venta_cambio_id_venta_id_fk" FOREIGN KEY ("venta_cambio_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_cerrado_por_usuario_id_fk" FOREIGN KEY ("cerrado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_ajuste_danado_id_ajuste_inventario_id_fk" FOREIGN KEY ("ajuste_danado_id") REFERENCES "erp"."ajuste_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_numero_serie_repuesta_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_repuesta_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_evento" ADD CONSTRAINT "garantia_evento_caso_id_garantia_caso_id_fk" FOREIGN KEY ("caso_id") REFERENCES "erp"."garantia_caso"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_evento" ADD CONSTRAINT "garantia_evento_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie" ADD CONSTRAINT "numero_serie_producto_id_producto_id_fk" FOREIGN KEY ("producto_id") REFERENCES "erp"."producto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie" ADD CONSTRAINT "numero_serie_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie" ADD CONSTRAINT "numero_serie_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie" ADD CONSTRAINT "numero_serie_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie" ADD CONSTRAINT "numero_serie_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie_movimiento" ADD CONSTRAINT "numero_serie_movimiento_numero_serie_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie_movimiento" ADD CONSTRAINT "numero_serie_movimiento_movimiento_kardex_id_movimiento_kardex_id_fk" FOREIGN KEY ("movimiento_kardex_id") REFERENCES "erp"."movimiento_kardex"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie_movimiento" ADD CONSTRAINT "numero_serie_movimiento_almacen_anterior_id_almacen_id_fk" FOREIGN KEY ("almacen_anterior_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie_movimiento" ADD CONSTRAINT "numero_serie_movimiento_almacen_nuevo_id_almacen_id_fk" FOREIGN KEY ("almacen_nuevo_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."numero_serie_movimiento" ADD CONSTRAINT "numero_serie_movimiento_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea_serie" ADD CONSTRAINT "recepcion_linea_serie_recepcion_linea_id_recepcion_linea_id_fk" FOREIGN KEY ("recepcion_linea_id") REFERENCES "erp"."recepcion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia_linea_serie" ADD CONSTRAINT "transferencia_linea_serie_transferencia_linea_id_transferencia_linea_id_fk" FOREIGN KEY ("transferencia_linea_id") REFERENCES "erp"."transferencia_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."transferencia_linea_serie" ADD CONSTRAINT "transferencia_linea_serie_numero_serie_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea_serie_pendiente" ADD CONSTRAINT "venta_linea_serie_pendiente_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea_serie_pendiente" ADD CONSTRAINT "venta_linea_serie_pendiente_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "garantia_caso_abierto_por_serie" ON "erp"."garantia_caso" USING btree ("numero_serie_id") WHERE "erp"."garantia_caso"."numero_serie_id" IS NOT NULL AND "erp"."garantia_caso"."estado" IN ('recibido', 'en_proveedor', 'respondido');--> statement-breakpoint
CREATE UNIQUE INDEX "garantia_caso_devolucion_unica" ON "erp"."garantia_caso" USING btree ("devolucion_id") WHERE "erp"."garantia_caso"."devolucion_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "garantia_caso_local_estado" ON "erp"."garantia_caso" USING btree ("local_id","estado");--> statement-breakpoint
CREATE INDEX "garantia_caso_venta_linea" ON "erp"."garantia_caso" USING btree ("venta_linea_id");--> statement-breakpoint
CREATE INDEX "garantia_caso_proveedor" ON "erp"."garantia_caso" USING btree ("proveedor_id");--> statement-breakpoint
CREATE INDEX "garantia_caso_sku" ON "erp"."garantia_caso" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "garantia_caso_cliente" ON "erp"."garantia_caso" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "garantia_evento_caso" ON "erp"."garantia_evento" USING btree ("caso_id","fecha");--> statement-breakpoint
CREATE INDEX "numero_serie_sku_almacen" ON "erp"."numero_serie" USING btree ("sku_id","almacen_id","estado");--> statement-breakpoint
CREATE INDEX "numero_serie_venta_linea" ON "erp"."numero_serie" USING btree ("venta_linea_id");--> statement-breakpoint
CREATE INDEX "numero_serie_serie" ON "erp"."numero_serie" USING btree ("serie");--> statement-breakpoint
CREATE INDEX "numero_serie_movimiento_serie" ON "erp"."numero_serie_movimiento" USING btree ("numero_serie_id","fecha");--> statement-breakpoint
CREATE INDEX "numero_serie_movimiento_kardex" ON "erp"."numero_serie_movimiento" USING btree ("movimiento_kardex_id");--> statement-breakpoint
CREATE INDEX "venta_linea_serie_pendiente_almacen" ON "erp"."venta_linea_serie_pendiente" USING btree ("almacen_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_garantia_caso_id_garantia_caso_id_fk" FOREIGN KEY ("garantia_caso_id") REFERENCES "erp"."garantia_caso"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kardex_garantia_caso" ON "erp"."movimiento_kardex" USING btree ("garantia_caso_id");--> statement-breakpoint
CREATE UNIQUE INDEX "toma_lectura_serie_unica" ON "erp"."toma_lectura" USING btree ("toma_id","ronda","serie") WHERE "erp"."toma_lectura"."serie" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "almacen_una_garantia_por_local" ON "erp"."almacen" USING btree ("local_id") WHERE "erp"."almacen"."tipo" = 'garantia';--> statement-breakpoint
ALTER TABLE "erp"."marca" ADD CONSTRAINT "marca_garantia_meses" CHECK ("erp"."marca"."garantia_meses" IS NULL OR "erp"."marca"."garantia_meses" BETWEEN 1 AND 60);--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_garantia_meses" CHECK (("erp"."producto"."garantia_meses" IS NULL OR "erp"."producto"."garantia_meses" BETWEEN 1 AND 60)
        AND ("erp"."producto"."garantia_proveedor_meses" IS NULL OR "erp"."producto"."garantia_proveedor_meses" BETWEEN 1 AND 60));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_garantia_de_su_caso" CHECK (("erp"."movimiento_kardex"."tipo" IN ('ingreso_garantia', 'salida_garantia', 'salida_garantia_proveedor', 'ingreso_garantia_proveedor')) = ("erp"."movimiento_kardex"."garantia_caso_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_tipo_valido" CHECK (tipo IN ('inventario_inicial', 'ingreso_compra', 'salida_venta', 'ingreso_devolucion', 'salida_transferencia', 'ingreso_transferencia', 'ajuste_ingreso', 'ajuste_salida', 'ajuste_costo', 'ingreso_garantia', 'salida_garantia', 'salida_garantia_proveedor', 'ingreso_garantia_proveedor'));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_signo_segun_tipo" CHECK (("erp"."movimiento_kardex"."cantidad" > 0) = ("erp"."movimiento_kardex"."tipo" IN ('inventario_inicial', 'ingreso_compra', 'ingreso_devolucion', 'ingreso_transferencia', 'ajuste_ingreso', 'ingreso_garantia', 'ingreso_garantia_proveedor')));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id", "erp"."movimiento_kardex"."venta_linea_id", "erp"."movimiento_kardex"."devolucion_linea_id", "erp"."movimiento_kardex"."personalizacion_linea_id", "erp"."movimiento_kardex"."importacion_ajuste_id", "erp"."movimiento_kardex"."garantia_caso_id") = 1);--> statement-breakpoint
ALTER TABLE "erp"."toma_lectura" ADD CONSTRAINT "toma_lectura_serie_unidad" CHECK ("erp"."toma_lectura"."serie" IS NULL OR "erp"."toma_lectura"."cantidad" = 1);--> statement-breakpoint
ALTER TABLE "erp"."almacen" ADD CONSTRAINT "almacen_tipo_valido" CHECK (tipo IN ('normal', 'transito', 'personalizacion', 'garantia'));--> statement-breakpoint
-- Garantías y número de serie (garantias.md, secciones 4, 6 y 10).
-- La historia de cada serie, las series de recepciones, ajustes y transferencias y los eventos del
-- caso solo se insertan.
CREATE TRIGGER "numero_serie_movimiento_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."numero_serie_movimiento"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "garantia_evento_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."garantia_evento"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "recepcion_linea_serie_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."recepcion_linea_serie"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "ajuste_linea_serie_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."ajuste_linea_serie"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "transferencia_linea_serie_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."transferencia_linea_serie"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "numero_serie_sin_truncate" BEFORE TRUNCATE ON "erp"."numero_serie"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "numero_serie_movimiento_sin_truncate" BEFORE TRUNCATE ON "erp"."numero_serie_movimiento"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "garantia_caso_sin_truncate" BEFORE TRUNCATE ON "erp"."garantia_caso"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "garantia_evento_sin_truncate" BEFORE TRUNCATE ON "erp"."garantia_evento"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "recepcion_linea_serie_sin_truncate" BEFORE TRUNCATE ON "erp"."recepcion_linea_serie"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "ajuste_linea_serie_sin_truncate" BEFORE TRUNCATE ON "erp"."ajuste_linea_serie"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "transferencia_linea_serie_sin_truncate" BEFORE TRUNCATE ON "erp"."transferencia_linea_serie"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "venta_linea_serie_pendiente_sin_truncate" BEFORE TRUNCATE ON "erp"."venta_linea_serie_pendiente"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Un caso no cambia de venta, línea, unidad ni cantidad. Cerrado, solo cambia lo de la unidad
-- fallada con el proveedor (6.4 y 7: «por caso cerrado... mientras la unidad sigue en el almacén
-- de garantía, en riesgo»); anulado, nada. Va DESPUÉS de la fila (AFTER), como el expediente de
-- importación (0057): la tabla se actualiza y un trigger BEFORE UPDATE la marcaría inmutable.
CREATE FUNCTION "erp"."garantia_caso_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  fijas text[] := ARRAY['id', 'numero', 'local_id', 'venta_id', 'venta_linea_id', 'sku_id',
    'numero_serie_id', 'cantidad', 'created_at', 'created_by'];
  de_la_unidad text[] := ARRAY['unidad_destino', 'nota_proveedor_numero', 'nota_proveedor_monto',
    'ajuste_danado_id', 'numero_serie_repuesta_id', 'proveedor_id', 'venta_cambio_id', 'updated_at'];
  antes jsonb := to_jsonb(OLD);
  despues jsonb := to_jsonb(NEW);
  c text;
BEGIN
  FOREACH c IN ARRAY fijas LOOP
    IF antes -> c IS DISTINCT FROM despues -> c THEN
      RAISE EXCEPTION 'El caso % no cambia de %', OLD.numero, c
        USING ERRCODE = 'check_violation', CONSTRAINT = 'garantia_caso_datos_fijos';
    END IF;
  END LOOP;
  IF OLD.estado = 'anulado'
     OR (OLD.estado = 'cerrado' AND (antes - de_la_unidad) IS DISTINCT FROM (despues - de_la_unidad)) THEN
    RAISE EXCEPTION 'El caso % ya está %: no se edita', OLD.numero, OLD.estado
      USING ERRCODE = 'check_violation', CONSTRAINT = 'garantia_caso_cerrado_no_cambia';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "garantia_caso_validar_cambio" AFTER UPDATE ON "erp"."garantia_caso"
  FOR EACH ROW EXECUTE FUNCTION "erp"."garantia_caso_validar_cambio"();
--> statement-breakpoint
-- GS-42 (2026-12-21): la unidad de una devolución por falla del POS que va al almacén de garantía.
CREATE TABLE "erp"."garantia_unidad" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"local_id" uuid NOT NULL,
	"devolucion_linea_id" uuid NOT NULL,
	"venta_linea_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" numeric(14, 6) NOT NULL,
	"unidad_destino" text DEFAULT 'en_garantia' NOT NULL,
	"unidad_en_garantia_desde" timestamp with time zone NOT NULL,
	"proveedor_id" uuid,
	"nota_proveedor_numero" text,
	"nota_proveedor_monto" numeric(14, 2),
	"ajuste_danado_id" uuid,
	"numero_serie_repuesta_id" uuid,
	"liquidada_en" timestamp with time zone,
	"liquidada_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "garantia_unidad_devolucion_linea_id_unique" UNIQUE("devolucion_linea_id"),
	CONSTRAINT "garantia_unidad_destino" CHECK (unidad_destino IN ('en_garantia', 'repuesta', 'nota_credito_proveedor', 'danado')),
	CONSTRAINT "garantia_unidad_cantidad" CHECK ("erp"."garantia_unidad"."cantidad" >= 1),
	CONSTRAINT "garantia_unidad_costo" CHECK ("erp"."garantia_unidad"."costo_unitario" >= 0),
	CONSTRAINT "garantia_unidad_liquidada" CHECK (("erp"."garantia_unidad"."unidad_destino" = 'en_garantia') = ("erp"."garantia_unidad"."liquidada_en" IS NULL AND "erp"."garantia_unidad"."liquidada_por" IS NULL)),
	CONSTRAINT "garantia_unidad_nota_proveedor" CHECK (("erp"."garantia_unidad"."unidad_destino" = 'nota_credito_proveedor') =
        ("erp"."garantia_unidad"."nota_proveedor_monto" IS NOT NULL AND btrim(coalesce("erp"."garantia_unidad"."nota_proveedor_numero", '')) <> '')
        AND ("erp"."garantia_unidad"."nota_proveedor_monto" IS NULL OR "erp"."garantia_unidad"."nota_proveedor_monto" > 0)),
	CONSTRAINT "garantia_unidad_danado" CHECK (("erp"."garantia_unidad"."unidad_destino" = 'danado') = ("erp"."garantia_unidad"."ajuste_danado_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_garantia_de_su_caso";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "garantia_unidad_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_devolucion_linea_id_devolucion_linea_id_fk" FOREIGN KEY ("devolucion_linea_id") REFERENCES "erp"."devolucion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_ajuste_danado_id_ajuste_inventario_id_fk" FOREIGN KEY ("ajuste_danado_id") REFERENCES "erp"."ajuste_inventario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_numero_serie_repuesta_id_numero_serie_id_fk" FOREIGN KEY ("numero_serie_repuesta_id") REFERENCES "erp"."numero_serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_liquidada_por_usuario_id_fk" FOREIGN KEY ("liquidada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."garantia_unidad" ADD CONSTRAINT "garantia_unidad_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "garantia_unidad_local_destino" ON "erp"."garantia_unidad" USING btree ("local_id","unidad_destino");--> statement-breakpoint
CREATE INDEX "garantia_unidad_venta_linea" ON "erp"."garantia_unidad" USING btree ("venta_linea_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_garantia_unidad_id_garantia_unidad_id_fk" FOREIGN KEY ("garantia_unidad_id") REFERENCES "erp"."garantia_unidad"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kardex_garantia_unidad" ON "erp"."movimiento_kardex" USING btree ("garantia_unidad_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_garantia_de_su_caso" CHECK (("erp"."movimiento_kardex"."tipo" IN ('ingreso_garantia', 'salida_garantia', 'salida_garantia_proveedor', 'ingreso_garantia_proveedor')) = (num_nonnulls("erp"."movimiento_kardex"."garantia_caso_id", "erp"."movimiento_kardex"."garantia_unidad_id") = 1)
        AND ("erp"."movimiento_kardex"."garantia_unidad_id" IS NULL OR "erp"."movimiento_kardex"."tipo" IN ('salida_garantia_proveedor', 'ingreso_garantia_proveedor')));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id", "erp"."movimiento_kardex"."venta_linea_id", "erp"."movimiento_kardex"."devolucion_linea_id", "erp"."movimiento_kardex"."personalizacion_linea_id", "erp"."movimiento_kardex"."importacion_ajuste_id", "erp"."movimiento_kardex"."garantia_caso_id", "erp"."movimiento_kardex"."garantia_unidad_id") = 1);
--> statement-breakpoint
CREATE TRIGGER "garantia_unidad_sin_truncate" BEFORE TRUNCATE ON "erp"."garantia_unidad"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Privilegios de aspire_app (por defecto SELECT, INSERT, UPDATE, 0015): nada se borra.
-- - Lo que solo se inserta.
REVOKE UPDATE, DELETE ON "erp"."numero_serie_movimiento", "erp"."garantia_evento",
  "erp"."recepcion_linea_serie", "erp"."ajuste_linea_serie", "erp"."transferencia_linea_serie"
  FROM aspire_app;
--> statement-breakpoint
-- - La serie: solo cambian su estado, su almacén y su venta (los escribe la función de kardex).
REVOKE UPDATE, DELETE ON "erp"."numero_serie" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado", "almacen_id", "venta_linea_id", "updated_at") ON "erp"."numero_serie" TO aspire_app;
--> statement-breakpoint
-- - Las unidades por asignar de un pedido: solo cambia la cantidad.
REVOKE UPDATE, DELETE ON "erp"."venta_linea_serie_pendiente" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("cantidad", "updated_at") ON "erp"."venta_linea_serie_pendiente" TO aspire_app;
--> statement-breakpoint
REVOKE DELETE ON "erp"."garantia_caso", "erp"."garantia_unidad" FROM aspire_app;
--> statement-breakpoint
-- La API de la tienda no lee series ni casos (datos personales, 11.3); analytics tampoco: leerá una
-- vista sin cliente cuando exista su esquema.
REVOKE ALL ON "erp"."numero_serie", "erp"."numero_serie_movimiento", "erp"."recepcion_linea_serie",
  "erp"."ajuste_linea_serie", "erp"."transferencia_linea_serie", "erp"."venta_linea_serie_pendiente",
  "erp"."garantia_caso", "erp"."garantia_evento", "erp"."garantia_unidad"
  FROM aspire_api, aspire_analytics;
--> statement-breakpoint
-- El almacén de garantía de cada tienda (6.4). Si aún no hay un admin (base nueva), core lo crea
-- al primer uso, como el de personalización.
INSERT INTO "erp"."almacen" ("local_id", "nombre", "tipo", "created_by")
SELECT l.id, 'Garantía', 'garantia', a.id
FROM "erp"."local" l
CROSS JOIN LATERAL (
  SELECT u.id FROM "erp"."usuario" u WHERE u.rol = 'admin' ORDER BY u.created_at LIMIT 1
) a
WHERE l.tipo = 'tienda'
ON CONFLICT DO NOTHING;

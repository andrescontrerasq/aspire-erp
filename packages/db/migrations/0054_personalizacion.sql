CREATE SEQUENCE "erp"."pedido_personalizacion_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."pedido_personalizacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'PZ-' || lpad(nextval('erp.pedido_personalizacion_numero_seq')::text, 6, '0') NOT NULL,
	"local_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"estado" text DEFAULT 'registrado' NOT NULL,
	"fecha_prometida" date NOT NULL,
	"atendio_id" uuid NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"adelanto" numeric(14, 2) NOT NULL,
	"venta_anticipo_id" uuid NOT NULL,
	"taller_id" uuid,
	"enviado_en" timestamp with time zone,
	"costo_sublimado_monto" numeric(14, 2),
	"costo_con_factura" boolean,
	"costo_sublimado" numeric(14, 2),
	"taller_comprobante" text,
	"listo_en" timestamp with time zone,
	"venta_final_id" uuid,
	"entregado_en" timestamp with time zone,
	"nota_credito_id" uuid,
	"cerrado_en" timestamp with time zone,
	"cerrado_por" uuid,
	"motivo_cierre" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "pedido_personalizacion_numero_unique" UNIQUE("numero"),
	CONSTRAINT "pedido_personalizacion_estado_valido" CHECK (estado IN ('registrado', 'en_taller', 'listo', 'entregado', 'cancelado', 'abandonado')),
	CONSTRAINT "pedido_personalizacion_montos" CHECK ("erp"."pedido_personalizacion"."total" > 0 AND "erp"."pedido_personalizacion"."adelanto" > 0 AND "erp"."pedido_personalizacion"."adelanto" <= "erp"."pedido_personalizacion"."total"
        AND "erp"."pedido_personalizacion"."adelanto" * 2 >= "erp"."pedido_personalizacion"."total"),
	CONSTRAINT "pedido_personalizacion_costo" CHECK (("erp"."pedido_personalizacion"."costo_sublimado" IS NULL) = ("erp"."pedido_personalizacion"."costo_sublimado_monto" IS NULL)
        AND ("erp"."pedido_personalizacion"."costo_sublimado" IS NULL) = ("erp"."pedido_personalizacion"."costo_con_factura" IS NULL)
        AND ("erp"."pedido_personalizacion"."costo_sublimado" IS NULL OR ("erp"."pedido_personalizacion"."costo_sublimado" >= 0 AND "erp"."pedido_personalizacion"."costo_sublimado_monto" >= 0))),
	CONSTRAINT "pedido_personalizacion_en_taller" CHECK ("erp"."pedido_personalizacion"."estado" IN ('registrado', 'cancelado')
        OR ("erp"."pedido_personalizacion"."taller_id" IS NOT NULL AND "erp"."pedido_personalizacion"."enviado_en" IS NOT NULL)),
	CONSTRAINT "pedido_personalizacion_listo" CHECK ("erp"."pedido_personalizacion"."estado" NOT IN ('listo', 'entregado', 'abandonado')
        OR ("erp"."pedido_personalizacion"."costo_sublimado" IS NOT NULL AND "erp"."pedido_personalizacion"."listo_en" IS NOT NULL)),
	CONSTRAINT "pedido_personalizacion_entregado" CHECK (("erp"."pedido_personalizacion"."estado" = 'entregado') = ("erp"."pedido_personalizacion"."venta_final_id" IS NOT NULL)
        AND ("erp"."pedido_personalizacion"."estado" = 'entregado') = ("erp"."pedido_personalizacion"."entregado_en" IS NOT NULL)),
	CONSTRAINT "pedido_personalizacion_cierre" CHECK (("erp"."pedido_personalizacion"."estado" IN ('cancelado', 'abandonado')) = ("erp"."pedido_personalizacion"."cerrado_en" IS NOT NULL)
        AND ("erp"."pedido_personalizacion"."cerrado_en" IS NULL) = ("erp"."pedido_personalizacion"."cerrado_por" IS NULL)
        AND ("erp"."pedido_personalizacion"."cerrado_en" IS NULL OR btrim(coalesce("erp"."pedido_personalizacion"."motivo_cierre", '')) <> ''))
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_personalizacion_evento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"accion" text NOT NULL,
	"estado_anterior" text,
	"estado_nuevo" text NOT NULL,
	"motivo" text,
	"usuario_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_personalizacion_evento_accion_valida" CHECK (accion IN ('registrar', 'enviar', 'recibir', 'rehacer', 'entregar', 'cancelar', 'abandonar', 'corregir_costo', 'corregir_detalle'))
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_personalizacion_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"orden" integer NOT NULL,
	"tipo" text NOT NULL,
	"sku_id" uuid,
	"tarifa_id" uuid,
	"descripcion" text,
	"cantidad" integer NOT NULL,
	"precio_lista" numeric(14, 2),
	"origen_precio" text,
	"precio_unitario" numeric(14, 2),
	"descuento" numeric(14, 2) DEFAULT '0' NOT NULL,
	"descuento_motivo" text,
	"descuento_motivo_texto" text,
	"descuento_autorizado_por" uuid,
	"total" numeric(14, 2) NOT NULL,
	"detalle" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_personalizacion_linea_tipo_valido" CHECK (tipo IN ('prenda_stock', 'prenda_cliente', 'servicio')),
	CONSTRAINT "pedido_personalizacion_linea_segun_tipo" CHECK (CASE "erp"."pedido_personalizacion_linea"."tipo"
        WHEN 'prenda_stock' THEN "erp"."pedido_personalizacion_linea"."sku_id" IS NOT NULL AND "erp"."pedido_personalizacion_linea"."tarifa_id" IS NULL
          AND "erp"."pedido_personalizacion_linea"."descripcion" IS NULL AND "erp"."pedido_personalizacion_linea"."precio_unitario" > 0 AND "erp"."pedido_personalizacion_linea"."total" > 0
          AND "erp"."pedido_personalizacion_linea"."precio_lista" > 0 AND "erp"."pedido_personalizacion_linea"."origen_precio" IS NOT NULL
        WHEN 'prenda_cliente' THEN "erp"."pedido_personalizacion_linea"."sku_id" IS NULL AND "erp"."pedido_personalizacion_linea"."tarifa_id" IS NULL
          AND btrim(coalesce("erp"."pedido_personalizacion_linea"."descripcion", '')) <> '' AND "erp"."pedido_personalizacion_linea"."precio_unitario" IS NULL
          AND "erp"."pedido_personalizacion_linea"."precio_lista" IS NULL AND "erp"."pedido_personalizacion_linea"."origen_precio" IS NULL
          AND "erp"."pedido_personalizacion_linea"."total" = 0 AND "erp"."pedido_personalizacion_linea"."descuento" = 0
        ELSE "erp"."pedido_personalizacion_linea"."sku_id" IS NULL AND "erp"."pedido_personalizacion_linea"."tarifa_id" IS NOT NULL AND "erp"."pedido_personalizacion_linea"."descripcion" IS NULL
          AND "erp"."pedido_personalizacion_linea"."precio_unitario" > 0 AND "erp"."pedido_personalizacion_linea"."total" > 0
          AND "erp"."pedido_personalizacion_linea"."precio_lista" > 0 AND "erp"."pedido_personalizacion_linea"."origen_precio" = 'base' END),
	CONSTRAINT "pedido_personalizacion_linea_cantidad" CHECK ("erp"."pedido_personalizacion_linea"."cantidad" BETWEEN 1 AND 9999),
	CONSTRAINT "pedido_personalizacion_linea_origen_valido" CHECK ("erp"."pedido_personalizacion_linea"."origen_precio" IS NULL OR origen_precio IN ('base', 'escala', 'lista_cliente')),
	CONSTRAINT "pedido_personalizacion_linea_descuento" CHECK ("erp"."pedido_personalizacion_linea"."descuento" >= 0 AND ("erp"."pedido_personalizacion_linea"."descuento" > 0) = ("erp"."pedido_personalizacion_linea"."descuento_motivo" IS NOT NULL)),
	CONSTRAINT "pedido_personalizacion_linea_detalle" CHECK ("erp"."pedido_personalizacion_linea"."detalle" IS NULL OR length("erp"."pedido_personalizacion_linea"."detalle") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "erp"."personalizacion_tarifa" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"precio" numeric(14, 2) NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "personalizacion_tarifa_nombre" CHECK (length(btrim("erp"."personalizacion_tarifa"."nombre")) BETWEEN 3 AND 80),
	CONSTRAINT "personalizacion_tarifa_precio" CHECK ("erp"."personalizacion_tarifa"."precio" > 0 AND "erp"."personalizacion_tarifa"."precio" * 10 = trunc("erp"."personalizacion_tarifa"."precio" * 10))
);
--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."almacen" DROP CONSTRAINT "almacen_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."comprobante" DROP CONSTRAINT "comprobante_total_positivo";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_motivo_valido";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_condiciones";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_reembolso_solo_falla";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_servicio_sin_sku";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "personalizacion_linea_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "total_anticipo" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "anticipo_comprobante_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD COLUMN "tipo" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD COLUMN "anticipo_venta_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD COLUMN "total_anticipo" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_atendio_id_usuario_id_fk" FOREIGN KEY ("atendio_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_venta_anticipo_id_venta_id_fk" FOREIGN KEY ("venta_anticipo_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_taller_id_proveedor_id_fk" FOREIGN KEY ("taller_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_venta_final_id_venta_id_fk" FOREIGN KEY ("venta_final_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_nota_credito_id_comprobante_id_fk" FOREIGN KEY ("nota_credito_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_cerrado_por_usuario_id_fk" FOREIGN KEY ("cerrado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion" ADD CONSTRAINT "pedido_personalizacion_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_evento" ADD CONSTRAINT "pedido_personalizacion_evento_pedido_id_pedido_personalizacion_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_personalizacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_evento" ADD CONSTRAINT "pedido_personalizacion_evento_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_linea" ADD CONSTRAINT "pedido_personalizacion_linea_pedido_id_pedido_personalizacion_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_personalizacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_linea" ADD CONSTRAINT "pedido_personalizacion_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_linea" ADD CONSTRAINT "pedido_personalizacion_linea_tarifa_id_personalizacion_tarifa_id_fk" FOREIGN KEY ("tarifa_id") REFERENCES "erp"."personalizacion_tarifa"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_personalizacion_linea" ADD CONSTRAINT "pedido_personalizacion_linea_descuento_autorizado_por_usuario_id_fk" FOREIGN KEY ("descuento_autorizado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."personalizacion_tarifa" ADD CONSTRAINT "personalizacion_tarifa_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pedido_personalizacion_anticipo_unico" ON "erp"."pedido_personalizacion" USING btree ("venta_anticipo_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pedido_personalizacion_final_unica" ON "erp"."pedido_personalizacion" USING btree ("venta_final_id") WHERE "erp"."pedido_personalizacion"."venta_final_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pedido_personalizacion_local_estado" ON "erp"."pedido_personalizacion" USING btree ("local_id","estado");--> statement-breakpoint
CREATE INDEX "pedido_personalizacion_cliente" ON "erp"."pedido_personalizacion" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "pedido_personalizacion_taller" ON "erp"."pedido_personalizacion" USING btree ("taller_id");--> statement-breakpoint
CREATE INDEX "pedido_personalizacion_evento_pedido" ON "erp"."pedido_personalizacion_evento" USING btree ("pedido_id","fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "pedido_personalizacion_linea_orden" ON "erp"."pedido_personalizacion_linea" USING btree ("pedido_id","orden");--> statement-breakpoint
CREATE UNIQUE INDEX "personalizacion_tarifa_nombre_unico" ON "erp"."personalizacion_tarifa" USING btree (lower(btrim("nombre")));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_personalizacion_linea_id_pedido_personalizacion_linea_id_fk" FOREIGN KEY ("personalizacion_linea_id") REFERENCES "erp"."pedido_personalizacion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_anticipo_comprobante_id_comprobante_id_fk" FOREIGN KEY ("anticipo_comprobante_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_anticipo_venta_id_venta_id_fk" FOREIGN KEY ("anticipo_venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kardex_personalizacion_linea" ON "erp"."movimiento_kardex" USING btree ("personalizacion_linea_id");--> statement-breakpoint
CREATE UNIQUE INDEX "almacen_una_personalizacion_por_local" ON "erp"."almacen" USING btree ("local_id") WHERE "erp"."almacen"."tipo" = 'personalizacion';--> statement-breakpoint
CREATE UNIQUE INDEX "venta_un_final_por_anticipo" ON "erp"."venta" USING btree ("anticipo_venta_id") WHERE "erp"."venta"."anticipo_venta_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id", "erp"."movimiento_kardex"."venta_linea_id", "erp"."movimiento_kardex"."devolucion_linea_id", "erp"."movimiento_kardex"."personalizacion_linea_id") = 1);--> statement-breakpoint
ALTER TABLE "erp"."almacen" ADD CONSTRAINT "almacen_tipo_valido" CHECK (tipo IN ('normal', 'transito', 'personalizacion'));--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_total_anticipo" CHECK ("erp"."comprobante"."total_anticipo" >= 0
        AND ("erp"."comprobante"."anticipo_comprobante_id" IS NULL) = ("erp"."comprobante"."total_anticipo" = 0));--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_total_positivo" CHECK ("erp"."comprobante"."total" > 0 OR ("erp"."comprobante"."total" = 0 AND "erp"."comprobante"."total_anticipo" > 0));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_anticipo_reembolsado" CHECK ("erp"."devolucion"."motivo" <> 'anticipo'
        OR ("erp"."devolucion"."reembolso_medio_pago" IS NOT NULL AND "erp"."devolucion"."reembolso_medio_pago" <> 'pasarela'
          AND "erp"."devolucion"."turno_caja_id" IS NOT NULL AND "erp"."devolucion"."tipo" = 'total'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_motivo_valido" CHECK (motivo IN ('cambio', 'falla', 'cancelacion', 'recojo_vencido', 'anticipo'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_condiciones" CHECK ("erp"."devolucion"."condiciones_confirmadas"
        OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion', 'recojo_vencido', 'anticipo'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_reembolso_solo_falla" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR "erp"."devolucion"."reembolso_medio_pago" = 'pasarela'
        OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion', 'recojo_vencido', 'anticipo'));--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_tipo_valido" CHECK (tipo IN ('normal', 'anticipo'));--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_anticipo_valido" CHECK (("erp"."venta"."anticipo_venta_id" IS NULL) = ("erp"."venta"."total_anticipo" = 0)
        AND "erp"."venta"."total_anticipo" >= 0 AND "erp"."venta"."total_anticipo" <= "erp"."venta"."total"
        AND ("erp"."venta"."tipo" = 'normal' OR ("erp"."venta"."anticipo_venta_id" IS NULL AND "erp"."venta"."canal" = 'tienda')));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_tipo_valido" CHECK (tipo IN ('producto', 'servicio', 'anticipo'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_servicio_sin_sku" CHECK (("erp"."venta_linea"."tipo" = 'producto') = ("erp"."venta_linea"."sku_id" IS NOT NULL)
        AND ("erp"."venta_linea"."tipo" <> 'anticipo' OR ("erp"."venta_linea"."costo_unitario" = 0 AND "erp"."venta_linea"."costo_total" = 0
          AND "erp"."venta_linea"."cantidad" = 1)));--> statement-breakpoint
-- El historial del pedido solo se inserta.
CREATE TRIGGER "pedido_personalizacion_evento_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."pedido_personalizacion_evento"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "pedido_personalizacion_evento_sin_truncate" BEFORE TRUNCATE ON "erp"."pedido_personalizacion_evento"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."pedido_personalizacion_evento" FROM aspire_app;
--> statement-breakpoint
-- Un pedido cerrado (entregado, cancelado o abandonado) no cambia; ninguno se borra.
CREATE FUNCTION "erp"."pedido_personalizacion_cerrado_fijo"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.pedido_personalizacion no se borra' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.estado IN ('entregado', 'cancelado', 'abandonado') THEN
    RAISE EXCEPTION 'erp.pedido_personalizacion cerrado no cambia' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pedido_personalizacion_cerrado_fijo" BEFORE UPDATE OR DELETE ON "erp"."pedido_personalizacion"
  FOR EACH ROW EXECUTE FUNCTION "erp"."pedido_personalizacion_cerrado_fijo"();
--> statement-breakpoint
CREATE TRIGGER "pedido_personalizacion_sin_truncate" BEFORE TRUNCATE ON "erp"."pedido_personalizacion"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."pedido_personalizacion" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado", "fecha_prometida", "taller_id", "enviado_en", "costo_sublimado_monto",
  "costo_con_factura", "costo_sublimado", "taller_comprobante", "listo_en", "venta_final_id",
  "entregado_en", "nota_credito_id", "cerrado_en", "cerrado_por", "motivo_cierre", "updated_at")
  ON "erp"."pedido_personalizacion" TO aspire_app;
--> statement-breakpoint
-- Las líneas no cambian después de registrar, salvo el detalle de texto (sección 4).
CREATE FUNCTION "erp"."pedido_personalizacion_linea_solo_detalle"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR (to_jsonb(NEW) - 'detalle') <> (to_jsonb(OLD) - 'detalle')
     OR (SELECT "estado" FROM "erp"."pedido_personalizacion" WHERE "id" = OLD.pedido_id)
          IN ('entregado', 'cancelado', 'abandonado') THEN
    RAISE EXCEPTION 'erp.pedido_personalizacion_linea solo cambia el detalle de un pedido abierto'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pedido_personalizacion_linea_solo_detalle" BEFORE UPDATE OR DELETE ON "erp"."pedido_personalizacion_linea"
  FOR EACH ROW EXECUTE FUNCTION "erp"."pedido_personalizacion_linea_solo_detalle"();
--> statement-breakpoint
CREATE TRIGGER "pedido_personalizacion_linea_sin_truncate" BEFORE TRUNCATE ON "erp"."pedido_personalizacion_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."pedido_personalizacion_linea" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("detalle") ON "erp"."pedido_personalizacion_linea" TO aspire_app;
--> statement-breakpoint
-- Las tarifas se editan y se desactivan; no se borran.
CREATE TRIGGER "personalizacion_tarifa_sin_truncate" BEFORE TRUNCATE ON "erp"."personalizacion_tarifa"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."personalizacion_tarifa" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("nombre", "precio", "activo", "updated_at") ON "erp"."personalizacion_tarifa" TO aspire_app;
--> statement-breakpoint
-- La API de la tienda y analytics no los leen (ADR 0017).
REVOKE ALL ON "erp"."pedido_personalizacion", "erp"."pedido_personalizacion_linea",
  "erp"."pedido_personalizacion_evento", "erp"."personalizacion_tarifa" FROM aspire_api, aspire_analytics;

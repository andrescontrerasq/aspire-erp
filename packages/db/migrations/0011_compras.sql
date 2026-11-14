CREATE SEQUENCE "erp"."orden_compra_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "erp"."recepcion_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."factura_proveedor" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"tipo_documento" char(2) NOT NULL,
	"serie" text NOT NULL,
	"numero" text NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"total_impreso" numeric(14, 2) NOT NULL,
	"percepcion" numeric(14, 2),
	"estado" text DEFAULT 'registrada' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "factura_proveedor_tipo_valido" CHECK (tipo_documento IN ('01', '03')),
	CONSTRAINT "factura_proveedor_estado_valido" CHECK (estado IN ('registrada', 'anulada')),
	CONSTRAINT "factura_proveedor_serie_numero" CHECK ("erp"."factura_proveedor"."serie" ~ '^[A-Z0-9]{1,4}$' AND "erp"."factura_proveedor"."numero" ~ '^[0-9]{1,8}$'),
	CONSTRAINT "factura_proveedor_total" CHECK ("erp"."factura_proveedor"."total" > 0 AND "erp"."factura_proveedor"."total" = "erp"."factura_proveedor"."base_imponible" + "erp"."factura_proveedor"."igv" AND "erp"."factura_proveedor"."total_impreso" > 0),
	CONSTRAINT "factura_proveedor_percepcion" CHECK ("erp"."factura_proveedor"."percepcion" IS NULL OR "erp"."factura_proveedor"."percepcion" >= 0),
	CONSTRAINT "factura_proveedor_vencimiento" CHECK ("erp"."factura_proveedor"."fecha_vencimiento" IS NULL OR "erp"."factura_proveedor"."fecha_vencimiento" >= "erp"."factura_proveedor"."fecha_emision")
);
--> statement-breakpoint
CREATE TABLE "erp"."factura_proveedor_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"factura_proveedor_id" uuid NOT NULL,
	"sku_id" uuid,
	"descripcion" text,
	"cantidad" integer NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "factura_linea_cantidad" CHECK ("erp"."factura_proveedor_linea"."cantidad" > 0),
	CONSTRAINT "factura_linea_afectacion" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "factura_linea_gasto_con_descripcion" CHECK ("erp"."factura_proveedor_linea"."sku_id" IS NOT NULL OR char_length(btrim(coalesce("erp"."factura_proveedor_linea"."descripcion", ''))) > 0),
	CONSTRAINT "factura_linea_montos" CHECK ("erp"."factura_proveedor_linea"."valor_unitario" > 0 AND "erp"."factura_proveedor_linea"."igv" >= 0 AND "erp"."factura_proveedor_linea"."total" = "erp"."factura_proveedor_linea"."base_imponible" + "erp"."factura_proveedor_linea"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."factura_proveedor_recepcion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"factura_proveedor_id" uuid NOT NULL,
	"recepcion_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "factura_recepcion_unica" UNIQUE("factura_proveedor_id","recepcion_id")
);
--> statement-breakpoint
CREATE TABLE "erp"."liberacion_compra" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"orden_compra_id" uuid,
	"recepcion_id" uuid,
	"ronda" integer DEFAULT 0 NOT NULL,
	"nivel" integer NOT NULL,
	"decision" text NOT NULL,
	"motivo" text,
	"usuario_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "liberacion_un_documento" CHECK (num_nonnulls("erp"."liberacion_compra"."orden_compra_id", "erp"."liberacion_compra"."recepcion_id") = 1),
	CONSTRAINT "liberacion_nivel" CHECK ("erp"."liberacion_compra"."nivel" BETWEEN 1 AND 3),
	CONSTRAINT "liberacion_ronda" CHECK ("erp"."liberacion_compra"."ronda" >= 0),
	CONSTRAINT "liberacion_decision_valida" CHECK (decision IN ('liberada', 'rechazada')),
	CONSTRAINT "liberacion_rechazo_con_motivo" CHECK ("erp"."liberacion_compra"."decision" = 'liberada' OR char_length(btrim(coalesce("erp"."liberacion_compra"."motivo", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."orden_compra" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'OC-' || lpad(nextval('erp.orden_compra_numero_seq')::text, 6, '0') NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"almacen_destino_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"con_credito_fiscal" boolean DEFAULT true NOT NULL,
	"niveles_requeridos" integer,
	"ronda" integer DEFAULT 0 NOT NULL,
	"observacion" text,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "orden_compra_numero_unique" UNIQUE("numero"),
	CONSTRAINT "orden_compra_estado_valido" CHECK (estado IN ('borrador', 'por_liberar', 'rechazada', 'emitida', 'recibida_parcial', 'recibida', 'cerrada', 'anulada')),
	CONSTRAINT "orden_compra_niveles" CHECK ("erp"."orden_compra"."niveles_requeridos" IS NULL OR "erp"."orden_compra"."niveles_requeridos" BETWEEN 1 AND 3),
	CONSTRAINT "orden_compra_niveles_segun_estado" CHECK ("erp"."orden_compra"."estado" IN ('borrador', 'anulada') OR "erp"."orden_compra"."niveles_requeridos" IS NOT NULL),
	CONSTRAINT "orden_compra_ronda" CHECK ("erp"."orden_compra"."ronda" >= 0),
	CONSTRAINT "orden_compra_total" CHECK ("erp"."orden_compra"."total" > 0 AND "erp"."orden_compra"."total" = "erp"."orden_compra"."base_imponible" + "erp"."orden_compra"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."orden_compra_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"orden_compra_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"cantidad_recibida" integer DEFAULT 0 NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orden_compra_linea_sku" UNIQUE("orden_compra_id","sku_id"),
	CONSTRAINT "orden_compra_linea_cantidad" CHECK ("erp"."orden_compra_linea"."cantidad" > 0),
	CONSTRAINT "orden_compra_linea_recibida" CHECK ("erp"."orden_compra_linea"."cantidad_recibida" BETWEEN 0 AND "erp"."orden_compra_linea"."cantidad"),
	CONSTRAINT "orden_compra_linea_afectacion" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "orden_compra_linea_montos" CHECK ("erp"."orden_compra_linea"."valor_unitario" > 0 AND "erp"."orden_compra_linea"."igv" >= 0 AND "erp"."orden_compra_linea"."total" = "erp"."orden_compra_linea"."base_imponible" + "erp"."orden_compra_linea"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."politica_liberacion_compra" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nivel" integer NOT NULL,
	"monto_hasta" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "politica_liberacion_compra_nivel_unique" UNIQUE("nivel"),
	CONSTRAINT "politica_liberacion_nivel" CHECK ("erp"."politica_liberacion_compra"."nivel" IN (1, 2)),
	CONSTRAINT "politica_liberacion_monto" CHECK ("erp"."politica_liberacion_compra"."monto_hasta" > 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."proveedor" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo_documento" char(1) DEFAULT '6' NOT NULL,
	"numero_documento" text NOT NULL,
	"razon_social" text NOT NULL,
	"contacto" text,
	"telefono" text,
	"email" text,
	"direccion" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "proveedor_documento" UNIQUE("tipo_documento","numero_documento"),
	CONSTRAINT "proveedor_tipo_documento_valido" CHECK (tipo_documento IN ('6')),
	CONSTRAINT "proveedor_ruc_formato" CHECK ("erp"."proveedor"."numero_documento" ~ '^[0-9]{11}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."recepcion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'RC-' || lpad(nextval('erp.recepcion_numero_seq')::text, 6, '0') NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"orden_compra_id" uuid,
	"almacen_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"estado" text NOT NULL,
	"con_credito_fiscal" boolean NOT NULL,
	"niveles_requeridos" integer,
	"ingresada_en" timestamp with time zone,
	"guia_proveedor" text,
	"observacion" text,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "recepcion_numero_unique" UNIQUE("numero"),
	CONSTRAINT "recepcion_estado_valido" CHECK (estado IN ('por_liberar', 'liberada', 'rechazada')),
	CONSTRAINT "recepcion_niveles" CHECK ("erp"."recepcion"."niveles_requeridos" IS NULL OR "erp"."recepcion"."niveles_requeridos" BETWEEN 1 AND 3),
	CONSTRAINT "recepcion_niveles_segun_orden" CHECK (("erp"."recepcion"."orden_compra_id" IS NULL) = ("erp"."recepcion"."niveles_requeridos" IS NOT NULL)),
	CONSTRAINT "recepcion_con_orden_liberada" CHECK ("erp"."recepcion"."orden_compra_id" IS NULL OR "erp"."recepcion"."estado" = 'liberada'),
	CONSTRAINT "recepcion_ingresada_segun_estado" CHECK (("erp"."recepcion"."estado" = 'liberada') = ("erp"."recepcion"."ingresada_en" IS NOT NULL)),
	CONSTRAINT "recepcion_total" CHECK ("erp"."recepcion"."total" > 0 AND "erp"."recepcion"."total" = "erp"."recepcion"."base_imponible" + "erp"."recepcion"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."recepcion_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"recepcion_id" uuid NOT NULL,
	"orden_compra_linea_id" uuid,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"costo_unitario" numeric(14, 6) NOT NULL,
	"costo_origen" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recepcion_linea_sku" UNIQUE("recepcion_id","sku_id"),
	CONSTRAINT "recepcion_linea_cantidad" CHECK ("erp"."recepcion_linea"."cantidad" > 0),
	CONSTRAINT "recepcion_linea_afectacion" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "recepcion_linea_costo_origen" CHECK (costo_origen IN ('orden', 'manual')),
	CONSTRAINT "recepcion_linea_origen_segun_orden" CHECK (("erp"."recepcion_linea"."costo_origen" = 'orden') = ("erp"."recepcion_linea"."orden_compra_linea_id" IS NOT NULL)),
	CONSTRAINT "recepcion_linea_montos" CHECK ("erp"."recepcion_linea"."valor_unitario" > 0 AND "erp"."recepcion_linea"."costo_unitario" > 0 AND "erp"."recepcion_linea"."igv" >= 0 AND "erp"."recepcion_linea"."total" = "erp"."recepcion_linea"."base_imponible" + "erp"."recepcion_linea"."igv")
);
--> statement-breakpoint
ALTER TABLE "auditoria"."registro" DROP CONSTRAINT "registro_accion_valida";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "recepcion_linea_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor" ADD CONSTRAINT "factura_proveedor_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor" ADD CONSTRAINT "factura_proveedor_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor_linea" ADD CONSTRAINT "factura_proveedor_linea_factura_proveedor_id_factura_proveedor_id_fk" FOREIGN KEY ("factura_proveedor_id") REFERENCES "erp"."factura_proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor_linea" ADD CONSTRAINT "factura_proveedor_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor_recepcion" ADD CONSTRAINT "factura_proveedor_recepcion_factura_proveedor_id_factura_proveedor_id_fk" FOREIGN KEY ("factura_proveedor_id") REFERENCES "erp"."factura_proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."factura_proveedor_recepcion" ADD CONSTRAINT "factura_proveedor_recepcion_recepcion_id_recepcion_id_fk" FOREIGN KEY ("recepcion_id") REFERENCES "erp"."recepcion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD CONSTRAINT "liberacion_compra_orden_compra_id_orden_compra_id_fk" FOREIGN KEY ("orden_compra_id") REFERENCES "erp"."orden_compra"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD CONSTRAINT "liberacion_compra_recepcion_id_recepcion_id_fk" FOREIGN KEY ("recepcion_id") REFERENCES "erp"."recepcion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."liberacion_compra" ADD CONSTRAINT "liberacion_compra_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."orden_compra" ADD CONSTRAINT "orden_compra_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."orden_compra" ADD CONSTRAINT "orden_compra_almacen_destino_id_almacen_id_fk" FOREIGN KEY ("almacen_destino_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."orden_compra" ADD CONSTRAINT "orden_compra_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."orden_compra_linea" ADD CONSTRAINT "orden_compra_linea_orden_compra_id_orden_compra_id_fk" FOREIGN KEY ("orden_compra_id") REFERENCES "erp"."orden_compra"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."orden_compra_linea" ADD CONSTRAINT "orden_compra_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."proveedor" ADD CONSTRAINT "proveedor_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_proveedor_id_proveedor_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "erp"."proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_orden_compra_id_orden_compra_id_fk" FOREIGN KEY ("orden_compra_id") REFERENCES "erp"."orden_compra"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion" ADD CONSTRAINT "recepcion_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_recepcion_id_recepcion_id_fk" FOREIGN KEY ("recepcion_id") REFERENCES "erp"."recepcion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_orden_compra_linea_id_orden_compra_linea_id_fk" FOREIGN KEY ("orden_compra_linea_id") REFERENCES "erp"."orden_compra_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."recepcion_linea" ADD CONSTRAINT "recepcion_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "factura_proveedor_documento" ON "erp"."factura_proveedor" USING btree ("proveedor_id","tipo_documento","serie","numero") WHERE "erp"."factura_proveedor"."estado" = 'registrada';--> statement-breakpoint
CREATE INDEX "factura_proveedor_fecha" ON "erp"."factura_proveedor" USING btree ("fecha_emision");--> statement-breakpoint
CREATE INDEX "factura_linea_factura" ON "erp"."factura_proveedor_linea" USING btree ("factura_proveedor_id");--> statement-breakpoint
CREATE INDEX "factura_recepcion_recepcion" ON "erp"."factura_proveedor_recepcion" USING btree ("recepcion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_orden_nivel" ON "erp"."liberacion_compra" USING btree ("orden_compra_id","ronda","nivel") WHERE "erp"."liberacion_compra"."orden_compra_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_orden_usuario" ON "erp"."liberacion_compra" USING btree ("orden_compra_id","ronda","usuario_id") WHERE "erp"."liberacion_compra"."orden_compra_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_recepcion_nivel" ON "erp"."liberacion_compra" USING btree ("recepcion_id","ronda","nivel") WHERE "erp"."liberacion_compra"."recepcion_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "liberacion_recepcion_usuario" ON "erp"."liberacion_compra" USING btree ("recepcion_id","ronda","usuario_id") WHERE "erp"."liberacion_compra"."recepcion_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "orden_compra_estado" ON "erp"."orden_compra" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "orden_compra_proveedor" ON "erp"."orden_compra" USING btree ("proveedor_id");--> statement-breakpoint
CREATE INDEX "recepcion_estado" ON "erp"."recepcion" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "recepcion_orden" ON "erp"."recepcion" USING btree ("orden_compra_id");--> statement-breakpoint
CREATE INDEX "recepcion_proveedor" ON "erp"."recepcion" USING btree ("proveedor_id");--> statement-breakpoint
CREATE INDEX "recepcion_linea_orden_linea" ON "erp"."recepcion_linea" USING btree ("orden_compra_linea_id");--> statement-breakpoint
CREATE INDEX "recepcion_linea_sku_idx" ON "erp"."recepcion_linea" USING btree ("sku_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_recepcion_linea_id_recepcion_linea_id_fk" FOREIGN KEY ("recepcion_linea_id") REFERENCES "erp"."recepcion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kardex_recepcion_linea" ON "erp"."movimiento_kardex" USING btree ("recepcion_linea_id");--> statement-breakpoint
ALTER TABLE "auditoria"."registro" ADD CONSTRAINT "registro_accion_valida" CHECK (accion IN ('crear', 'modificar', 'desactivar', 'reactivar', 'aprobar', 'anular', 'ingresar', 'salir', 'ingreso_fallido', 'bloquear', 'liberar', 'rechazar', 'cerrar'));--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id") = 1);--> statement-breakpoint
-- Las liberaciones solo se insertan (docs/modulos/compras.md, secciones 5 y 12): retirar una
-- orden a borrador no las borra, sube la ronda de la orden.
CREATE TRIGGER "liberacion_compra_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."liberacion_compra"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "liberacion_compra_sin_truncate"
  BEFORE TRUNCATE ON "erp"."liberacion_compra"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Separación de funciones también en la base: quien registró la compra no la libera ni la
-- rechaza. Además, la liberación debe ser de la ronda vigente del documento.
CREATE FUNCTION "erp"."liberacion_compra_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  creador uuid;
  ronda_vigente integer;
BEGIN
  IF NEW.orden_compra_id IS NOT NULL THEN
    SELECT created_by, ronda INTO creador, ronda_vigente
      FROM "erp"."orden_compra" WHERE id = NEW.orden_compra_id FOR SHARE;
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
CREATE TRIGGER "liberacion_compra_validar"
  BEFORE INSERT ON "erp"."liberacion_compra"
  FOR EACH ROW EXECUTE FUNCTION "erp"."liberacion_compra_validar"();

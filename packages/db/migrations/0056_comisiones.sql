CREATE TABLE "erp"."comision_ajuste" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"mes" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"motivo" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "comision_ajuste_mes" CHECK (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "comision_ajuste_monto" CHECK ("erp"."comision_ajuste"."monto" <> 0),
	CONSTRAINT "comision_ajuste_motivo" CHECK (length(btrim("erp"."comision_ajuste"."motivo")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "erp"."comision_cierre" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"mes" text NOT NULL,
	"esquema_id" uuid NOT NULL,
	"cerrado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"cerrado_por" uuid NOT NULL,
	CONSTRAINT "comision_cierre_mes" UNIQUE("mes"),
	CONSTRAINT "comision_cierre_mes_valido" CHECK (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "erp"."comision_cierre_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cierre_id" uuid NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"comisionable" numeric(14, 2) NOT NULL,
	"liquidacion" numeric(14, 2) NOT NULL,
	"devoluciones" numeric(14, 2) NOT NULL,
	"devoluciones_liquidacion" numeric(14, 2) NOT NULL,
	"venta_neta" numeric(14, 2) NOT NULL,
	"meta" numeric(14, 2),
	"cumplimiento" numeric(9, 2),
	"tasa" numeric(7, 4) NOT NULL,
	"comision" numeric(14, 2) NOT NULL,
	"ajustes" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	CONSTRAINT "comision_cierre_linea_unica" UNIQUE("cierre_id","trabajador_id"),
	CONSTRAINT "comision_cierre_linea_comision" CHECK ("erp"."comision_cierre_linea"."comision" >= 0),
	CONSTRAINT "comision_cierre_linea_total" CHECK ("erp"."comision_cierre_linea"."total" = "erp"."comision_cierre_linea"."comision" + "erp"."comision_cierre_linea"."ajustes"),
	CONSTRAINT "comision_cierre_linea_neta" CHECK ("erp"."comision_cierre_linea"."venta_neta" = "erp"."comision_cierre_linea"."comisionable" - "erp"."comision_cierre_linea"."devoluciones")
);
--> statement-breakpoint
CREATE TABLE "erp"."comision_esquema" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"vigente_desde" date NOT NULL,
	"tasa_base" numeric(7, 4) NOT NULL,
	"factor_liquidacion" numeric(5, 4) NOT NULL,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "comision_esquema_dia_1" CHECK (extract(day from "erp"."comision_esquema"."vigente_desde") = 1),
	CONSTRAINT "comision_esquema_tasa" CHECK ("erp"."comision_esquema"."tasa_base" BETWEEN 0 AND 100),
	CONSTRAINT "comision_esquema_factor" CHECK ("erp"."comision_esquema"."factor_liquidacion" BETWEEN 0 AND 1),
	CONSTRAINT "comision_esquema_anulado" CHECK (("erp"."comision_esquema"."anulado_en" IS NULL) = ("erp"."comision_esquema"."anulado_por" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."comision_meta" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"mes" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"motivo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	CONSTRAINT "comision_meta_unica" UNIQUE("trabajador_id","mes"),
	CONSTRAINT "comision_meta_mes" CHECK (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "comision_meta_monto" CHECK ("erp"."comision_meta"."monto" > 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."comision_tramo" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"esquema_id" uuid NOT NULL,
	"orden" integer NOT NULL,
	"desde_cumplimiento" numeric(7, 2) NOT NULL,
	"tasa" numeric(7, 4) NOT NULL,
	CONSTRAINT "comision_tramo_orden" UNIQUE("esquema_id","orden"),
	CONSTRAINT "comision_tramo_orden_valido" CHECK ("erp"."comision_tramo"."orden" BETWEEN 1 AND 3),
	CONSTRAINT "comision_tramo_desde" CHECK ("erp"."comision_tramo"."desde_cumplimiento" > 0),
	CONSTRAINT "comision_tramo_tasa" CHECK ("erp"."comision_tramo"."tasa" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "erp"."trabajador" ADD COLUMN "comisiona" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comision_ajuste" ADD CONSTRAINT "comision_ajuste_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_ajuste" ADD CONSTRAINT "comision_ajuste_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_cierre" ADD CONSTRAINT "comision_cierre_esquema_id_comision_esquema_id_fk" FOREIGN KEY ("esquema_id") REFERENCES "erp"."comision_esquema"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_cierre" ADD CONSTRAINT "comision_cierre_cerrado_por_usuario_id_fk" FOREIGN KEY ("cerrado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_cierre_linea" ADD CONSTRAINT "comision_cierre_linea_cierre_id_comision_cierre_id_fk" FOREIGN KEY ("cierre_id") REFERENCES "erp"."comision_cierre"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_cierre_linea" ADD CONSTRAINT "comision_cierre_linea_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_esquema" ADD CONSTRAINT "comision_esquema_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_esquema" ADD CONSTRAINT "comision_esquema_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_meta" ADD CONSTRAINT "comision_meta_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_meta" ADD CONSTRAINT "comision_meta_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_meta" ADD CONSTRAINT "comision_meta_updated_by_usuario_id_fk" FOREIGN KEY ("updated_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comision_tramo" ADD CONSTRAINT "comision_tramo_esquema_id_comision_esquema_id_fk" FOREIGN KEY ("esquema_id") REFERENCES "erp"."comision_esquema"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comision_ajuste_mes_idx" ON "erp"."comision_ajuste" USING btree ("mes");--> statement-breakpoint
CREATE UNIQUE INDEX "comision_esquema_vigente_unico" ON "erp"."comision_esquema" USING btree ("vigente_desde") WHERE "erp"."comision_esquema"."anulado_en" IS NULL;--> statement-breakpoint
-- Comisiones (comisiones.md, sección 7): el cierre, sus líneas, los tramos y los ajustes no se
-- editan ni se borran; el esquema solo se anula una vez (reusa la función de la 0055).
CREATE TRIGGER "comision_esquema_solo_anular" BEFORE UPDATE OR DELETE ON "erp"."comision_esquema"
  FOR EACH ROW EXECUTE FUNCTION "erp"."personal_solo_anular"();
--> statement-breakpoint
CREATE TRIGGER "comision_tramo_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."comision_tramo"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_ajuste_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."comision_ajuste"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_cierre_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."comision_cierre"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_cierre_linea_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."comision_cierre_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_esquema_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_esquema"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_tramo_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_tramo"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_meta_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_meta"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_ajuste_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_ajuste"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_cierre_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_cierre"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comision_cierre_linea_sin_truncate" BEFORE TRUNCATE ON "erp"."comision_cierre_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "erp"."comision_esquema", "erp"."comision_tramo", "erp"."comision_meta",
  "erp"."comision_ajuste", "erp"."comision_cierre", "erp"."comision_cierre_linea" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("anulado_en", "anulado_por") ON "erp"."comision_esquema" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("monto", "motivo", "updated_at", "updated_by") ON "erp"."comision_meta" TO aspire_app;
--> statement-breakpoint
-- La ficha gana la columna nueva: la app la cambia por columna (0055).
GRANT UPDATE ("comisiona") ON "erp"."trabajador" TO aspire_app;
--> statement-breakpoint
-- Lo que gana cada persona no lo leen la API de la tienda ni analytics.
REVOKE ALL ON "erp"."comision_esquema", "erp"."comision_tramo", "erp"."comision_meta",
  "erp"."comision_ajuste", "erp"."comision_cierre", "erp"."comision_cierre_linea"
  FROM aspire_api, aspire_analytics;

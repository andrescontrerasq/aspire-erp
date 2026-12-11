CREATE TABLE "erp"."tarifa_envio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"zona_id" uuid NOT NULL,
	"tarifa" numeric(14, 2) NOT NULL,
	"envio_gratis_desde" numeric(14, 2),
	"dias_min" integer NOT NULL,
	"dias_max" integer NOT NULL,
	"vigente_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"vigente_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "tarifa_envio_monto_valido" CHECK ("erp"."tarifa_envio"."tarifa" >= 0 AND "erp"."tarifa_envio"."tarifa" * 10 = trunc("erp"."tarifa_envio"."tarifa" * 10)),
	CONSTRAINT "tarifa_envio_gratis_positivo" CHECK ("erp"."tarifa_envio"."envio_gratis_desde" IS NULL OR "erp"."tarifa_envio"."envio_gratis_desde" > 0),
	CONSTRAINT "tarifa_envio_plazo_valido" CHECK ("erp"."tarifa_envio"."dias_min" >= 1 AND "erp"."tarifa_envio"."dias_min" <= "erp"."tarifa_envio"."dias_max" AND "erp"."tarifa_envio"."dias_max" <= 30),
	CONSTRAINT "tarifa_envio_vigencia_ordenada" CHECK ("erp"."tarifa_envio"."vigente_hasta" IS NULL OR "erp"."tarifa_envio"."vigente_desde" < "erp"."tarifa_envio"."vigente_hasta")
);
--> statement-breakpoint
CREATE TABLE "erp"."zona_envio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "zona_envio_tipo_valido" CHECK (tipo IN ('lima_callao', 'provincias')),
	CONSTRAINT "zona_envio_nombre_no_vacio" CHECK (btrim("erp"."zona_envio"."nombre") <> '')
);
--> statement-breakpoint
CREATE TABLE "erp"."zona_envio_destino" (
	"codigo" text PRIMARY KEY NOT NULL,
	"zona_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "zona_envio_destino_formato" CHECK ("erp"."zona_envio_destino"."codigo" ~ '^([0-9]{2}|[0-9]{6}|LIMA_PROV)$')
);
--> statement-breakpoint
ALTER TABLE "erp"."tarifa_envio" ADD CONSTRAINT "tarifa_envio_zona_id_zona_envio_id_fk" FOREIGN KEY ("zona_id") REFERENCES "erp"."zona_envio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."tarifa_envio" ADD CONSTRAINT "tarifa_envio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."zona_envio" ADD CONSTRAINT "zona_envio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."zona_envio_destino" ADD CONSTRAINT "zona_envio_destino_zona_id_zona_envio_id_fk" FOREIGN KEY ("zona_id") REFERENCES "erp"."zona_envio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."zona_envio_destino" ADD CONSTRAINT "zona_envio_destino_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tarifa_envio_una_vigente" ON "erp"."tarifa_envio" USING btree ("zona_id") WHERE "erp"."tarifa_envio"."vigente_hasta" IS NULL;--> statement-breakpoint
CREATE INDEX "tarifa_envio_zona_desde" ON "erp"."tarifa_envio" USING btree ("zona_id","vigente_desde");--> statement-breakpoint
CREATE UNIQUE INDEX "zona_envio_nombre_unico" ON "erp"."zona_envio" USING btree (lower("nombre"));--> statement-breakpoint
CREATE INDEX "zona_envio_destino_zona" ON "erp"."zona_envio_destino" USING btree ("zona_id");--> statement-breakpoint
-- Una tarifa nunca se edita ni se borra (envios.md, sección 3, regla 4): solo se cierra una vez.
CREATE FUNCTION "erp"."tarifa_envio_solo_cerrar"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.tarifa_envio no se borra: se cierra con vigente_hasta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.vigente_hasta IS NOT NULL THEN
    RAISE EXCEPTION 'erp.tarifa_envio ya cerrada: no se modifica'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.vigente_hasta IS NULL
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.zona_id IS DISTINCT FROM OLD.zona_id
     OR NEW.tarifa IS DISTINCT FROM OLD.tarifa
     OR NEW.envio_gratis_desde IS DISTINCT FROM OLD.envio_gratis_desde
     OR NEW.dias_min IS DISTINCT FROM OLD.dias_min
     OR NEW.dias_max IS DISTINCT FROM OLD.dias_max
     OR NEW.vigente_desde IS DISTINCT FROM OLD.vigente_desde
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'erp.tarifa_envio solo admite cerrarse (vigente_hasta); para cambiarla se crea otra'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tarifa_envio_solo_cerrar"
  BEFORE UPDATE OR DELETE ON "erp"."tarifa_envio"
  FOR EACH ROW EXECUTE FUNCTION "erp"."tarifa_envio_solo_cerrar"();
--> statement-breakpoint
CREATE TRIGGER "tarifa_envio_sin_truncate"
  BEFORE TRUNCATE ON "erp"."tarifa_envio"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015). De la tarifa
-- solo cierra (vigente_hasta); un destino se puede quitar de su zona (DELETE, auditado en core).
REVOKE UPDATE ON "erp"."tarifa_envio" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("vigente_hasta") ON "erp"."tarifa_envio" TO aspire_app;
--> statement-breakpoint
GRANT DELETE ON "erp"."zona_envio_destino" TO aspire_app;
--> statement-breakpoint
-- aspire_api (POST /v1/envio/cotizacion): lee el tarifario, sin quién lo creó.
GRANT SELECT ("id", "nombre", "tipo", "activa") ON "erp"."zona_envio" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("codigo", "zona_id") ON "erp"."zona_envio_destino" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "zona_id", "tarifa", "envio_gratis_desde", "dias_min", "dias_max",
  "vigente_desde", "vigente_hasta") ON "erp"."tarifa_envio" TO aspire_api;

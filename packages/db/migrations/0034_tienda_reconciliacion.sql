-- Informe de la reconciliación nocturna de la tienda (docs/modulos/tienda.md, sección 8.1; entrega
-- 1.6). Llega por `POST /v1/reconciliacion` (rol aspire_api) y lo leen y marcan como visto `admin` y
-- `operaciones` en el ERP. Suma el índice parcial de los eventos `fallido` del aviso de la 1.3.
CREATE TABLE "erp"."reconciliacion_web" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"fecha" date NOT NULL,
	"corrio_en" timestamp with time zone NOT NULL,
	"dif_producto" integer NOT NULL,
	"dif_precio" integer NOT NULL,
	"dif_disponibilidad" integer NOT NULL,
	"dif_tarifa_envio" integer NOT NULL,
	"token_id" uuid NOT NULL,
	"visto_en" timestamp with time zone,
	"visto_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliacion_web_corrida_unica" UNIQUE("fecha","corrio_en"),
	CONSTRAINT "reconciliacion_web_conteos_no_negativos" CHECK ("erp"."reconciliacion_web"."dif_producto" >= 0 AND "erp"."reconciliacion_web"."dif_precio" >= 0 AND "erp"."reconciliacion_web"."dif_disponibilidad" >= 0 AND "erp"."reconciliacion_web"."dif_tarifa_envio" >= 0),
	CONSTRAINT "reconciliacion_web_visto_coherente" CHECK (("erp"."reconciliacion_web"."visto_en" IS NULL) = ("erp"."reconciliacion_web"."visto_por" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."reconciliacion_web" ADD CONSTRAINT "reconciliacion_web_token_id_token_servicio_id_fk" FOREIGN KEY ("token_id") REFERENCES "erp"."token_servicio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."reconciliacion_web" ADD CONSTRAINT "reconciliacion_web_visto_por_usuario_id_fk" FOREIGN KEY ("visto_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reconciliacion_web_token" ON "erp"."reconciliacion_web" USING btree ("token_id");--> statement-breakpoint
CREATE INDEX "reconciliacion_web_visto_por" ON "erp"."reconciliacion_web" USING btree ("visto_por");--> statement-breakpoint
CREATE INDEX "reconciliacion_web_sin_ver" ON "erp"."reconciliacion_web" USING btree ("fecha") WHERE "erp"."reconciliacion_web"."visto_en" IS NULL;--> statement-breakpoint
CREATE INDEX "outbox_fallidos" ON "erp"."outbox" USING btree ("tipo","entidad_id") WHERE "erp"."outbox"."estado" = 'fallido';
--> statement-breakpoint
-- Un informe no se borra ni cambia: solo se marca como visto, una vez.
CREATE FUNCTION "erp"."reconciliacion_web_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.reconciliacion_web no se borra'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.corrio_en IS DISTINCT FROM OLD.corrio_en
     OR NEW.dif_producto IS DISTINCT FROM OLD.dif_producto
     OR NEW.dif_precio IS DISTINCT FROM OLD.dif_precio
     OR NEW.dif_disponibilidad IS DISTINCT FROM OLD.dif_disponibilidad
     OR NEW.dif_tarifa_envio IS DISTINCT FROM OLD.dif_tarifa_envio
     OR NEW.token_id IS DISTINCT FROM OLD.token_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'erp.reconciliacion_web: un informe no se modifica; solo se marca como visto'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.visto_en IS NOT NULL AND (NEW.visto_en IS DISTINCT FROM OLD.visto_en
     OR NEW.visto_por IS DISTINCT FROM OLD.visto_por) THEN
    RAISE EXCEPTION 'erp.reconciliacion_web: el informe ya se marcó como visto'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "reconciliacion_web_validar_cambio"
BEFORE UPDATE OR DELETE ON "erp"."reconciliacion_web"
FOR EACH ROW EXECUTE FUNCTION "erp"."reconciliacion_web_validar_cambio"();
--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (migración 0015); de
-- UPDATE, solo las dos columnas de «visto».
REVOKE UPDATE ON "erp"."reconciliacion_web" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("visto_en", "visto_por") ON "erp"."reconciliacion_web" TO aspire_app;
--> statement-breakpoint
-- aspire_api (POST /v1/reconciliacion): inserta el informe y lee lo justo para reconocer un
-- reintento. Nunca quién lo vio.
GRANT INSERT ("fecha", "corrio_en", "dif_producto", "dif_precio", "dif_disponibilidad",
  "dif_tarifa_envio", "token_id") ON "erp"."reconciliacion_web" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "fecha", "corrio_en", "dif_producto", "dif_precio", "dif_disponibilidad",
  "dif_tarifa_envio") ON "erp"."reconciliacion_web" TO aspire_api;

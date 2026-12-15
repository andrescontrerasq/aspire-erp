CREATE TABLE "erp"."cliente_contacto" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"local_id" uuid,
	"segmento" text NOT NULL,
	"resultado" text NOT NULL,
	"nota" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cliente_contacto_segmento_valido" CHECK (segmento IN ('nuevo', 'dormido', 'en_riesgo', 'frecuente', 'ocasional', 'sin_compras')),
	CONSTRAINT "cliente_contacto_resultado_valido" CHECK (resultado IN ('escrito', 'respondio', 'no_interesa', 'numero_equivocado', 'no_contactar')),
	CONSTRAINT "cliente_contacto_nota" CHECK ("erp"."cliente_contacto"."nota" IS NULL OR (btrim("erp"."cliente_contacto"."nota") <> '' AND length("erp"."cliente_contacto"."nota") <= 300))
);
--> statement-breakpoint
CREATE TABLE "erp"."crm_parametro" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nuevo_dias" integer NOT NULL,
	"dormido_min_compras" integer NOT NULL,
	"dormido_dias" integer NOT NULL,
	"riesgo_desde_dias" integer NOT NULL,
	"riesgo_min_compras" integer NOT NULL,
	"frecuente_min_compras" integer NOT NULL,
	"ventana_dias" integer NOT NULL,
	"contacto_pausa_dias" integer NOT NULL,
	"plantilla_en_riesgo" text NOT NULL,
	"plantilla_dormido" text NOT NULL,
	"plantilla_nuevo" text NOT NULL,
	"plantilla_general" text NOT NULL,
	"vigente_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"vigente_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "crm_parametro_enteros_positivos" CHECK ("erp"."crm_parametro"."nuevo_dias" > 0 AND "erp"."crm_parametro"."dormido_min_compras" > 0 AND "erp"."crm_parametro"."dormido_dias" > 0
        AND "erp"."crm_parametro"."riesgo_desde_dias" > 0 AND "erp"."crm_parametro"."riesgo_min_compras" >= 2 AND "erp"."crm_parametro"."frecuente_min_compras" >= 2
        AND "erp"."crm_parametro"."ventana_dias" > 0 AND "erp"."crm_parametro"."contacto_pausa_dias" > 0),
	CONSTRAINT "crm_parametro_dias_ordenados" CHECK ("erp"."crm_parametro"."nuevo_dias" < "erp"."crm_parametro"."riesgo_desde_dias" AND "erp"."crm_parametro"."riesgo_desde_dias" < "erp"."crm_parametro"."dormido_dias"
        AND "erp"."crm_parametro"."dormido_dias" <= "erp"."crm_parametro"."ventana_dias"),
	CONSTRAINT "crm_parametro_plantillas" CHECK (btrim("erp"."crm_parametro"."plantilla_en_riesgo") <> '' AND btrim("erp"."crm_parametro"."plantilla_dormido") <> ''
        AND btrim("erp"."crm_parametro"."plantilla_nuevo") <> '' AND btrim("erp"."crm_parametro"."plantilla_general") <> ''
        AND length("erp"."crm_parametro"."plantilla_en_riesgo") <= 1000 AND length("erp"."crm_parametro"."plantilla_dormido") <= 1000
        AND length("erp"."crm_parametro"."plantilla_nuevo") <= 1000 AND length("erp"."crm_parametro"."plantilla_general") <= 1000),
	CONSTRAINT "crm_parametro_vigencia_ordenada" CHECK ("erp"."crm_parametro"."vigente_hasta" IS NULL OR "erp"."crm_parametro"."vigente_desde" < "erp"."crm_parametro"."vigente_hasta")
);
--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "telefono_equivocado" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto" ADD CONSTRAINT "cliente_contacto_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto" ADD CONSTRAINT "cliente_contacto_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto" ADD CONSTRAINT "cliente_contacto_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_parametro" ADD CONSTRAINT "crm_parametro_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_contacto_cliente_fecha" ON "erp"."cliente_contacto" USING btree ("cliente_id","created_at");--> statement-breakpoint
CREATE INDEX "cliente_contacto_usuario_idx" ON "erp"."cliente_contacto" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "cliente_contacto_local_idx" ON "erp"."cliente_contacto" USING btree ("local_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_parametro_uno_vigente" ON "erp"."crm_parametro" USING btree ((true)) WHERE "erp"."crm_parametro"."vigente_hasta" IS NULL;--> statement-breakpoint
CREATE INDEX "crm_parametro_desde" ON "erp"."crm_parametro" USING btree ("vigente_desde");--> statement-breakpoint
CREATE INDEX "crm_parametro_created_by_idx" ON "erp"."crm_parametro" USING btree ("created_by");--> statement-breakpoint
-- Un contacto solo se inserta (crm.md, regla 24): ni el trigger ni los permisos dejan cambiarlo.
CREATE TRIGGER "cliente_contacto_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."cliente_contacto"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "cliente_contacto_sin_truncate"
  BEFORE TRUNCATE ON "erp"."cliente_contacto"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Los parámetros nunca se editan ni se borran (regla 17): solo se cierran una vez.
CREATE FUNCTION "erp"."crm_parametro_solo_cerrar"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.crm_parametro no se borra: se cierra con vigente_hasta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.vigente_hasta IS NOT NULL THEN
    RAISE EXCEPTION 'erp.crm_parametro ya cerrado: no se modifica'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.vigente_hasta IS NULL
     OR (to_jsonb(NEW) - 'vigente_hasta') IS DISTINCT FROM (to_jsonb(OLD) - 'vigente_hasta') THEN
    RAISE EXCEPTION 'erp.crm_parametro solo admite cerrarse (vigente_hasta); para cambiarlo se crea otro'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "crm_parametro_solo_cerrar"
  BEFORE UPDATE OR DELETE ON "erp"."crm_parametro"
  FOR EACH ROW EXECUTE FUNCTION "erp"."crm_parametro_solo_cerrar"();
--> statement-breakpoint
CREATE TRIGGER "crm_parametro_sin_truncate"
  BEFORE TRUNCATE ON "erp"."crm_parametro"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015). Del contacto
-- solo inserta; del parámetro solo cierra (vigente_hasta). La API de la tienda y analytics no los
-- leen (ADR 0017): el REVOKE lo deja escrito.
REVOKE UPDATE ON "erp"."cliente_contacto" FROM aspire_app;
--> statement-breakpoint
REVOKE UPDATE ON "erp"."crm_parametro" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("vigente_hasta") ON "erp"."crm_parametro" TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON "erp"."cliente_contacto", "erp"."crm_parametro" FROM aspire_api, aspire_analytics;

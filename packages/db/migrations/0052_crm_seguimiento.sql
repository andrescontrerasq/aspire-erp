CREATE TABLE "erp"."crm_campana" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"filtros" jsonb NOT NULL,
	"plantilla" text NOT NULL,
	"canal" text DEFAULT 'whatsapp_manual' NOT NULL,
	"roles" text[] NOT NULL,
	"vence_el" date NOT NULL,
	"puntos_regalo" integer,
	"valor_punto" numeric(14, 6),
	"ventana_dias" integer DEFAULT 30 NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"lanzada_en" timestamp with time zone,
	"lanzada_por" uuid,
	"cerrada_en" timestamp with time zone,
	"resultado" jsonb,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_campana_nombre" CHECK (length(btrim("erp"."crm_campana"."nombre")) BETWEEN 3 AND 80),
	CONSTRAINT "crm_campana_plantilla" CHECK (btrim("erp"."crm_campana"."plantilla") <> '' AND length("erp"."crm_campana"."plantilla") <= 1000),
	CONSTRAINT "crm_campana_canal_valido" CHECK (canal IN ('whatsapp_manual')),
	CONSTRAINT "crm_campana_estado_valido" CHECK (estado IN ('borrador', 'lanzada', 'cerrada')),
	CONSTRAINT "crm_campana_roles" CHECK (cardinality("erp"."crm_campana"."roles") > 0 AND "erp"."crm_campana"."roles" <@ ARRAY['encargada','vendedora','ventas_online']::text[]),
	CONSTRAINT "crm_campana_ventana" CHECK ("erp"."crm_campana"."ventana_dias" BETWEEN 7 AND 90),
	CONSTRAINT "crm_campana_regalo" CHECK ("erp"."crm_campana"."puntos_regalo" IS NULL OR "erp"."crm_campana"."puntos_regalo" BETWEEN 1 AND 10000),
	CONSTRAINT "crm_campana_lanzada" CHECK (("erp"."crm_campana"."estado" = 'borrador') = ("erp"."crm_campana"."lanzada_en" IS NULL)
        AND ("erp"."crm_campana"."lanzada_en" IS NULL) = ("erp"."crm_campana"."lanzada_por" IS NULL)
        AND ("erp"."crm_campana"."estado" = 'cerrada') = ("erp"."crm_campana"."cerrada_en" IS NOT NULL)
        AND ("erp"."crm_campana"."puntos_regalo" IS NULL OR "erp"."crm_campana"."estado" = 'borrador' OR "erp"."crm_campana"."valor_punto" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."crm_campana_cliente" (
	"campana_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"grupo" text NOT NULL,
	"segmento" text NOT NULL,
	CONSTRAINT "crm_campana_cliente_campana_id_cliente_id_pk" PRIMARY KEY("campana_id","cliente_id"),
	CONSTRAINT "crm_campana_cliente_grupo_valido" CHECK (grupo IN ('objetivo', 'control')),
	CONSTRAINT "crm_campana_cliente_segmento_valido" CHECK (segmento IN ('nuevo', 'dormido', 'en_riesgo', 'frecuente', 'ocasional', 'sin_compras'))
);
--> statement-breakpoint
CREATE TABLE "erp"."crm_recordatorio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"categorias" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"marcas" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"mes_desde" integer NOT NULL,
	"mes_hasta" integer NOT NULL,
	"aviso_dia" integer NOT NULL,
	"aviso_mes" integer NOT NULL,
	"dias_para_hacer" integer DEFAULT 14 NOT NULL,
	"roles" text[] NOT NULL,
	"local_id" uuid,
	"plantilla" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_recordatorio_nombre" CHECK (length(btrim("erp"."crm_recordatorio"."nombre")) BETWEEN 3 AND 80),
	CONSTRAINT "crm_recordatorio_que_compraron" CHECK (cardinality("erp"."crm_recordatorio"."categorias") + cardinality("erp"."crm_recordatorio"."marcas") > 0),
	CONSTRAINT "crm_recordatorio_fechas" CHECK ("erp"."crm_recordatorio"."mes_desde" BETWEEN 1 AND 12 AND "erp"."crm_recordatorio"."mes_hasta" BETWEEN 1 AND 12
        AND "erp"."crm_recordatorio"."aviso_mes" BETWEEN 1 AND 12 AND "erp"."crm_recordatorio"."aviso_dia" BETWEEN 1 AND 31
        AND "erp"."crm_recordatorio"."dias_para_hacer" BETWEEN 1 AND 90),
	CONSTRAINT "crm_recordatorio_roles" CHECK (cardinality("erp"."crm_recordatorio"."roles") > 0 AND "erp"."crm_recordatorio"."roles" <@ ARRAY['encargada','vendedora','ventas_online']::text[]),
	CONSTRAINT "crm_recordatorio_plantilla" CHECK (btrim("erp"."crm_recordatorio"."plantilla") <> '' AND length("erp"."crm_recordatorio"."plantilla") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "erp"."crm_recordatorio_corrida" (
	"recordatorio_id" uuid NOT NULL,
	"anio" integer NOT NULL,
	"corrida_en" timestamp with time zone DEFAULT now() NOT NULL,
	"tareas" integer NOT NULL,
	CONSTRAINT "crm_recordatorio_corrida_recordatorio_id_anio_pk" PRIMARY KEY("recordatorio_id","anio"),
	CONSTRAINT "crm_recordatorio_corrida_tareas" CHECK ("erp"."crm_recordatorio_corrida"."tareas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."crm_tarea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"asignada_a" uuid,
	"local_id" uuid,
	"origen" text NOT NULL,
	"recordatorio_id" uuid,
	"recordatorio_anio" integer,
	"campana_id" uuid,
	"motivo" text NOT NULL,
	"mensaje" text,
	"vence_el" date NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"contacto_id" uuid,
	"motivo_descarte" text,
	"cerrada_por" uuid,
	"cerrada_en" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_tarea_origen_valido" CHECK (origen IN ('manual', 'recordatorio', 'campana')),
	CONSTRAINT "crm_tarea_estado_valido" CHECK (estado IN ('pendiente', 'hecha', 'descartada')),
	CONSTRAINT "crm_tarea_motivo" CHECK (length(btrim("erp"."crm_tarea"."motivo")) BETWEEN 5 AND 200),
	CONSTRAINT "crm_tarea_origen_con_referencia" CHECK (CASE "erp"."crm_tarea"."origen"
        WHEN 'manual' THEN "erp"."crm_tarea"."recordatorio_id" IS NULL AND "erp"."crm_tarea"."campana_id" IS NULL AND "erp"."crm_tarea"."created_by" IS NOT NULL
        WHEN 'recordatorio' THEN "erp"."crm_tarea"."recordatorio_id" IS NOT NULL AND "erp"."crm_tarea"."recordatorio_anio" IS NOT NULL AND "erp"."crm_tarea"."campana_id" IS NULL
        ELSE "erp"."crm_tarea"."campana_id" IS NOT NULL AND "erp"."crm_tarea"."recordatorio_id" IS NULL END),
	CONSTRAINT "crm_tarea_cierre" CHECK (CASE "erp"."crm_tarea"."estado"
        WHEN 'pendiente' THEN "erp"."crm_tarea"."cerrada_en" IS NULL AND "erp"."crm_tarea"."contacto_id" IS NULL AND "erp"."crm_tarea"."motivo_descarte" IS NULL
        WHEN 'hecha' THEN "erp"."crm_tarea"."cerrada_en" IS NOT NULL AND "erp"."crm_tarea"."contacto_id" IS NOT NULL AND "erp"."crm_tarea"."motivo_descarte" IS NULL
        ELSE "erp"."crm_tarea"."cerrada_en" IS NOT NULL AND "erp"."crm_tarea"."contacto_id" IS NULL
          AND length(btrim("erp"."crm_tarea"."motivo_descarte")) BETWEEN 5 AND 200 END),
	CONSTRAINT "crm_tarea_mensaje" CHECK ("erp"."crm_tarea"."mensaje" IS NULL OR (btrim("erp"."crm_tarea"."mensaje") <> '' AND length("erp"."crm_tarea"."mensaje") <= 1200))
);
--> statement-breakpoint
ALTER TABLE "erp"."crm_parametro" DROP CONSTRAINT "crm_parametro_enteros_positivos";--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" DROP CONSTRAINT "puntos_movimiento_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" DROP CONSTRAINT "puntos_movimiento_signo";--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" DROP CONSTRAINT "puntos_movimiento_referencias";--> statement-breakpoint
ALTER TABLE "erp"."crm_parametro" ADD COLUMN "puntos_regalo_max" integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD COLUMN "campana_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."crm_campana" ADD CONSTRAINT "crm_campana_lanzada_por_usuario_id_fk" FOREIGN KEY ("lanzada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_campana" ADD CONSTRAINT "crm_campana_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_campana_cliente" ADD CONSTRAINT "crm_campana_cliente_campana_id_crm_campana_id_fk" FOREIGN KEY ("campana_id") REFERENCES "erp"."crm_campana"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_campana_cliente" ADD CONSTRAINT "crm_campana_cliente_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_recordatorio" ADD CONSTRAINT "crm_recordatorio_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_recordatorio" ADD CONSTRAINT "crm_recordatorio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_recordatorio_corrida" ADD CONSTRAINT "crm_recordatorio_corrida_recordatorio_id_crm_recordatorio_id_fk" FOREIGN KEY ("recordatorio_id") REFERENCES "erp"."crm_recordatorio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_asignada_a_usuario_id_fk" FOREIGN KEY ("asignada_a") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_recordatorio_id_crm_recordatorio_id_fk" FOREIGN KEY ("recordatorio_id") REFERENCES "erp"."crm_recordatorio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_campana_id_crm_campana_id_fk" FOREIGN KEY ("campana_id") REFERENCES "erp"."crm_campana"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_contacto_id_cliente_contacto_id_fk" FOREIGN KEY ("contacto_id") REFERENCES "erp"."cliente_contacto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_cerrada_por_usuario_id_fk" FOREIGN KEY ("cerrada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."crm_tarea" ADD CONSTRAINT "crm_tarea_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_campana_estado" ON "erp"."crm_campana" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "crm_campana_lanzada_por_idx" ON "erp"."crm_campana" USING btree ("lanzada_por");--> statement-breakpoint
CREATE INDEX "crm_campana_created_by_idx" ON "erp"."crm_campana" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "crm_campana_cliente_cliente" ON "erp"."crm_campana_cliente" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "crm_recordatorio_local_idx" ON "erp"."crm_recordatorio" USING btree ("local_id");--> statement-breakpoint
CREATE INDEX "crm_recordatorio_created_by_idx" ON "erp"."crm_recordatorio" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_tarea_una_por_campana" ON "erp"."crm_tarea" USING btree ("cliente_id","campana_id") WHERE "erp"."crm_tarea"."campana_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_tarea_una_por_recordatorio" ON "erp"."crm_tarea" USING btree ("cliente_id","recordatorio_id","recordatorio_anio") WHERE "erp"."crm_tarea"."recordatorio_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "crm_tarea_asignada" ON "erp"."crm_tarea" USING btree ("asignada_a","estado","vence_el");--> statement-breakpoint
CREATE INDEX "crm_tarea_cliente" ON "erp"."crm_tarea" USING btree ("cliente_id","estado");--> statement-breakpoint
CREATE INDEX "crm_tarea_local" ON "erp"."crm_tarea" USING btree ("local_id","estado");--> statement-breakpoint
CREATE INDEX "crm_tarea_contacto_idx" ON "erp"."crm_tarea" USING btree ("contacto_id");--> statement-breakpoint
CREATE INDEX "crm_tarea_campana_idx" ON "erp"."crm_tarea" USING btree ("campana_id");--> statement-breakpoint
CREATE INDEX "crm_tarea_recordatorio_idx" ON "erp"."crm_tarea" USING btree ("recordatorio_id");--> statement-breakpoint
CREATE INDEX "crm_tarea_cerrada_por_idx" ON "erp"."crm_tarea" USING btree ("cerrada_por");--> statement-breakpoint
CREATE INDEX "crm_tarea_created_by_idx" ON "erp"."crm_tarea" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_campana_id_crm_campana_id_fk" FOREIGN KEY ("campana_id") REFERENCES "erp"."crm_campana"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_movimiento_regalo_una_vez" ON "erp"."puntos_movimiento" USING btree ("cuenta_id","campana_id") WHERE "erp"."puntos_movimiento"."tipo" = 'regalo';--> statement-breakpoint
ALTER TABLE "erp"."crm_parametro" ADD CONSTRAINT "crm_parametro_enteros_positivos" CHECK ("erp"."crm_parametro"."nuevo_dias" > 0 AND "erp"."crm_parametro"."dormido_min_compras" > 0 AND "erp"."crm_parametro"."dormido_dias" > 0
        AND "erp"."crm_parametro"."riesgo_desde_dias" > 0 AND "erp"."crm_parametro"."riesgo_min_compras" >= 2 AND "erp"."crm_parametro"."frecuente_min_compras" >= 2
        AND "erp"."crm_parametro"."ventana_dias" > 0 AND "erp"."crm_parametro"."contacto_pausa_dias" > 0
        AND "erp"."crm_parametro"."puntos_regalo_max" BETWEEN 1 AND 10000);--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_tipo_valido" CHECK (tipo IN ('gana', 'revierte', 'canjea', 'devuelve_canje', 'vence', 'ajuste', 'retiro', 'regalo'));--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_signo" CHECK (CASE "erp"."puntos_movimiento"."tipo"
        WHEN 'gana' THEN "erp"."puntos_movimiento"."puntos" > 0
        WHEN 'devuelve_canje' THEN "erp"."puntos_movimiento"."puntos" > 0
        WHEN 'regalo' THEN "erp"."puntos_movimiento"."puntos" > 0
        WHEN 'ajuste' THEN "erp"."puntos_movimiento"."puntos" <> 0
        ELSE "erp"."puntos_movimiento"."puntos" < 0 END);--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_referencias" CHECK (CASE "erp"."puntos_movimiento"."tipo"
        WHEN 'gana' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL
        WHEN 'canjea' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL AND "erp"."puntos_movimiento"."canje_id" IS NOT NULL
        WHEN 'revierte' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL
        WHEN 'devuelve_canje' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL AND "erp"."puntos_movimiento"."canje_id" IS NOT NULL
        WHEN 'regalo' THEN "erp"."puntos_movimiento"."campana_id" IS NOT NULL
        ELSE "erp"."puntos_movimiento"."campana_id" IS NULL END);--> statement-breakpoint
-- Seguimiento y campañas del CRM (crm.md, sección 13; aprobada el 2026-12-16).
-- Audiencia de campañas y corridas de recordatorios: solo se insertan.
CREATE TRIGGER "crm_campana_cliente_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."crm_campana_cliente"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "crm_campana_cliente_sin_truncate" BEFORE TRUNCATE ON "erp"."crm_campana_cliente"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "crm_recordatorio_corrida_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."crm_recordatorio_corrida"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "crm_recordatorio_corrida_sin_truncate" BEFORE TRUNCATE ON "erp"."crm_recordatorio_corrida"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."crm_campana_cliente", "erp"."crm_recordatorio_corrida" FROM aspire_app;
--> statement-breakpoint
-- La tarea (S4 a S7): solo cambia mientras está pendiente (cerrar, descartar o reasignar) y nunca
-- cambia su origen, motivo ni fecha límite. El cliente cambia solo en la fusión (S28).
CREATE FUNCTION "erp"."crm_tarea_solo_pendiente"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.crm_tarea no se borra' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'erp.crm_tarea cerrada no cambia' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "crm_tarea_solo_pendiente" BEFORE UPDATE OR DELETE ON "erp"."crm_tarea"
  FOR EACH ROW EXECUTE FUNCTION "erp"."crm_tarea_solo_pendiente"();
--> statement-breakpoint
CREATE TRIGGER "crm_tarea_sin_truncate" BEFORE TRUNCATE ON "erp"."crm_tarea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."crm_tarea" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("cliente_id", "asignada_a", "estado", "contacto_id", "motivo_descarte", "cerrada_por", "cerrada_en", "updated_at")
  ON "erp"."crm_tarea" TO aspire_app;
--> statement-breakpoint
-- La campaña (S15): el borrador se edita o se elimina; lanzada solo se cierra con su resultado.
CREATE FUNCTION "erp"."crm_campana_solo_borrador"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.estado <> 'borrador' THEN
      RAISE EXCEPTION 'erp.crm_campana lanzada no se borra' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.estado = 'borrador' THEN
    RETURN NEW;
  END IF;
  IF OLD.estado = 'lanzada' AND NEW.estado = 'cerrada'
     AND (to_jsonb(NEW) - ARRAY['estado', 'cerrada_en', 'resultado', 'updated_at'])
       = (to_jsonb(OLD) - ARRAY['estado', 'cerrada_en', 'resultado', 'updated_at']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'erp.crm_campana lanzada solo se cierra' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "crm_campana_solo_borrador" BEFORE UPDATE OR DELETE ON "erp"."crm_campana"
  FOR EACH ROW EXECUTE FUNCTION "erp"."crm_campana_solo_borrador"();
--> statement-breakpoint
CREATE TRIGGER "crm_campana_sin_truncate" BEFORE TRUNCATE ON "erp"."crm_campana"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."crm_campana" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("nombre", "filtros", "plantilla", "roles", "vence_el", "puntos_regalo", "valor_punto",
  "ventana_dias", "estado", "lanzada_en", "lanzada_por", "cerrada_en", "resultado", "updated_at")
  ON "erp"."crm_campana" TO aspire_app;
--> statement-breakpoint
GRANT DELETE ON "erp"."crm_campana" TO aspire_app;
--> statement-breakpoint
-- Recordatorios: se editan y se desactivan, no se borran (S13). La app no tiene DELETE.
CREATE TRIGGER "crm_recordatorio_sin_truncate" BEFORE TRUNCATE ON "erp"."crm_recordatorio"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- La API de la tienda y analytics no los leen (ADR 0017).
REVOKE ALL ON "erp"."crm_tarea", "erp"."crm_recordatorio", "erp"."crm_recordatorio_corrida",
  "erp"."crm_campana", "erp"."crm_campana_cliente" FROM aspire_api, aspire_analytics;

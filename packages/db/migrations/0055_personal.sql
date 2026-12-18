CREATE TABLE "erp"."asistencia_excepcion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"dia" date NOT NULL,
	"tipo" text NOT NULL,
	"local_id" uuid,
	"entrada" time,
	"salida" time,
	"refrigerio_minutos" integer,
	"nota" text,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "asistencia_excepcion_tipo_valido" CHECK (tipo IN ('descanso', 'turno', 'vacaciones', 'licencia_con_goce', 'licencia_sin_goce', 'licencia_salud', 'feriado_no_laborable')),
	CONSTRAINT "asistencia_excepcion_turno" CHECK (("erp"."asistencia_excepcion"."tipo" = 'turno') = ("erp"."asistencia_excepcion"."local_id" IS NOT NULL)
        AND ("erp"."asistencia_excepcion"."tipo" = 'turno') = ("erp"."asistencia_excepcion"."entrada" IS NOT NULL)
        AND ("erp"."asistencia_excepcion"."tipo" = 'turno') = ("erp"."asistencia_excepcion"."salida" IS NOT NULL)
        AND ("erp"."asistencia_excepcion"."tipo" = 'turno') = ("erp"."asistencia_excepcion"."refrigerio_minutos" IS NOT NULL)
        AND ("erp"."asistencia_excepcion"."tipo" <> 'turno' OR ("erp"."asistencia_excepcion"."salida" > "erp"."asistencia_excepcion"."entrada" AND "erp"."asistencia_excepcion"."refrigerio_minutos" >= 0
          AND "erp"."asistencia_excepcion"."refrigerio_minutos" * interval '1 minute' < "erp"."asistencia_excepcion"."salida" - "erp"."asistencia_excepcion"."entrada"))),
	CONSTRAINT "asistencia_excepcion_nota" CHECK ("erp"."asistencia_excepcion"."nota" IS NULL OR length("erp"."asistencia_excepcion"."nota") <= 200),
	CONSTRAINT "asistencia_excepcion_anulada" CHECK (("erp"."asistencia_excepcion"."anulado_en" IS NULL) = ("erp"."asistencia_excepcion"."anulado_por" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."asistencia_extra" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"dia" date NOT NULL,
	"autorizada" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decidida_por" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp"."feriado" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"dia" date NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "feriado_nombre" CHECK (length(btrim("erp"."feriado"."nombre")) BETWEEN 3 AND 80)
);
--> statement-breakpoint
CREATE TABLE "erp"."horario" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"vigente_desde" date NOT NULL,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "horario_anulado" CHECK (("erp"."horario"."anulado_en" IS NULL) = ("erp"."horario"."anulado_por" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."horario_dia" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"horario_id" uuid NOT NULL,
	"dia_semana" integer NOT NULL,
	"local_id" uuid NOT NULL,
	"entrada" time NOT NULL,
	"salida" time NOT NULL,
	"refrigerio_minutos" integer NOT NULL,
	CONSTRAINT "horario_dia_semana" CHECK ("erp"."horario_dia"."dia_semana" BETWEEN 1 AND 7),
	CONSTRAINT "horario_dia_horas" CHECK ("erp"."horario_dia"."salida" > "erp"."horario_dia"."entrada" AND "erp"."horario_dia"."refrigerio_minutos" >= 0
        AND "erp"."horario_dia"."refrigerio_minutos" * interval '1 minute' < "erp"."horario_dia"."salida" - "erp"."horario_dia"."entrada")
);
--> statement-breakpoint
CREATE TABLE "erp"."marca_asistencia" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"hora" timestamp with time zone DEFAULT now() NOT NULL,
	"local_id" uuid NOT NULL,
	"origen" text NOT NULL,
	"equipo_caja_id" uuid,
	"corregida_por" uuid,
	"motivo" text,
	"anulada_en" timestamp with time zone,
	"anulada_por" uuid,
	"motivo_anulacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marca_asistencia_tipo_valido" CHECK (tipo IN ('entrada', 'salida')),
	CONSTRAINT "marca_asistencia_origen_valido" CHECK (origen IN ('equipo', 'correccion')),
	CONSTRAINT "marca_asistencia_segun_origen" CHECK (CASE "erp"."marca_asistencia"."origen"
        WHEN 'equipo' THEN "erp"."marca_asistencia"."equipo_caja_id" IS NOT NULL AND "erp"."marca_asistencia"."corregida_por" IS NULL
          AND "erp"."marca_asistencia"."motivo" IS NULL
        ELSE "erp"."marca_asistencia"."equipo_caja_id" IS NULL AND "erp"."marca_asistencia"."corregida_por" IS NOT NULL
          AND btrim(coalesce("erp"."marca_asistencia"."motivo", '')) <> '' END),
	CONSTRAINT "marca_asistencia_anulada" CHECK (("erp"."marca_asistencia"."anulada_en" IS NULL) = ("erp"."marca_asistencia"."anulada_por" IS NULL)
        AND ("erp"."marca_asistencia"."anulada_en" IS NULL) = ("erp"."marca_asistencia"."motivo_anulacion" IS NULL)
        AND ("erp"."marca_asistencia"."motivo_anulacion" IS NULL OR btrim("erp"."marca_asistencia"."motivo_anulacion") <> '')),
	CONSTRAINT "marca_asistencia_textos" CHECK (("erp"."marca_asistencia"."motivo" IS NULL OR length("erp"."marca_asistencia"."motivo") <= 200)
        AND ("erp"."marca_asistencia"."motivo_anulacion" IS NULL OR length("erp"."marca_asistencia"."motivo_anulacion") <= 200))
);
--> statement-breakpoint
CREATE TABLE "erp"."trabajador" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombres" text NOT NULL,
	"tipo_documento" text NOT NULL,
	"numero_documento" text NOT NULL,
	"telefono" text,
	"emergencia_nombre" text,
	"emergencia_telefono" text,
	"cargo" text NOT NULL,
	"local_id" uuid NOT NULL,
	"vinculo" text NOT NULL,
	"jornada_semanal_horas" integer DEFAULT 48 NOT NULL,
	"fecha_ingreso" date NOT NULL,
	"fecha_cese" date,
	"motivo_cese" text,
	"usuario_id" uuid,
	"pin_asistencia_hash" text,
	"debe_cambiar_pin" boolean DEFAULT true NOT NULL,
	"intentos_fallidos" integer DEFAULT 0 NOT NULL,
	"bloqueado_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "trabajador_documento_valido" CHECK (tipo_documento IN ('1', '4')),
	CONSTRAINT "trabajador_numero_documento" CHECK (CASE "erp"."trabajador"."tipo_documento" WHEN '1' THEN "erp"."trabajador"."numero_documento" ~ '^[0-9]{8}$'
        ELSE "erp"."trabajador"."numero_documento" ~ '^[A-Z0-9]{8,12}$' END),
	CONSTRAINT "trabajador_nombres" CHECK (length(btrim("erp"."trabajador"."nombres")) BETWEEN 3 AND 120),
	CONSTRAINT "trabajador_cargo" CHECK (length(btrim("erp"."trabajador"."cargo")) BETWEEN 2 AND 60),
	CONSTRAINT "trabajador_vinculo_valido" CHECK (vinculo IN ('planilla', 'temporal', 'practicas', 'honorarios')),
	CONSTRAINT "trabajador_jornada" CHECK ("erp"."trabajador"."jornada_semanal_horas" BETWEEN 1 AND 48),
	CONSTRAINT "trabajador_cese" CHECK (("erp"."trabajador"."fecha_cese" IS NULL) = ("erp"."trabajador"."motivo_cese" IS NULL)
        AND ("erp"."trabajador"."fecha_cese" IS NULL OR "erp"."trabajador"."fecha_cese" >= "erp"."trabajador"."fecha_ingreso")),
	CONSTRAINT "trabajador_intentos" CHECK ("erp"."trabajador"."intentos_fallidos" >= 0),
	CONSTRAINT "trabajador_telefonos" CHECK (("erp"."trabajador"."telefono" IS NULL OR "erp"."trabajador"."telefono" ~ '^[0-9+ ]{6,20}$')
        AND ("erp"."trabajador"."emergencia_telefono" IS NULL OR "erp"."trabajador"."emergencia_telefono" ~ '^[0-9+ ]{6,20}$'))
);
--> statement-breakpoint
ALTER TABLE "erp"."asistencia_excepcion" ADD CONSTRAINT "asistencia_excepcion_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."asistencia_excepcion" ADD CONSTRAINT "asistencia_excepcion_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."asistencia_excepcion" ADD CONSTRAINT "asistencia_excepcion_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."asistencia_excepcion" ADD CONSTRAINT "asistencia_excepcion_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."asistencia_extra" ADD CONSTRAINT "asistencia_extra_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."asistencia_extra" ADD CONSTRAINT "asistencia_extra_decidida_por_usuario_id_fk" FOREIGN KEY ("decidida_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."feriado" ADD CONSTRAINT "feriado_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."horario" ADD CONSTRAINT "horario_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."horario" ADD CONSTRAINT "horario_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."horario" ADD CONSTRAINT "horario_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."horario_dia" ADD CONSTRAINT "horario_dia_horario_id_horario_id_fk" FOREIGN KEY ("horario_id") REFERENCES "erp"."horario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."horario_dia" ADD CONSTRAINT "horario_dia_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca_asistencia" ADD CONSTRAINT "marca_asistencia_trabajador_id_trabajador_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "erp"."trabajador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca_asistencia" ADD CONSTRAINT "marca_asistencia_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca_asistencia" ADD CONSTRAINT "marca_asistencia_equipo_caja_id_equipo_caja_id_fk" FOREIGN KEY ("equipo_caja_id") REFERENCES "erp"."equipo_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca_asistencia" ADD CONSTRAINT "marca_asistencia_corregida_por_usuario_id_fk" FOREIGN KEY ("corregida_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca_asistencia" ADD CONSTRAINT "marca_asistencia_anulada_por_usuario_id_fk" FOREIGN KEY ("anulada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."trabajador" ADD CONSTRAINT "trabajador_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."trabajador" ADD CONSTRAINT "trabajador_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."trabajador" ADD CONSTRAINT "trabajador_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asistencia_excepcion_unica" ON "erp"."asistencia_excepcion" USING btree ("trabajador_id","dia") WHERE "erp"."asistencia_excepcion"."anulado_en" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "asistencia_extra_unica" ON "erp"."asistencia_extra" USING btree ("trabajador_id","dia");--> statement-breakpoint
CREATE UNIQUE INDEX "feriado_dia_unico" ON "erp"."feriado" USING btree ("dia");--> statement-breakpoint
CREATE UNIQUE INDEX "horario_vigente_unico" ON "erp"."horario" USING btree ("trabajador_id","vigente_desde") WHERE "erp"."horario"."anulado_en" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "horario_dia_unico" ON "erp"."horario_dia" USING btree ("horario_id","dia_semana");--> statement-breakpoint
CREATE INDEX "marca_asistencia_trabajador_hora" ON "erp"."marca_asistencia" USING btree ("trabajador_id","hora");--> statement-breakpoint
CREATE INDEX "marca_asistencia_local_hora" ON "erp"."marca_asistencia" USING btree ("local_id","hora");--> statement-breakpoint
CREATE UNIQUE INDEX "trabajador_documento_unico" ON "erp"."trabajador" USING btree ("tipo_documento","numero_documento");--> statement-breakpoint
CREATE UNIQUE INDEX "trabajador_usuario_unico" ON "erp"."trabajador" USING btree ("usuario_id") WHERE "erp"."trabajador"."usuario_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trabajador_local" ON "erp"."trabajador" USING btree ("local_id");--> statement-breakpoint
-- Las marcas no se editan ni se borran: solo se anulan una vez, con motivo (trabajador.md, 5.2 y 5.3).
CREATE FUNCTION "erp"."marca_asistencia_solo_anular"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.marca_asistencia no se borra' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.anulada_en IS NOT NULL
     OR (to_jsonb(NEW) - 'anulada_en' - 'anulada_por' - 'motivo_anulacion')
        <> (to_jsonb(OLD) - 'anulada_en' - 'anulada_por' - 'motivo_anulacion') THEN
    RAISE EXCEPTION 'erp.marca_asistencia solo se anula una vez' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "marca_asistencia_solo_anular" BEFORE UPDATE OR DELETE ON "erp"."marca_asistencia"
  FOR EACH ROW EXECUTE FUNCTION "erp"."marca_asistencia_solo_anular"();
--> statement-breakpoint
CREATE TRIGGER "marca_asistencia_sin_truncate" BEFORE TRUNCATE ON "erp"."marca_asistencia"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."marca_asistencia" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("anulada_en", "anulada_por", "motivo_anulacion") ON "erp"."marca_asistencia" TO aspire_app;
--> statement-breakpoint
-- Horarios, sus días y los cambios de un día no cambian: se anulan (sección 5.1).
CREATE FUNCTION "erp"."personal_solo_anular"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% no se borra', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.anulado_en IS NOT NULL
     OR (to_jsonb(NEW) - 'anulado_en' - 'anulado_por') <> (to_jsonb(OLD) - 'anulado_en' - 'anulado_por') THEN
    RAISE EXCEPTION '% solo se anula una vez', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "horario_solo_anular" BEFORE UPDATE OR DELETE ON "erp"."horario"
  FOR EACH ROW EXECUTE FUNCTION "erp"."personal_solo_anular"();
--> statement-breakpoint
CREATE TRIGGER "asistencia_excepcion_solo_anular" BEFORE UPDATE OR DELETE ON "erp"."asistencia_excepcion"
  FOR EACH ROW EXECUTE FUNCTION "erp"."personal_solo_anular"();
--> statement-breakpoint
CREATE TRIGGER "horario_dia_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."horario_dia"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "horario_sin_truncate" BEFORE TRUNCATE ON "erp"."horario"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "horario_dia_sin_truncate" BEFORE TRUNCATE ON "erp"."horario_dia"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "asistencia_excepcion_sin_truncate" BEFORE TRUNCATE ON "erp"."asistencia_excepcion"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."horario", "erp"."horario_dia", "erp"."asistencia_excepcion" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("anulado_en", "anulado_por") ON "erp"."horario", "erp"."asistencia_excepcion" TO aspire_app;
--> statement-breakpoint
-- La ficha no se borra; el documento y el alta no cambian después de crearla (se crea otra si hubo un error grave).
CREATE TRIGGER "trabajador_sin_truncate" BEFORE TRUNCATE ON "erp"."trabajador"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."trabajador" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("nombres", "telefono", "emergencia_nombre", "emergencia_telefono", "cargo", "local_id",
  "vinculo", "jornada_semanal_horas", "fecha_ingreso", "fecha_cese", "motivo_cese", "usuario_id",
  "pin_asistencia_hash", "debe_cambiar_pin", "intentos_fallidos", "bloqueado_hasta", "updated_at")
  ON "erp"."trabajador" TO aspire_app;
--> statement-breakpoint
CREATE TRIGGER "feriado_sin_truncate" BEFORE TRUNCATE ON "erp"."feriado"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."feriado" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("nombre", "activo", "updated_at") ON "erp"."feriado" TO aspire_app;
--> statement-breakpoint
CREATE TRIGGER "asistencia_extra_sin_truncate" BEFORE TRUNCATE ON "erp"."asistencia_extra"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."asistencia_extra" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("autorizada", "decidida_por", "updated_at") ON "erp"."asistencia_extra" TO aspire_app;
--> statement-breakpoint
-- Datos personales de trabajadores: la API de la tienda y analytics no los leen (ADR 0017, Ley 29733).
REVOKE ALL ON "erp"."trabajador", "erp"."horario", "erp"."horario_dia", "erp"."asistencia_excepcion",
  "erp"."feriado", "erp"."marca_asistencia", "erp"."asistencia_extra" FROM aspire_api, aspire_analytics;

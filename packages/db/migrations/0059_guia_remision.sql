-- G3 de la guía de remisión (docs/modulos/facturacion.md, sección 13). Tablas nuevas; envio_sunat y
-- cola_facturacion admiten una guía además de un comprobante. No cambia datos existentes.
CREATE TABLE "erp"."conductor_traslado" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo_documento" char(1) NOT NULL,
	"numero_documento" text,
	"nombres" text NOT NULL,
	"apellidos" text NOT NULL,
	"licencia" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "conductor_traslado_tipo" CHECK (tipo_documento IN ('1', '4', '7')),
	CONSTRAINT "conductor_traslado_datos_segun_activo" CHECK (num_nonnulls("erp"."conductor_traslado"."numero_documento", "erp"."conductor_traslado"."licencia") = CASE WHEN "erp"."conductor_traslado"."activo" THEN 2 ELSE 0 END)
);
--> statement-breakpoint
CREATE TABLE "erp"."guia_remision" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transferencia_id" uuid NOT NULL,
	"origen" text NOT NULL,
	"serie_id" uuid,
	"serie" char(4) NOT NULL,
	"correlativo" integer NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_traslado" date NOT NULL,
	"motivo_traslado" char(2) DEFAULT '04' NOT NULL,
	"modalidad" text NOT NULL,
	"vehiculo_m1_l" boolean NOT NULL,
	"peso_bruto_kg" numeric(12, 3) NOT NULL,
	"bultos" integer NOT NULL,
	"partida_local_id" uuid NOT NULL,
	"partida_direccion" text NOT NULL,
	"partida_ubigeo" char(6) NOT NULL,
	"partida_establecimiento" char(4) NOT NULL,
	"llegada_local_id" uuid NOT NULL,
	"llegada_direccion" text NOT NULL,
	"llegada_ubigeo" char(6) NOT NULL,
	"llegada_establecimiento" char(4) NOT NULL,
	"destinatario_ruc" char(11) NOT NULL,
	"destinatario_razon_social" text NOT NULL,
	"destinatario_direccion" text NOT NULL,
	"placa" text,
	"conductor_tipo_documento" char(1),
	"conductor_numero_documento" text,
	"conductor_nombres" text,
	"conductor_apellidos" text,
	"conductor_licencia" text,
	"transportista_ruc" char(11),
	"transportista_razon_social" text,
	"estado_sunat" text NOT NULL,
	"codigo_respuesta" text,
	"descripcion_respuesta" text,
	"qr_cadena" text,
	"enlace_pdf" text,
	"enlace_xml" text,
	"enlace_cdr" text,
	"aceptada_en" timestamp with time zone,
	"sustituida_en" timestamp with time zone,
	"proximo_intento_en" timestamp with time zone,
	"tomada_hasta" timestamp with time zone,
	"emisiones_iniciadas" integer DEFAULT 0 NOT NULL,
	"baja_fecha" date,
	"baja_motivo" text,
	"baja_por" uuid,
	"baja_en" timestamp with time zone,
	"evento_numero" text,
	"evento_nota" text,
	"evento_por" uuid,
	"evento_en" timestamp with time zone,
	"viajo_con_sobrante" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "guia_remision_numero" UNIQUE("serie","correlativo"),
	CONSTRAINT "guia_remision_origen_valido" CHECK (origen IN ('erp', 'sol')),
	CONSTRAINT "guia_remision_serie_segun_origen" CHECK (("erp"."guia_remision"."origen" = 'erp') = ("erp"."guia_remision"."serie_id" IS NOT NULL)),
	CONSTRAINT "guia_remision_sol_aceptada" CHECK ("erp"."guia_remision"."origen" = 'erp' OR "erp"."guia_remision"."estado_sunat" IN ('aceptado', 'de_baja')),
	CONSTRAINT "guia_remision_estado_valido" CHECK (estado_sunat IN ('pendiente', 'enviado', 'aceptado', 'observado', 'rechazado', 'descartada', 'sustituida', 'de_baja')),
	CONSTRAINT "guia_remision_correlativo_rango" CHECK ("erp"."guia_remision"."correlativo" BETWEEN 1 AND 99999999),
	CONSTRAINT "guia_remision_motivo" CHECK ("erp"."guia_remision"."motivo_traslado" = '04'),
	CONSTRAINT "guia_remision_modalidad_valida" CHECK (modalidad IN ('privado', 'publico')),
	CONSTRAINT "guia_remision_fecha_traslado" CHECK ("erp"."guia_remision"."fecha_traslado" >= "erp"."guia_remision"."fecha_emision"),
	CONSTRAINT "guia_remision_peso_positivo" CHECK ("erp"."guia_remision"."peso_bruto_kg" > 0),
	CONSTRAINT "guia_remision_bultos_rango" CHECK ("erp"."guia_remision"."bultos" BETWEEN 1 AND 999999),
	CONSTRAINT "guia_remision_locales_distintos" CHECK ("erp"."guia_remision"."partida_local_id" <> "erp"."guia_remision"."llegada_local_id"),
	CONSTRAINT "guia_remision_datos_por_modalidad" CHECK (CASE WHEN "erp"."guia_remision"."modalidad" = 'privado'
        THEN "erp"."guia_remision"."placa" IS NOT NULL AND "erp"."guia_remision"."transportista_ruc" IS NULL
          AND num_nonnulls("erp"."guia_remision"."conductor_tipo_documento", "erp"."guia_remision"."conductor_numero_documento", "erp"."guia_remision"."conductor_nombres", "erp"."guia_remision"."conductor_apellidos", "erp"."guia_remision"."conductor_licencia") = 5
        ELSE num_nonnulls("erp"."guia_remision"."conductor_tipo_documento", "erp"."guia_remision"."conductor_numero_documento", "erp"."guia_remision"."conductor_nombres", "erp"."guia_remision"."conductor_apellidos", "erp"."guia_remision"."conductor_licencia") = 0
          AND CASE WHEN "erp"."guia_remision"."vehiculo_m1_l" THEN "erp"."guia_remision"."placa" IS NOT NULL
            ELSE "erp"."guia_remision"."transportista_ruc" IS NOT NULL END
      END),
	CONSTRAINT "guia_remision_transportista_completo" CHECK (("erp"."guia_remision"."transportista_ruc" IS NULL) = ("erp"."guia_remision"."transportista_razon_social" IS NULL)),
	CONSTRAINT "guia_remision_aceptada_con_hora" CHECK ("erp"."guia_remision"."estado_sunat" NOT IN ('aceptado', 'observado', 'de_baja') OR "erp"."guia_remision"."aceptada_en" IS NOT NULL),
	CONSTRAINT "guia_remision_sustituida_con_hora" CHECK (("erp"."guia_remision"."estado_sunat" = 'sustituida') = ("erp"."guia_remision"."sustituida_en" IS NOT NULL)),
	CONSTRAINT "guia_remision_baja_completa" CHECK (num_nonnulls("erp"."guia_remision"."baja_fecha", "erp"."guia_remision"."baja_motivo", "erp"."guia_remision"."baja_por", "erp"."guia_remision"."baja_en") =
        CASE WHEN "erp"."guia_remision"."estado_sunat" = 'de_baja' THEN 4 ELSE 0 END),
	CONSTRAINT "guia_remision_evento_completo" CHECK (num_nonnulls("erp"."guia_remision"."evento_numero", "erp"."guia_remision"."evento_nota", "erp"."guia_remision"."evento_por", "erp"."guia_remision"."evento_en") IN (0, 4)),
	CONSTRAINT "guia_remision_emisiones_validas" CHECK ("erp"."guia_remision"."emisiones_iniciadas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."guia_remision_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"guia_remision_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"descripcion" text NOT NULL,
	"unidad_medida" text DEFAULT 'NIU' NOT NULL,
	"cantidad" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guia_remision_linea_sku" UNIQUE("guia_remision_id","sku_id"),
	CONSTRAINT "guia_remision_linea_cantidad" CHECK ("erp"."guia_remision_linea"."cantidad" > 0),
	CONSTRAINT "guia_remision_linea_unidad" CHECK ("erp"."guia_remision_linea"."unidad_medida" = 'NIU')
);
--> statement-breakpoint
CREATE TABLE "erp"."vehiculo_traslado" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"placa" text NOT NULL,
	"vehiculo_m1_l" boolean NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "vehiculo_traslado_placa_unique" UNIQUE("placa"),
	CONSTRAINT "vehiculo_traslado_placa" CHECK ("erp"."vehiculo_traslado"."placa" ~ '^[A-Z0-9]{6,8}$')
);
--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ALTER COLUMN "comprobante_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cola_facturacion" ADD COLUMN "guia_remision_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD COLUMN "guia_remision_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."conductor_traslado" ADD CONSTRAINT "conductor_traslado_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_transferencia_id_transferencia_id_fk" FOREIGN KEY ("transferencia_id") REFERENCES "erp"."transferencia"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_serie_id_serie_id_fk" FOREIGN KEY ("serie_id") REFERENCES "erp"."serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_partida_local_id_local_id_fk" FOREIGN KEY ("partida_local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_llegada_local_id_local_id_fk" FOREIGN KEY ("llegada_local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_baja_por_usuario_id_fk" FOREIGN KEY ("baja_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_evento_por_usuario_id_fk" FOREIGN KEY ("evento_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision" ADD CONSTRAINT "guia_remision_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision_linea" ADD CONSTRAINT "guia_remision_linea_guia_remision_id_guia_remision_id_fk" FOREIGN KEY ("guia_remision_id") REFERENCES "erp"."guia_remision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."guia_remision_linea" ADD CONSTRAINT "guia_remision_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."vehiculo_traslado" ADD CONSTRAINT "vehiculo_traslado_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conductor_traslado_documento" ON "erp"."conductor_traslado" USING btree ("tipo_documento","numero_documento") WHERE "erp"."conductor_traslado"."activo";--> statement-breakpoint
CREATE UNIQUE INDEX "guia_remision_una_viva" ON "erp"."guia_remision" USING btree ("transferencia_id") WHERE estado_sunat IN ('pendiente', 'enviado', 'aceptado', 'observado');--> statement-breakpoint
CREATE INDEX "guia_remision_transferencia" ON "erp"."guia_remision" USING btree ("transferencia_id");--> statement-breakpoint
CREATE INDEX "guia_remision_por_procesar" ON "erp"."guia_remision" USING btree ("proximo_intento_en") WHERE "erp"."guia_remision"."proximo_intento_en" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "guia_remision_partida" ON "erp"."guia_remision" USING btree ("partida_local_id","fecha_traslado");--> statement-breakpoint
CREATE INDEX "guia_remision_llegada" ON "erp"."guia_remision" USING btree ("llegada_local_id","fecha_traslado");--> statement-breakpoint
CREATE INDEX "guia_remision_serie_idx" ON "erp"."guia_remision" USING btree ("serie_id");--> statement-breakpoint
CREATE INDEX "guia_remision_linea_sku_idx" ON "erp"."guia_remision_linea" USING btree ("sku_id");--> statement-breakpoint
ALTER TABLE "erp"."transferencia" ADD CONSTRAINT "transferencia_guia_remision_id_guia_remision_id_fk" FOREIGN KEY ("guia_remision_id") REFERENCES "erp"."guia_remision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cola_facturacion" ADD CONSTRAINT "cola_facturacion_guia_remision_id_guia_remision_id_fk" FOREIGN KEY ("guia_remision_id") REFERENCES "erp"."guia_remision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_guia_remision_id_guia_remision_id_fk" FOREIGN KEY ("guia_remision_id") REFERENCES "erp"."guia_remision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transferencia_guia_remision_idx" ON "erp"."transferencia" USING btree ("guia_remision_id");--> statement-breakpoint
CREATE INDEX "cola_facturacion_guia" ON "erp"."cola_facturacion" USING btree ("guia_remision_id");--> statement-breakpoint
CREATE INDEX "envio_sunat_guia" ON "erp"."envio_sunat" USING btree ("guia_remision_id","created_at");--> statement-breakpoint
ALTER TABLE "erp"."cola_facturacion" ADD CONSTRAINT "cola_facturacion_un_documento" CHECK (num_nonnulls("erp"."cola_facturacion"."comprobante_id", "erp"."cola_facturacion"."guia_remision_id") <= 1);--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_un_documento" CHECK (num_nonnulls("erp"."envio_sunat"."comprobante_id", "erp"."envio_sunat"."guia_remision_id") = 1);--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_operacion_de_guia" CHECK ("erp"."envio_sunat"."guia_remision_id" IS NULL OR "erp"."envio_sunat"."operacion" IN ('emitir', 'consultar'));--> statement-breakpoint
-- Lo que sigue va a mano (docs/modulos/facturacion.md, 13.8 y 13.13).
-- La guía emitida no se edita ni se borra: solo cambian su estado, su respuesta, el control del
-- envío, la baja, la nota de evento y la marca de sobrante.
CREATE FUNCTION "erp"."guia_remision_solo_estado"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  editables text[] := ARRAY['estado_sunat', 'codigo_respuesta', 'descripcion_respuesta', 'qr_cadena',
    'enlace_pdf', 'enlace_xml', 'enlace_cdr', 'aceptada_en', 'sustituida_en', 'proximo_intento_en',
    'tomada_hasta', 'emisiones_iniciadas', 'baja_fecha', 'baja_motivo', 'baja_por', 'baja_en',
    'evento_numero', 'evento_nota', 'evento_por', 'evento_en', 'viajo_con_sobrante', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.guia_remision no se borra: se descarta o se da de baja'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado_sunat <> (CASE WHEN NEW.origen = 'erp' THEN 'pendiente' ELSE 'aceptado' END) THEN
      RAISE EXCEPTION 'erp.guia_remision: una guía no puede nacer %', NEW.estado_sunat
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - editables) IS DISTINCT FROM (to_jsonb(OLD) - editables) THEN
    RAISE EXCEPTION 'erp.guia_remision emitida: solo cambia su estado ante SUNAT'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- El mismo grafo que `puedePasarA` en core.
  IF NEW.estado_sunat <> OLD.estado_sunat AND NOT (
       (OLD.estado_sunat = 'pendiente' AND NEW.estado_sunat IN
          ('enviado', 'aceptado', 'observado', 'rechazado', 'descartada', 'sustituida'))
    OR (OLD.estado_sunat = 'enviado' AND NEW.estado_sunat IN
          ('pendiente', 'aceptado', 'observado', 'rechazado', 'sustituida'))
    OR (OLD.estado_sunat IN ('aceptado', 'observado') AND NEW.estado_sunat = 'de_baja')
  ) THEN
    RAISE EXCEPTION 'erp.guia_remision: de % a % no es un cambio de estado válido',
      OLD.estado_sunat, NEW.estado_sunat
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (OLD.qr_cadena IS NOT NULL AND NEW.qr_cadena IS DISTINCT FROM OLD.qr_cadena)
     OR (OLD.enlace_xml IS NOT NULL AND NEW.enlace_xml IS DISTINCT FROM OLD.enlace_xml)
     OR (OLD.enlace_cdr IS NOT NULL AND NEW.enlace_cdr IS DISTINCT FROM OLD.enlace_cdr)
     OR (OLD.aceptada_en IS NOT NULL AND NEW.aceptada_en IS DISTINCT FROM OLD.aceptada_en)
     OR (OLD.sustituida_en IS NOT NULL AND NEW.sustituida_en IS DISTINCT FROM OLD.sustituida_en)
     OR (OLD.baja_en IS NOT NULL AND (NEW.baja_en, NEW.baja_fecha, NEW.baja_motivo, NEW.baja_por)
           IS DISTINCT FROM (OLD.baja_en, OLD.baja_fecha, OLD.baja_motivo, OLD.baja_por))
     OR (OLD.viajo_con_sobrante AND NOT NEW.viajo_con_sobrante)
     OR NEW.emisiones_iniciadas < OLD.emisiones_iniciadas THEN
    RAISE EXCEPTION 'erp.guia_remision: el QR, los enlaces, la aceptación, la baja y las marcas no se cambian una vez fijados'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "guia_remision_solo_estado"
  BEFORE INSERT OR UPDATE OR DELETE ON "erp"."guia_remision"
  FOR EACH ROW EXECUTE FUNCTION "erp"."guia_remision_solo_estado"();
--> statement-breakpoint
CREATE TRIGGER "guia_remision_sin_truncate"
  BEFORE TRUNCATE ON "erp"."guia_remision"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "guia_remision_linea_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."guia_remision_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "guia_remision_linea_sin_truncate"
  BEFORE TRUNCATE ON "erp"."guia_remision_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Privilegios de aspire_app (por defecto SELECT, INSERT, UPDATE, 0015): nada se borra.
REVOKE UPDATE, DELETE ON "erp"."guia_remision", "erp"."guia_remision_linea" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado_sunat", "codigo_respuesta", "descripcion_respuesta", "qr_cadena", "enlace_pdf",
  "enlace_xml", "enlace_cdr", "aceptada_en", "sustituida_en", "proximo_intento_en", "tomada_hasta",
  "emisiones_iniciadas", "baja_fecha", "baja_motivo", "baja_por", "baja_en", "evento_numero",
  "evento_nota", "evento_por", "evento_en", "viajo_con_sobrante", "updated_at")
  ON "erp"."guia_remision" TO aspire_app;
--> statement-breakpoint
REVOKE DELETE ON "erp"."vehiculo_traslado", "erp"."conductor_traslado" FROM aspire_app;
--> statement-breakpoint
-- La API de la tienda resta lo apartado por una guía (13.5): lee solo de qué transferencia es, su
-- estado, el SKU y la cantidad. Nunca el conductor, la placa ni las direcciones.
REVOKE ALL ON "erp"."guia_remision", "erp"."guia_remision_linea", "erp"."vehiculo_traslado",
  "erp"."conductor_traslado" FROM aspire_api, aspire_analytics;
--> statement-breakpoint
GRANT SELECT ("id", "transferencia_id", "estado_sunat") ON "erp"."guia_remision" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("guia_remision_id", "sku_id", "cantidad") ON "erp"."guia_remision_linea" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "almacen_origen_id", "estado") ON "erp"."transferencia" TO aspire_api;

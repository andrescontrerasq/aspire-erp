CREATE TABLE "erp"."envio_sunat" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"comprobante_id" uuid NOT NULL,
	"operacion" text NOT NULL,
	"origen" text NOT NULL,
	"intento" integer NOT NULL,
	"exito" boolean NOT NULL,
	"codigo_respuesta" text,
	"mensaje" text,
	"duracion_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "envio_sunat_operacion_valida" CHECK (operacion IN ('emitir', 'consultar', 'baja', 'consultar_baja')),
	CONSTRAINT "envio_sunat_origen_valido" CHECK (origen IN ('caja', 'worker', 'manual')),
	CONSTRAINT "envio_sunat_intento_positivo" CHECK ("erp"."envio_sunat"."intento" >= 1),
	CONSTRAINT "envio_sunat_duracion_valida" CHECK ("erp"."envio_sunat"."duracion_ms" >= 0),
	CONSTRAINT "envio_sunat_mensaje_corto" CHECK ("erp"."envio_sunat"."mensaje" IS NULL OR length("erp"."envio_sunat"."mensaje") <= 500),
	CONSTRAINT "envio_sunat_manual_con_usuario" CHECK (("erp"."envio_sunat"."origen" = 'manual') = ("erp"."envio_sunat"."created_by" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "cliente_email" text;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "enviar_al_cliente" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "qr_cadena" text;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "ticket_baja" text;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_comprobante_id_comprobante_id_fk" FOREIGN KEY ("comprobante_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envio_sunat_comprobante" ON "erp"."envio_sunat" USING btree ("comprobante_id","created_at");--> statement-breakpoint
CREATE INDEX "envio_sunat_creado_por" ON "erp"."envio_sunat" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_envio_con_correo" CHECK (NOT "erp"."comprobante"."enviar_al_cliente" OR "erp"."comprobante"."cliente_email" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_correo_valido" CHECK ("erp"."comprobante"."cliente_email" IS NULL OR (length("erp"."comprobante"."cliente_email") <= 254 AND "erp"."comprobante"."cliente_email" LIKE '_%@_%._%'));--> statement-breakpoint
-- Paso 8, entrega D1 (docs/modulos/facturacion.md, sección 7).
-- envio_sunat es una bitácora: solo se inserta, como las líneas de los documentos.
CREATE TRIGGER "envio_sunat_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."envio_sunat"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "envio_sunat_sin_truncate"
  BEFORE TRUNCATE ON "erp"."envio_sunat"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Los privilegios por defecto (0015) le dan UPDATE a la app: aquí se quita.
REVOKE UPDATE ON "erp"."envio_sunat" FROM aspire_app;
--> statement-breakpoint
-- comprobante: qr_cadena y ticket_baja se suman a las columnas de estado y, como el hash, se fijan
-- una vez. cliente_email y enviar_al_cliente se fijan al emitir y no cambian. El grafo de estados
-- de la 0019 no cambia: una venta anulada con el comprobante pendiente se emite primero y después
-- se da de baja (SUNAT solo da de baja lo que recibió).
CREATE OR REPLACE FUNCTION "erp"."comprobante_solo_estado"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.comprobante no se borra: se anula con nota de crédito o se da de baja'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['estado_sunat', 'codigo_respuesta', 'descripcion_respuesta', 'hash',
        'enlace_xml', 'enlace_cdr', 'enlace_pdf', 'qr_cadena', 'ticket_baja', 'por_dar_de_baja',
        'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['estado_sunat', 'codigo_respuesta', 'descripcion_respuesta', 'hash',
        'enlace_xml', 'enlace_cdr', 'enlace_pdf', 'qr_cadena', 'ticket_baja', 'por_dar_de_baja',
        'updated_at']) THEN
    RAISE EXCEPTION 'erp.comprobante emitido: solo cambia su estado ante SUNAT'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.por_dar_de_baja AND NOT NEW.por_dar_de_baja THEN
    RAISE EXCEPTION 'erp.comprobante: la marca por_dar_de_baja no se retira'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.estado_sunat <> OLD.estado_sunat AND NOT (
       (OLD.estado_sunat = 'pendiente'
          AND NEW.estado_sunat IN ('enviado', 'aceptado', 'observado', 'rechazado'))
    OR (OLD.estado_sunat = 'enviado'
          AND NEW.estado_sunat IN ('pendiente', 'aceptado', 'observado', 'rechazado'))
    OR (OLD.estado_sunat IN ('aceptado', 'observado') AND NEW.estado_sunat = 'de_baja')
  ) THEN
    RAISE EXCEPTION 'erp.comprobante: de % a % no es un cambio de estado válido',
      OLD.estado_sunat, NEW.estado_sunat
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (OLD.hash IS NOT NULL AND NEW.hash IS DISTINCT FROM OLD.hash)
     OR (OLD.enlace_xml IS NOT NULL AND NEW.enlace_xml IS DISTINCT FROM OLD.enlace_xml)
     OR (OLD.enlace_cdr IS NOT NULL AND NEW.enlace_cdr IS DISTINCT FROM OLD.enlace_cdr)
     OR (OLD.qr_cadena IS NOT NULL AND NEW.qr_cadena IS DISTINCT FROM OLD.qr_cadena)
     OR (OLD.ticket_baja IS NOT NULL AND NEW.ticket_baja IS DISTINCT FROM OLD.ticket_baja) THEN
    RAISE EXCEPTION 'erp.comprobante: el hash, el QR, los enlaces del XML y del CDR y el ticket de baja no se cambian una vez fijados'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
GRANT UPDATE ("qr_cadena", "ticket_baja") ON "erp"."comprobante" TO aspire_app;

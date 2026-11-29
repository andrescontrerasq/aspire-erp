-- Entrega W1b2 de la tienda (docs/modulos/tienda.md, secciones 4.2, 4.5, 4.6 y 12): `outbox`, nivel
-- de disponibilidad web ya emitido, `producto.publicado_web` y `empresa.unidades_guardadas_web`.
-- La `version` de un evento sale de una secuencia de toda la base (creciente; puede haber saltos).
CREATE SEQUENCE "erp"."evento_version_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."disponibilidad_web_nivel" (
	"sku_id" uuid PRIMARY KEY NOT NULL,
	"nivel" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "disponibilidad_web_nivel_valido" CHECK (nivel IN ('disponible', 'ultimas', 'agotado'))
);
--> statement-breakpoint
CREATE TABLE "erp"."outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo" text NOT NULL,
	"entidad_id" uuid NOT NULL,
	"version" bigint DEFAULT nextval('erp.evento_version_seq') NOT NULL,
	"esquema" integer DEFAULT 1 NOT NULL,
	"datos" jsonb NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"proximo_intento_en" timestamp with time zone DEFAULT now() NOT NULL,
	"ultimo_error" text,
	"enviado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_version_unico" UNIQUE("version"),
	CONSTRAINT "outbox_estado_valido" CHECK (estado IN ('pendiente', 'enviado', 'reemplazado', 'fallido')),
	CONSTRAINT "outbox_intentos_no_negativo" CHECK ("erp"."outbox"."intentos" >= 0),
	CONSTRAINT "outbox_esquema_positivo" CHECK ("erp"."outbox"."esquema" >= 1)
);
--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "publicado_web" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "unidades_guardadas_web" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."disponibilidad_web_nivel" ADD CONSTRAINT "disponibilidad_web_nivel_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_pendientes" ON "erp"."outbox" USING btree ("proximo_intento_en","id") WHERE "erp"."outbox"."estado" = 'pendiente';--> statement-breakpoint
CREATE INDEX "outbox_entidad" ON "erp"."outbox" USING btree ("tipo","entidad_id");--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD CONSTRAINT "empresa_unidades_guardadas_web_valida" CHECK ("erp"."empresa"."unidades_guardadas_web" >= 0);--> statement-breakpoint
-- Un evento del `outbox` no se edita: solo cambia su estado de envío, y un evento que ya salió de
-- «pendiente» queda congelado. Solo se borra lo enviado o reemplazado con más de 30 días (depuración).
CREATE FUNCTION "erp"."outbox_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.estado IN ('enviado', 'reemplazado') AND OLD.created_at < now() - interval '30 days' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'erp.outbox solo se depura lo enviado o reemplazado con más de 30 días'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF OLD.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'erp.outbox: un evento % ya no se modifica', OLD.estado
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tipo IS DISTINCT FROM OLD.tipo
     OR NEW.entidad_id IS DISTINCT FROM OLD.entidad_id
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.esquema IS DISTINCT FROM OLD.esquema
     OR NEW.datos IS DISTINCT FROM OLD.datos
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'erp.outbox solo admite cambiar el estado de envío; el contenido del evento no se edita'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "outbox_validar_cambio"
BEFORE UPDATE OR DELETE ON "erp"."outbox"
FOR EACH ROW EXECUTE FUNCTION "erp"."outbox_validar_cambio"();
--> statement-breakpoint
-- Permisos de la app (ADR 0017): actualiza solo las columnas del estado de envío y puede borrar
-- (lo acota el trigger). Nada de editar el contenido del evento.
REVOKE UPDATE ON "erp"."outbox" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado", "intentos", "proximo_intento_en", "ultimo_error", "enviado_en")
  ON "erp"."outbox" TO aspire_app;
--> statement-breakpoint
GRANT DELETE ON "erp"."outbox" TO aspire_app;

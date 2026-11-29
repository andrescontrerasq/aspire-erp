CREATE TABLE "erp"."token_servicio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"hash" char(64) NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"ultimo_uso_en" timestamp with time zone,
	"desactivado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "token_servicio_nombre_unique" UNIQUE("nombre"),
	CONSTRAINT "token_servicio_hash_unico" UNIQUE("hash"),
	CONSTRAINT "token_servicio_hash_formato" CHECK ("erp"."token_servicio"."hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "token_servicio_nombre_valido" CHECK (char_length("erp"."token_servicio"."nombre") between 3 and 60),
	CONSTRAINT "token_servicio_desactivado_coherente" CHECK (("erp"."token_servicio"."activo" AND "erp"."token_servicio"."desactivado_en" IS NULL) OR (NOT "erp"."token_servicio"."activo" AND "erp"."token_servicio"."desactivado_en" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."token_servicio" ADD CONSTRAINT "token_servicio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "token_servicio_creado_por" ON "erp"."token_servicio" USING btree ("created_by");--> statement-breakpoint
-- Entrega W1c1 de la tienda (docs/modulos/tienda.md, sección 11; ADR 0017): la tabla de tokens de
-- servicio y los permisos del rol aspire_api, la conexión de `apps/api` (lo único del ERP que recibe
-- tráfico de fuera). Corre como aspire_migrator; el rol lo deja `pnpm db:roles`.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aspire_api') THEN
    RAISE EXCEPTION 'Falta el rol aspire_api: corre "pnpm db:roles" antes de migrar (ADR 0017).';
  END IF;
END
$$;
--> statement-breakpoint
-- Un token no se edita ni se borra: se desactiva, y un token desactivado no se reactiva.
CREATE FUNCTION "erp"."token_servicio_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.token_servicio no se borra: se desactiva'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.nombre IS DISTINCT FROM OLD.nombre
     OR NEW.hash IS DISTINCT FROM OLD.hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'erp.token_servicio: el nombre y el hash de un token no se modifican'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT OLD.activo AND (NEW.activo OR NEW.desactivado_en IS DISTINCT FROM OLD.desactivado_en) THEN
    RAISE EXCEPTION 'erp.token_servicio: un token desactivado no se reactiva; crea otro'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "token_servicio_validar_cambio"
BEFORE UPDATE OR DELETE ON "erp"."token_servicio"
FOR EACH ROW EXECUTE FUNCTION "erp"."token_servicio_validar_cambio"();
--> statement-breakpoint
-- La app (el ERP, el script de administración) solo cambia el estado del token, nunca su contenido.
REVOKE UPDATE ON "erp"."token_servicio" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("activo", "ultimo_uso_en", "desactivado_en") ON "erp"."token_servicio" TO aspire_app;
--> statement-breakpoint
-- aspire_api: solo lectura y solo de lo que necesitan sus dos rutas (disponibilidad e instantánea) y
-- la autenticación del token. Por columna: de la existencia lee la cantidad, no el costo promedio.
-- No se le da ningún permiso por defecto (los de aspire_app no la alcanzan); una tabla o columna
-- nueva no es legible por la API hasta que una migración lo otorgue.
REVOKE ALL ON ALL TABLES IN SCHEMA "erp", "auditoria" FROM aspire_api;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "erp" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ON "erp"."outbox", "erp"."token_servicio" TO aspire_api;
--> statement-breakpoint
GRANT UPDATE ("ultimo_uso_en") ON "erp"."token_servicio" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "producto_id", "activo") ON "erp"."sku" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "publicado_web", "activo") ON "erp"."producto" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("sku_id", "lista_precio_id", "cantidad_minima", "precio", "vigente_hasta")
  ON "erp"."precio" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "tipo", "activo") ON "erp"."lista_precio" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("almacen_id", "sku_id", "cantidad") ON "erp"."existencia" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "local_id", "tipo") ON "erp"."almacen" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "tipo") ON "erp"."local" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("almacen_id", "sku_id", "cantidad", "estado", "vence_en")
  ON "erp"."reserva_stock" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("unidades_guardadas_web") ON "erp"."empresa" TO aspire_api;

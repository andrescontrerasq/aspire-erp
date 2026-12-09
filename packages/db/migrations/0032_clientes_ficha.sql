CREATE TABLE "erp"."cliente_contacto_historial" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"campo" text NOT NULL,
	"valor_anterior" text,
	"valor_nuevo" text,
	"origen" text NOT NULL,
	"cambiado_por" uuid,
	"cambiado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cliente_contacto_campo_valido" CHECK (campo IN ('telefono', 'email', 'direccion')),
	CONSTRAINT "cliente_contacto_origen_valido" CHECK (origen IN ('erp', 'web')),
	CONSTRAINT "cliente_contacto_web_sin_usuario" CHECK ("erp"."cliente_contacto_historial"."origen" = 'erp' OR "erp"."cliente_contacto_historial"."cambiado_por" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "canal_origen" text DEFAULT 'sin_dato' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "local_origen_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "telefono_normalizado" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "nombre_busqueda" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "actualizado_por" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto_historial" ADD CONSTRAINT "cliente_contacto_historial_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto_historial" ADD CONSTRAINT "cliente_contacto_historial_cambiado_por_usuario_id_fk" FOREIGN KEY ("cambiado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_contacto_historial_cliente_idx" ON "erp"."cliente_contacto_historial" USING btree ("cliente_id","cambiado_en");--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_local_origen_id_local_id_fk" FOREIGN KEY ("local_origen_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_actualizado_por_usuario_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_telefono_normalizado_idx" ON "erp"."cliente" USING btree ("telefono_normalizado");--> statement-breakpoint
CREATE INDEX "cliente_nombre_busqueda_idx" ON "erp"."cliente" USING btree ("nombre_busqueda");--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_canal_origen_valido" CHECK (canal_origen IN ('caja', 'pedido', 'erp', 'web', 'sin_dato'));
--> statement-breakpoint
-- Clientes ya registrados: se llenan las columnas de búsqueda con la misma regla que core
-- (normalizarTelefono y normalizarNombre, docs/modulos/clientes.md, reglas 17 y 21).
UPDATE "erp"."cliente" SET
  "telefono_normalizado" = CASE
    WHEN "telefono" IS NULL THEN NULL
    ELSE NULLIF(
      CASE
        WHEN length(regexp_replace("telefono", '\D', '', 'g')) = 11
          AND regexp_replace("telefono", '\D', '', 'g') LIKE '51%'
        THEN substr(regexp_replace("telefono", '\D', '', 'g'), 3)
        ELSE regexp_replace("telefono", '\D', '', 'g')
      END, '')
  END,
  "nombre_busqueda" = btrim(regexp_replace(
    translate(lower("nombre"), 'áéíóúüàèìòùâêîôûäëïöñ', 'aeiouuaeiouaeiouaeioun'),
    '\s+', ' ', 'g'));
--> statement-breakpoint
-- El historial de contacto solo se inserta: ni el trigger ni los permisos dejan cambiarlo.
CREATE TRIGGER "cliente_contacto_historial_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."cliente_contacto_historial"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "cliente_contacto_historial_sin_truncate"
  BEFORE TRUNCATE ON "erp"."cliente_contacto_historial"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE ON "erp"."cliente_contacto_historial" FROM aspire_app;

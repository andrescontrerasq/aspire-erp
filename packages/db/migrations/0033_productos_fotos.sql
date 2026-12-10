-- Fotos de producto (docs/modulos/catalogo.md, sección 13.5; entrega 1.5). El índice único de la
-- foto vigente lleva NULLS NOT DISTINCT a mano (drizzle no lo genera en un índice): así tampoco
-- hay dos vigentes «sin color» del mismo producto.
CREATE TABLE "erp"."producto_foto" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"producto_id" uuid NOT NULL,
	"color_id" uuid,
	"archivo" text NOT NULL,
	"archivo_miniatura" text NOT NULL,
	"hash" char(64) NOT NULL,
	"ancho" integer NOT NULL,
	"alto" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"reemplazada_en" timestamp with time zone,
	"reemplazada_por" uuid,
	"archivo_borrado_en" timestamp with time zone,
	CONSTRAINT "producto_foto_hash_formato" CHECK ("erp"."producto_foto"."hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "producto_foto_medidas" CHECK ("erp"."producto_foto"."ancho" > 0 AND "erp"."producto_foto"."alto" > 0 AND "erp"."producto_foto"."bytes" > 0),
	CONSTRAINT "producto_foto_reemplazo_ordenado" CHECK ("erp"."producto_foto"."reemplazada_por" IS NULL OR "erp"."producto_foto"."reemplazada_en" IS NOT NULL),
	CONSTRAINT "producto_foto_borrado_solo_no_vigente" CHECK ("erp"."producto_foto"."archivo_borrado_en" IS NULL OR "erp"."producto_foto"."reemplazada_en" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "erp"."producto_foto" ADD CONSTRAINT "producto_foto_producto_id_producto_id_fk" FOREIGN KEY ("producto_id") REFERENCES "erp"."producto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto_foto" ADD CONSTRAINT "producto_foto_color_id_color_id_fk" FOREIGN KEY ("color_id") REFERENCES "erp"."color"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto_foto" ADD CONSTRAINT "producto_foto_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto_foto" ADD CONSTRAINT "producto_foto_reemplazada_por_producto_foto_id_fk" FOREIGN KEY ("reemplazada_por") REFERENCES "erp"."producto_foto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "producto_foto_vigente_unica" ON "erp"."producto_foto" USING btree ("producto_id","color_id") NULLS NOT DISTINCT WHERE "erp"."producto_foto"."reemplazada_en" IS NULL;--> statement-breakpoint
CREATE INDEX "producto_foto_color_idx" ON "erp"."producto_foto" USING btree ("color_id");--> statement-breakpoint
CREATE INDEX "producto_foto_limpieza_idx" ON "erp"."producto_foto" USING btree ("reemplazada_en") WHERE "erp"."producto_foto"."reemplazada_en" IS NOT NULL AND "erp"."producto_foto"."archivo_borrado_en" IS NULL;
--> statement-breakpoint
-- aspire_app (la app y el worker) recibe SELECT, INSERT y UPDATE por los privilegios por defecto de
-- la migración 0015; nunca DELETE: las filas son el historial.
-- aspire_api (GET /v1/fotos/{id}, catalogo.md 13.7): solo lo que necesita para decidir si sirve la
-- foto y leer su archivo. Nunca quién la subió.
GRANT SELECT ("id", "producto_id", "archivo", "hash", "reemplazada_en", "archivo_borrado_en")
  ON "erp"."producto_foto" TO aspire_api;

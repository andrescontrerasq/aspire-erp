-- Entrega D3 de la tienda (docs/modulos/tienda.md, 4.1b; 2026-11-29): deportes, público y
-- `publicado_desde` del producto. Backfill: lo existente queda `unisex`, sin deportes y con
-- `publicado_desde` nulo (no hay registro de cuándo se publicó).
CREATE TABLE "erp"."deporte" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "deporte_nombre_unique" UNIQUE("nombre"),
	CONSTRAINT "deporte_orden_no_negativo" CHECK ("erp"."deporte"."orden" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."producto_deporte" (
	"producto_id" uuid NOT NULL,
	"deporte_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "producto_deporte_producto_id_deporte_id_pk" PRIMARY KEY("producto_id","deporte_id")
);
--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "publico" text DEFAULT 'unisex' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "publicado_desde" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."deporte" ADD CONSTRAINT "deporte_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto_deporte" ADD CONSTRAINT "producto_deporte_producto_id_producto_id_fk" FOREIGN KEY ("producto_id") REFERENCES "erp"."producto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto_deporte" ADD CONSTRAINT "producto_deporte_deporte_id_deporte_id_fk" FOREIGN KEY ("deporte_id") REFERENCES "erp"."deporte"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "producto_deporte_deporte_idx" ON "erp"."producto_deporte" USING btree ("deporte_id");--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_publico_valido" CHECK (publico IN ('hombre', 'mujer', 'nino', 'nina', 'unisex'));
--> statement-breakpoint
-- Quitar un deporte a un producto borra su fila de enlace (el deporte en sí solo se desactiva).
GRANT DELETE ON "erp"."producto_deporte" TO aspire_app;
-- `publicado_desde` se fija una sola vez en `core` (`fijarPublicadoDesde`): no hay trigger porque
-- `producto` se actualiza a diario y la prueba de roles reserva los triggers a tablas inmutables.

CREATE TABLE "erp"."stock_minimo" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"almacen_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"minimo" integer NOT NULL,
	"maximo" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	CONSTRAINT "stock_minimo_almacen_sku" UNIQUE("almacen_id","sku_id"),
	CONSTRAINT "stock_minimo_minimo_positivo" CHECK ("erp"."stock_minimo"."minimo" > 0),
	CONSTRAINT "stock_minimo_maximo" CHECK ("erp"."stock_minimo"."maximo" IS NULL OR "erp"."stock_minimo"."maximo" >= "erp"."stock_minimo"."minimo")
);
--> statement-breakpoint
ALTER TABLE "erp"."stock_minimo" ADD CONSTRAINT "stock_minimo_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."stock_minimo" ADD CONSTRAINT "stock_minimo_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."stock_minimo" ADD CONSTRAINT "stock_minimo_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."stock_minimo" ADD CONSTRAINT "stock_minimo_updated_by_usuario_id_fk" FOREIGN KEY ("updated_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_minimo_sku_idx" ON "erp"."stock_minimo" USING btree ("sku_id");--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015). Quitar un
-- mínimo borra la fila (inventario.md 16.6; la baja queda en la auditoría, la escribe core).
-- aspire_analytics no lee `erp` (ADR 0017): tendrá su vista en `analytics` cuando haga falta.
GRANT DELETE ON "erp"."stock_minimo" TO aspire_app;

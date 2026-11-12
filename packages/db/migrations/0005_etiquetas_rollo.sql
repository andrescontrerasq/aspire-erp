ALTER TABLE "erp"."empresa" ADD COLUMN "etiqueta_columnas" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "etiqueta_margen_mm" numeric(3, 1) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "etiqueta_separacion_mm" numeric(3, 1) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD CONSTRAINT "empresa_etiqueta_rollo" CHECK ("erp"."empresa"."etiqueta_columnas" BETWEEN 1 AND 4
        AND "erp"."empresa"."etiqueta_margen_mm" BETWEEN 0 AND 20
        AND "erp"."empresa"."etiqueta_separacion_mm" BETWEEN 0 AND 20
        AND 2 * "erp"."empresa"."etiqueta_margen_mm" + "erp"."empresa"."etiqueta_columnas" * "erp"."empresa"."etiqueta_ancho_mm"
          + ("erp"."empresa"."etiqueta_columnas" - 1) * "erp"."empresa"."etiqueta_separacion_mm" <= 118);
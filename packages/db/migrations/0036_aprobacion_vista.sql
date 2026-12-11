ALTER TABLE "erp"."aprobacion" ADD COLUMN "vista_por_solicitante_en" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "aprobacion_pedido_sin_ver" ON "erp"."aprobacion" USING btree ("solicitado_por") WHERE "erp"."aprobacion"."pedido_id" IS NOT NULL AND "erp"."aprobacion"."vista_por_solicitante_en" IS NULL AND "erp"."aprobacion"."estado" IN ('aprobada', 'rechazada');--> statement-breakpoint
-- Las respuestas que ya existían se dan por vistas: el aviso del encabezado es solo para las nuevas.
UPDATE "erp"."aprobacion" SET "vista_por_solicitante_en" = "respondida_en" WHERE "pedido_id" IS NOT NULL AND "respondida_en" IS NOT NULL;

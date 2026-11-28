-- Paso 8, entrega D2 (docs/modulos/facturacion.md, revisión del 2026-11-27): qué quedó por hacer
-- tras cada intento. Las filas que ya existan (solo en desarrollo) quedan en «reintentar»: la
-- tabla rechaza UPDATE, así que el valor entra como default al agregar la columna y luego se quita.
ALTER TABLE "erp"."envio_sunat" ADD COLUMN "siguiente" text DEFAULT 'reintentar' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ALTER COLUMN "siguiente" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "erp"."envio_sunat" ADD CONSTRAINT "envio_sunat_siguiente_valido" CHECK (siguiente IN ('nada', 'reintentar', 'consultar', 'dar_de_baja', 'consultar_baja', 'corregir', 'fuera_de_plazo', 'pausar_cola', 'intentos_agotados', 'correlativo_usado', 'baja_rechazada'));

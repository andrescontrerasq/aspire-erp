ALTER TABLE "erp"."venta" DROP CONSTRAINT "venta_canal_valido";--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ALTER COLUMN "sku_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "caja_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "turno_caja_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ALTER COLUMN "sku_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD COLUMN "tipo" text DEFAULT 'producto' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD CONSTRAINT "comprobante_linea_servicio_sin_sku" CHECK ("erp"."comprobante_linea"."sku_id" IS NOT NULL OR "erp"."comprobante_linea"."unidad_medida" = 'ZZ');--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_turno_segun_canal" CHECK (("erp"."venta"."canal" = 'tienda') = ("erp"."venta"."turno_caja_id" IS NOT NULL AND "erp"."venta"."caja_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_canal_valido" CHECK (canal IN ('tienda', 'whatsapp', 'instagram', 'telefono'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_tipo_valido" CHECK (tipo IN ('producto', 'servicio'));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_servicio_sin_sku" CHECK (("erp"."venta_linea"."tipo" = 'producto') = ("erp"."venta_linea"."sku_id" IS NOT NULL)
        AND ("erp"."venta_linea"."tipo" = 'producto' OR ("erp"."venta_linea"."costo_unitario" = 0 AND "erp"."venta_linea"."costo_total" = 0)));
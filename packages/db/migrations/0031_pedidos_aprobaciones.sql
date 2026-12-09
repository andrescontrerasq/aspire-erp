ALTER TABLE "erp"."aprobacion" ADD COLUMN "pedido_id" uuid;--> statement-breakpoint
CREATE INDEX "aprobacion_pedido_idx" ON "erp"."aprobacion" USING btree ("pedido_id");--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_caja_o_pedido" CHECK (NOT ("erp"."aprobacion"."caja_id" IS NOT NULL AND "erp"."aprobacion"."pedido_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_pedido_remota" CHECK ("erp"."aprobacion"."pedido_id" IS NULL OR ("erp"."aprobacion"."canal" = 'remota'
        AND "erp"."aprobacion"."tipo" IN ('descuento_sobre_tope', 'venta_bajo_costo')));
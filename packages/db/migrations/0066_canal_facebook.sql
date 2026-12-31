-- Facebook como canal de los pedidos por mensaje y de su venta (pedidos-mensaje.md, 17.3).
-- Solo amplía dos CHECK: no toca filas.
ALTER TABLE "erp"."pedido_mensaje" DROP CONSTRAINT "pedido_canal_valido";--> statement-breakpoint
ALTER TABLE "erp"."venta" DROP CONSTRAINT "venta_canal_valido";--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_canal_valido" CHECK (canal IN ('whatsapp', 'instagram', 'facebook', 'telefono'));--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_canal_valido" CHECK (canal IN ('tienda', 'whatsapp', 'instagram', 'facebook', 'telefono', 'web'));

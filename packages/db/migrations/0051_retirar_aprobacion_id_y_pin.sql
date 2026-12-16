-- Plan 0051 (pedidos-mensaje.md §15.6, aprobado 2026-12-16): retirar
-- pedido_mensaje_linea.aprobacion_id (sin uso desde la sección 15: las aprobaciones del pedido
-- viven en aprobacion.pedido_id) y las columnas del PIN de usuario sin uso desde la 0045.
-- Antes de borrar, cada línea con aprobacion_id queda en la auditoría para no perder el rastro.
INSERT INTO "auditoria"."registro" (usuario_id, accion, entidad, entidad_id, antes, despues)
  SELECT NULL, 'modificar', 'pedido_mensaje_linea', l.id,
    jsonb_build_object('pedido_id', l.pedido_id, 'aprobacion_id', l.aprobacion_id),
    jsonb_build_object('motivo', 'linea_aprobacion_retirada', 'migracion', '0051')
  FROM "erp"."pedido_mensaje_linea" l
  WHERE l.aprobacion_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "erp"."usuario" DROP CONSTRAINT "usuario_intentos_no_negativos";--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" DROP CONSTRAINT "pedido_mensaje_linea_aprobacion_id_aprobacion_id_fk";
--> statement-breakpoint
DROP INDEX "erp"."pedido_linea_aprobacion";--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" DROP COLUMN "aprobacion_id";--> statement-breakpoint
ALTER TABLE "erp"."usuario" DROP COLUMN "pin_intentos_fallidos";--> statement-breakpoint
ALTER TABLE "erp"."usuario" DROP COLUMN "pin_bloqueado_hasta";--> statement-breakpoint
ALTER TABLE "erp"."usuario" ADD CONSTRAINT "usuario_intentos_no_negativos" CHECK ("erp"."usuario"."intentos_fallidos" >= 0);

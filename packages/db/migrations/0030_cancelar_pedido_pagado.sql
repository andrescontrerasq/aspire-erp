ALTER TABLE "erp"."pedido_mensaje" DROP CONSTRAINT "pedido_venta_si_pagado";--> statement-breakpoint
ALTER TABLE "erp"."comprobante" DROP CONSTRAINT "comprobante_motivo_nota_valido";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_motivo_valido";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_condiciones";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_reembolso_solo_falla";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_reembolso_o_saldo";--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_venta_si_pagado" CHECK (("erp"."pedido_mensaje"."estado" IN ('pagado', 'despachado')) = ("erp"."pedido_mensaje"."venta_id" IS NOT NULL) OR "erp"."pedido_mensaje"."estado" = 'cancelado');--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_motivo_nota_valido" CHECK ("erp"."comprobante"."motivo_nota" IS NULL OR motivo_nota IN ('01', '06', '07'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_cancelacion_reembolsada" CHECK ("erp"."devolucion"."motivo" <> 'cancelacion'
        OR ("erp"."devolucion"."reembolso_medio_pago" IN ('yape', 'plin') AND "erp"."devolucion"."turno_caja_id" IS NULL
          AND "erp"."devolucion"."tipo" = 'total'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_motivo_valido" CHECK (motivo IN ('cambio', 'falla', 'cancelacion'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_condiciones" CHECK ("erp"."devolucion"."condiciones_confirmadas" OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_reembolso_solo_falla" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_reembolso_o_saldo" CHECK (CASE WHEN "erp"."devolucion"."reembolso_medio_pago" IS NULL
        THEN "erp"."devolucion"."saldo_vence_en" IS NOT NULL AND "erp"."devolucion"."reembolso_monto" IS NULL
          AND "erp"."devolucion"."reembolso_numero_operacion" IS NULL AND "erp"."devolucion"."turno_caja_id" IS NULL
        ELSE "erp"."devolucion"."saldo_vence_en" IS NULL AND "erp"."devolucion"."reembolso_monto" = "erp"."devolucion"."total"
          AND ("erp"."devolucion"."turno_caja_id" IS NOT NULL OR "erp"."devolucion"."reembolso_medio_pago" <> 'efectivo')
          AND ("erp"."devolucion"."reembolso_medio_pago" = 'efectivo') = ("erp"."devolucion"."reembolso_numero_operacion" IS NULL)
      END);--> statement-breakpoint
-- Un pedido pagado que todavía no salió se puede cancelar (pedidos-mensaje.md, sección 14): pasa
-- de `pagado` a `cancelado` y solo cambian el estado, el motivo y la hora.
CREATE OR REPLACE FUNCTION "erp"."pedido_mensaje_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.pedido_mensaje no se borra: se cancela con motivo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.estado <> OLD.estado AND NOT (
       (OLD.estado = 'nuevo' AND NEW.estado IN ('esperando_pago', 'cancelado'))
    OR (OLD.estado = 'esperando_pago' AND NEW.estado IN ('pagado', 'vencido', 'cancelado'))
    OR (OLD.estado = 'pagado' AND NEW.estado IN ('despachado', 'cancelado'))
    OR (OLD.estado = 'vencido' AND NEW.estado IN ('esperando_pago', 'cancelado'))
  ) THEN
    RAISE EXCEPTION 'erp.pedido_mensaje: de % a % no es un cambio de estado válido',
      OLD.estado, NEW.estado
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.estado IN ('cancelado', 'despachado') AND NEW.estado = OLD.estado THEN
    RAISE EXCEPTION 'erp.pedido_mensaje % es terminal: no se edita', OLD.estado
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Enviado a pago o más allá: lo que se mandó a la cliente no cambia en silencio.
  IF OLD.estado <> 'nuevo' AND
     (to_jsonb(NEW) - ARRAY['estado', 'cliente_id', 'courier', 'guia_courier', 'venta_id',
        'enviado_a_pago_en', 'vence_en', 'motivo_cancelacion', 'despachado_por',
        'despachado_en', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['estado', 'cliente_id', 'courier', 'guia_courier', 'venta_id',
        'enviado_a_pago_en', 'vence_en', 'motivo_cancelacion', 'despachado_por',
        'despachado_en', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.pedido_mensaje: un pedido enviado a pago no se edita (cancélalo y crea otro)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Con venta, el pedido solo cambia por el despacho o por su cancelación.
  IF OLD.estado IN ('pagado', 'despachado') AND
     (to_jsonb(NEW) - ARRAY['estado', 'courier', 'guia_courier', 'despachado_por',
        'despachado_en', 'motivo_cancelacion', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['estado', 'courier', 'guia_courier', 'despachado_por',
        'despachado_en', 'motivo_cancelacion', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.pedido_mensaje pagado: solo cambia por el despacho o la cancelación'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

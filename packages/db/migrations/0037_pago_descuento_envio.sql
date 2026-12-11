-- El cupón en el pedido por mensaje (cupones.md P21, CU-11): el total del pedido resta el
-- descuento del envío gratis. Reemplaza la función de la 0024 (la única que la define) y le da a
-- aspire_app las dos columnas del cupón que core guarda al editar un pedido nuevo (la 0035 las
-- agregó, pero el permiso de UPDATE de la 0024 es por columna).

-- 1. El pago: monto exacto al total del pedido (líneas + envío − descuento del envío) y quien
--    confirma no es quien lo creó ni lo atendió.
CREATE OR REPLACE FUNCTION "erp"."pedido_mensaje_pago_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_pedido "erp"."pedido_mensaje"%ROWTYPE;
  v_total numeric(14,2);
BEGIN
  SELECT * INTO v_pedido FROM "erp"."pedido_mensaje" WHERE id = NEW.pedido_id;
  IF v_pedido.estado NOT IN ('esperando_pago', 'pagado') THEN
    RAISE EXCEPTION 'Solo se confirma el pago de un pedido esperando pago'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(total), 0) + v_pedido.costo_envio - v_pedido.descuento_envio INTO v_total
    FROM "erp"."pedido_mensaje_linea" WHERE pedido_id = NEW.pedido_id;
  IF NEW.monto <> v_total THEN
    RAISE EXCEPTION 'El monto del pago (%) debe ser igual al total del pedido (%)', NEW.monto, v_total
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.confirmado_por IS NOT NULL
     AND NEW.confirmado_por IN (v_pedido.created_by, v_pedido.atendido_por) THEN
    RAISE EXCEPTION 'Quien creó o atendió el pedido no confirma su pago'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 2. Editar un pedido nuevo cambia su cupón y el descuento del envío.
GRANT UPDATE ("cupon_id", "descuento_envio") ON "erp"."pedido_mensaje" TO aspire_app;

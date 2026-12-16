-- Canje de puntos en el pedido por chat (docs/modulos/puntos.md, regla 18; entrega 7.1c-3).
-- El pedido no guarda el canje en sus líneas: es el `puntos_canje` reservado para el pedido. El
-- pago debe ser igual al total del pedido menos ese canje (líneas + envío − descuento del envío −
-- canje reservado). Solo cambia la función del trigger de 0037; los datos no cambian.
CREATE OR REPLACE FUNCTION "erp"."pedido_mensaje_pago_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_pedido "erp"."pedido_mensaje"%ROWTYPE;
  v_total numeric(14,2);
  v_canje numeric(14,2);
BEGIN
  SELECT * INTO v_pedido FROM "erp"."pedido_mensaje" WHERE id = NEW.pedido_id;
  IF v_pedido.estado NOT IN ('esperando_pago', 'pagado') THEN
    RAISE EXCEPTION 'Solo se confirma el pago de un pedido esperando pago'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(monto), 0) INTO v_canje
    FROM "erp"."puntos_canje"
    WHERE pedido_mensaje_id = NEW.pedido_id AND estado = 'reservado';
  SELECT coalesce(sum(total), 0) + v_pedido.costo_envio - v_pedido.descuento_envio - v_canje
    INTO v_total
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

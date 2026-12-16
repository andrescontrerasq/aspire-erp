-- Migración 0049 (docs/modulos/puntos.md, sección 10; aprobada por Andrés el 2026-12-16, PP-9 a
-- PP-12): puntos por la API de la tienda (entrega 7.2, W9). La API (aspire_api) no lee ni escribe
-- las tablas de puntos (0047): usa solo las funciones SECURITY DEFINER de abajo, siempre a través
-- del vínculo de «Mis compras» (PP-9). Las reglas (mínimo, múltiplo, tope, orden de los errores)
-- viven en @aspire/core; aquí se repiten solo las que protegen el dinero, por si alguien llamara a
-- la función sin pasar por core: el saldo disponible, el valor del punto y el tope.
--
-- 1. Cuándo se confirmó el código: identifica el canje de un pago tardío (PP-11). Los canjes ya
--    reservados o aplicados toman su última actualización.
ALTER TABLE "erp"."puntos_canje" ADD COLUMN "reservado_en" timestamp with time zone;--> statement-breakpoint
UPDATE "erp"."puntos_canje" SET "reservado_en" = "updated_at"
  WHERE "estado" IN ('reservado', 'aplicado');--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_reservado_en" CHECK ("erp"."puntos_canje"."estado" = 'pedido' OR "erp"."puntos_canje"."reservado_en" IS NOT NULL OR "erp"."puntos_canje"."estado" = 'liberado');--> statement-breakpoint
-- ── Reglas compartidas (solo las usan las funciones de abajo) ───────────────────────────────
-- La ficha vinculada a la cuenta web (regla 2 de la sección 10), o NULL.
CREATE FUNCTION "erp"."puntos_web_ficha"(p_cliente_web_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT w.cliente_id FROM "erp"."cliente_vinculo_web" w
    JOIN "erp"."cliente" c ON c.id = w.cliente_id AND c.tipo_documento <> '0'
    WHERE w.cliente_web_id = p_cliente_web_id AND w.desvinculado_en IS NULL
$$;
--> statement-breakpoint
-- Espejo de `saldoPuntos` de @aspire/core (puntos-web.integracion.test.ts revisa que den lo mismo):
-- la suma de los movimientos, menos lo que aún no se libera, menos lo reservado en otros canjes.
CREATE FUNCTION "erp"."puntos_disponible"(p_cuenta_id uuid, p_excluir_canje uuid)
RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT (coalesce((SELECT sum(m.puntos) FROM "erp"."puntos_movimiento" m
      WHERE m.cuenta_id = p_cuenta_id AND m.disponible_desde <= now()), 0)
    - coalesce((SELECT sum(k.puntos) FROM "erp"."puntos_canje" k
      WHERE k.cuenta_id = p_cuenta_id AND k.estado = 'reservado'
        AND k.id IS DISTINCT FROM p_excluir_canje), 0))::integer
$$;
--> statement-breakpoint
-- El valor del punto y el tope vigentes; sin parámetros guardados, los de la spec (espejo de
-- `PARAMETROS_PUNTOS_POR_DEFECTO`).
CREATE FUNCTION "erp"."puntos_valor_y_tope"()
RETURNS TABLE (valor_punto numeric, tope_porcentaje integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(v.valor_punto, 0.02), coalesce(v.tope_porcentaje, 30)
  FROM (SELECT 1) uno
  LEFT JOIN LATERAL (SELECT p.valor_punto, p.tope_porcentaje FROM "erp"."puntos_parametro" p
    WHERE p.vigente_desde <= now() AND (p.vigente_hasta IS NULL OR p.vigente_hasta > now())
    ORDER BY p.vigente_desde DESC LIMIT 1) v ON true
$$;
--> statement-breakpoint
-- ── Funciones de la API (aspire_api) ────────────────────────────────────────────────────────
-- Corren con los permisos de su dueño (aspire_migrator) y el search_path fijo, como las de la
-- 0041 y la 0044. Ninguna devuelve el documento, el correo (solo enmascarado) ni el hash.
--
-- Lo que @aspire/core necesita para decidir: la ficha (solo su tipo de documento), si tiene correo
-- verificable, la cuenta, sus movimientos y lo reservado, los parámetros vigentes y, con
-- `p_numero`, el pedido web de ESA cuenta web (otra cuenta = sin pedido, 404). Con `p_bloquear`,
-- bloquea el pedido y luego la cuenta (el orden de la venta y del pago).
CREATE FUNCTION "erp"."puntos_web_leer"(p_cliente_web_id uuid, p_numero text, p_bloquear boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_ficha record;
  v_pedido record;
  v_cuenta record;
  v_pedido_json jsonb := NULL;
  v_cuenta_json jsonb := NULL;
BEGIN
  IF p_cliente_web_id IS NULL THEN
    RAISE EXCEPTION 'Falta la cuenta web' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_cliente := "erp"."puntos_web_ficha"(p_cliente_web_id);
  IF v_cliente IS NULL THEN RETURN jsonb_build_object('vinculado', false); END IF;
  SELECT c.tipo_documento, c.numero_documento INTO v_ficha
    FROM "erp"."cliente" c WHERE c.id = v_cliente;

  IF p_numero IS NOT NULL THEN
    IF p_bloquear THEN
      SELECT p.id, p.estado, p.vence_en, p.total, p.tipo_documento, p.numero_documento INTO v_pedido
        FROM "erp"."pedido_web" p
        WHERE p.numero = p_numero AND p.cliente_web_id = p_cliente_web_id
        FOR UPDATE;
    ELSE
      SELECT p.id, p.estado, p.vence_en, p.total, p.tipo_documento, p.numero_documento INTO v_pedido
        FROM "erp"."pedido_web" p
        WHERE p.numero = p_numero AND p.cliente_web_id = p_cliente_web_id;
    END IF;
    IF FOUND THEN
      v_pedido_json := jsonb_build_object(
        'id', v_pedido.id,
        'estado', v_pedido.estado,
        'vence_en', v_pedido.vence_en,
        'total', v_pedido.total::text,
        'documento_coincide', v_pedido.tipo_documento = v_ficha.tipo_documento
          AND v_pedido.numero_documento = v_ficha.numero_documento,
        'productos', coalesce((SELECT jsonb_agg(l.total::text ORDER BY l.created_at, l.id)
          FROM "erp"."pedido_web_linea" l WHERE l.pedido_id = v_pedido.id), '[]'::jsonb),
        'reservado', (SELECT jsonb_build_object('id', k.id, 'puntos', k.puntos, 'monto', k.monto::text)
          FROM "erp"."puntos_canje" k
          WHERE k.pedido_web_id = v_pedido.id AND k.estado = 'reservado'
          ORDER BY k.updated_at DESC LIMIT 1),
        'codigo', (SELECT jsonb_build_object('id', k.id, 'puntos', k.puntos, 'monto', k.monto::text)
          FROM "erp"."puntos_canje" k
          WHERE k.pedido_web_id = v_pedido.id AND k.estado = 'pedido'
          ORDER BY k.created_at DESC, k.id DESC LIMIT 1));
    END IF;
  END IF;

  IF p_bloquear THEN
    SELECT k.id, k.retirado_en INTO v_cuenta FROM "erp"."puntos_cuenta" k
      WHERE k.cliente_id = v_cliente FOR UPDATE;
  ELSE
    SELECT k.id, k.retirado_en INTO v_cuenta FROM "erp"."puntos_cuenta" k
      WHERE k.cliente_id = v_cliente;
  END IF;
  IF FOUND THEN
    v_cuenta_json := jsonb_build_object(
      'id', v_cuenta.id,
      'retirada', v_cuenta.retirado_en IS NOT NULL,
      'movimientos', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'puntos', m.puntos, 'disponible_desde', m.disponible_desde))
        FROM "erp"."puntos_movimiento" m WHERE m.cuenta_id = v_cuenta.id), '[]'::jsonb),
      'reservado', coalesce((SELECT sum(k.puntos) FROM "erp"."puntos_canje" k
        WHERE k.cuenta_id = v_cuenta.id AND k.estado = 'reservado'), 0));
  END IF;

  RETURN jsonb_build_object(
    'vinculado', true,
    'tipo_documento', v_ficha.tipo_documento,
    'correo_verificable', "erp"."cliente_correo_verificable"(v_cliente) IS NOT NULL,
    'cuenta', v_cuenta_json,
    'parametros', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'puntos_por_sol', p.puntos_por_sol, 'valor_punto', p.valor_punto::text,
        'minimo_canje', p.minimo_canje, 'multiplo_canje', p.multiplo_canje,
        'tope_porcentaje', p.tope_porcentaje, 'dias_disponible', p.dias_disponible,
        'dias_vencer', p.dias_vencer, 'dias_aviso', p.dias_aviso,
        'vigente_desde', p.vigente_desde, 'vigente_hasta', p.vigente_hasta)
        ORDER BY p.vigente_desde DESC)
      FROM (SELECT * FROM "erp"."puntos_parametro" q WHERE q.vigente_desde <= now()
        ORDER BY q.vigente_desde DESC LIMIT 2) p), '[]'::jsonb),
    'pedido', v_pedido_json);
END;
$$;
--> statement-breakpoint
-- POST /v1/clientes/{cliente_web_id}/puntos/inscripcion (regla 1, P4): inscribe la ficha vinculada
-- por la web (sin usuario) o reabre su cuenta retirada (PP-2), con el correo de los términos si la
-- ficha tiene correo. `ya_inscrito` o `sin_vinculo`; el documento lo revisó @aspire/core.
CREATE FUNCTION "erp"."puntos_web_inscribir"(p_cliente_web_id uuid, p_terminos_version text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_ficha record;
  v_cuenta record;
  v_id uuid;
BEGIN
  IF p_cliente_web_id IS NULL OR btrim(coalesce(p_terminos_version, '')) = ''
      OR length(p_terminos_version) > 40 THEN
    RAISE EXCEPTION 'Parámetros inválidos para inscribir' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_cliente := "erp"."puntos_web_ficha"(p_cliente_web_id);
  IF v_cliente IS NULL THEN RETURN 'sin_vinculo'; END IF;
  SELECT c.tipo_documento, c.email, c.activo INTO v_ficha
    FROM "erp"."cliente" c WHERE c.id = v_cliente FOR UPDATE;
  IF v_ficha.tipo_documento NOT IN ('1', '4') OR NOT v_ficha.activo THEN
    RAISE EXCEPTION 'Solo se inscribe una ficha activa con DNI o carné de extranjería'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT k.id, k.retirado_en INTO v_cuenta FROM "erp"."puntos_cuenta" k
    WHERE k.cliente_id = v_cliente FOR UPDATE;
  IF FOUND AND v_cuenta.retirado_en IS NULL THEN RETURN 'ya_inscrito'; END IF;
  IF FOUND THEN
    UPDATE "erp"."puntos_cuenta" SET terminos_version = p_terminos_version, inscrito_en = now(),
        inscrito_por = NULL, canal = 'web', retirado_en = NULL, updated_at = now()
      WHERE id = v_cuenta.id;
    v_id := v_cuenta.id;
  ELSE
    INSERT INTO "erp"."puntos_cuenta" (cliente_id, terminos_version, inscrito_por, canal)
      VALUES (v_cliente, p_terminos_version, NULL, 'web')
      RETURNING id INTO v_id;
  END IF;
  IF btrim(coalesce(v_ficha.email, '')) <> '' THEN
    INSERT INTO "erp"."correo" (tipo, entidad, entidad_id, para)
      VALUES ('terminos_puntos', 'puntos_cuenta', v_id, btrim(v_ficha.email));
  END IF;
  INSERT INTO "auditoria"."registro" (usuario_id, accion, entidad, entidad_id, despues)
    VALUES (NULL, CASE WHEN v_cuenta.id IS NULL THEN 'crear' ELSE 'reactivar' END,
      'puntos_cuenta', v_id,
      jsonb_build_object('terminos', p_terminos_version, 'canal', 'web'));
  RETURN 'inscrito';
END;
$$;
--> statement-breakpoint
-- POST /v1/pedidos/{id}/puntos (reglas 13, 17 y 18; PP-10): guarda el código (su hash, atado al id
-- del canje) para el pedido web de esa cuenta y encola el correo con el código cifrado. Suelta el
-- código pedido y sin confirmar de la cuenta (uno a la vez). `enviado` con el correo enmascarado,
-- `sin_correo` o `limite` (5 por cuenta web por hora, sección 10, regla 5 de la API). Lo demás ya
-- lo revisó @aspire/core con el pedido y la cuenta bloqueados: si no se cumple, es un error.
CREATE FUNCTION "erp"."puntos_web_pedir_canje"(
  p_cliente_web_id uuid, p_numero text, p_canje_id uuid, p_puntos integer, p_monto numeric,
  p_codigo_hash text, p_codigo_cifrado text, p_minutos_vigencia integer, p_max_por_hora integer)
RETURNS TABLE (resultado text, correo_enmascarado text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_pedido record;
  v_cuenta record;
  v_correo text;
  v_productos numeric;
  v_param record;
BEGIN
  IF p_cliente_web_id IS NULL OR p_canje_id IS NULL OR p_puntos IS NULL OR p_puntos <= 0
      OR p_monto IS NULL OR p_monto <= 0 OR p_monto <> round(p_monto, 2)
      OR btrim(coalesce(p_codigo_hash, '')) = '' OR btrim(coalesce(p_codigo_cifrado, '')) = ''
      OR p_minutos_vigencia NOT BETWEEN 1 AND 60 OR p_max_por_hora NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Parámetros inválidos para pedir el código de puntos'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_cliente := "erp"."puntos_web_ficha"(p_cliente_web_id);
  SELECT p.id, p.estado, p.vence_en, p.tipo_documento, p.numero_documento INTO v_pedido
    FROM "erp"."pedido_web" p
    WHERE p.numero = p_numero AND p.cliente_web_id = p_cliente_web_id
    FOR UPDATE;
  IF v_cliente IS NULL OR NOT FOUND OR v_pedido.estado <> 'esperando_pago'
      OR v_pedido.vence_en <= now()
      OR NOT EXISTS (SELECT 1 FROM "erp"."cliente" c WHERE c.id = v_cliente
        AND c.tipo_documento = v_pedido.tipo_documento
        AND c.numero_documento = v_pedido.numero_documento) THEN
    RAISE EXCEPTION 'El pedido no admite un canje de esa cuenta web' USING ERRCODE = 'check_violation';
  END IF;
  SELECT k.id, k.retirado_en INTO v_cuenta FROM "erp"."puntos_cuenta" k
    WHERE k.cliente_id = v_cliente FOR UPDATE;
  IF NOT FOUND OR v_cuenta.retirado_en IS NOT NULL THEN
    RAISE EXCEPTION 'La ficha no está en el programa' USING ERRCODE = 'check_violation';
  END IF;
  v_correo := "erp"."cliente_correo_verificable"(v_cliente);
  IF v_correo IS NULL THEN
    RETURN QUERY SELECT 'sin_correo'::text, NULL::text;
    RETURN;
  END IF;
  IF (SELECT count(*) FROM "erp"."puntos_canje" k
        JOIN "erp"."pedido_web" p ON p.id = k.pedido_web_id
        WHERE p.cliente_web_id = p_cliente_web_id AND k.created_at > now() - interval '1 hour')
      >= p_max_por_hora THEN
    RETURN QUERY SELECT 'limite'::text, NULL::text;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM "erp"."puntos_canje" k
      WHERE k.pedido_web_id = v_pedido.id AND k.estado = 'reservado') THEN
    RAISE EXCEPTION 'El pedido ya tiene un canje reservado' USING ERRCODE = 'check_violation';
  END IF;

  -- Uno a la vez: el código pedido antes por la cuenta (en caja, chat o web) queda liberado.
  UPDATE "erp"."puntos_canje" k SET estado = 'liberado', updated_at = now()
    WHERE k.cuenta_id = v_cuenta.id AND k.estado = 'pedido';

  -- Lo que protege el dinero: el saldo, el valor del punto y el tope (reglas 12 a 14).
  SELECT * INTO v_param FROM "erp"."puntos_valor_y_tope"();
  SELECT coalesce(sum(l.total), 0) INTO v_productos
    FROM "erp"."pedido_web_linea" l WHERE l.pedido_id = v_pedido.id;
  IF p_puntos > "erp"."puntos_disponible"(v_cuenta.id, NULL)
      OR p_monto <> p_puntos * v_param.valor_punto
      OR p_monto * 100 > v_productos * v_param.tope_porcentaje THEN
    RAISE EXCEPTION 'El canje no cabe en el saldo o en el tope' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO "erp"."puntos_canje" (id, cuenta_id, puntos, monto, codigo_hash, vence_codigo_en,
      pedido_web_id, created_by)
    VALUES (p_canje_id, v_cuenta.id, p_puntos, p_monto, p_codigo_hash,
      now() + make_interval(mins => p_minutos_vigencia), v_pedido.id, NULL);
  INSERT INTO "erp"."correo" (tipo, entidad, entidad_id, para, codigo_cifrado)
    VALUES ('codigo_puntos', 'puntos_canje', p_canje_id, v_correo, p_codigo_cifrado);
  RETURN QUERY SELECT 'enviado'::text, "erp"."enmascarar_correo"(v_correo);
END;
$$;
--> statement-breakpoint
-- POST /v1/pedidos/{id}/puntos/confirmar (reglas 17 y 18): confirma el código del canje del pedido
-- y reserva los puntos. Mismo orden que `verificarCodigoCanje`: `usado`, `vencido`, `bloqueado` y
-- `incorrecto` (suma un intento). Luego el saldo: si ya no alcanza, `saldo_insuficiente` y el canje
-- se libera. `reservado` trae el total a pagar con el canje. `no_encontrado` si el pedido no es de
-- esa cuenta; `no_editable` si ya no espera el pago; `sin_codigo` si el canje no es del pedido.
CREATE FUNCTION "erp"."puntos_web_confirmar_canje"(
  p_cliente_web_id uuid, p_numero text, p_canje_id uuid, p_codigo_hash text, p_max_intentos integer)
RETURNS TABLE (resultado text, puntos integer, monto numeric, total_a_pagar numeric)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_pedido record;
  v_cuenta_id uuid;
  k record;
BEGIN
  IF p_cliente_web_id IS NULL OR p_canje_id IS NULL OR btrim(coalesce(p_codigo_hash, '')) = ''
      OR p_max_intentos NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Parámetros inválidos para confirmar el código de puntos'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_cliente := "erp"."puntos_web_ficha"(p_cliente_web_id);
  SELECT p.id, p.estado, p.vence_en, p.total INTO v_pedido
    FROM "erp"."pedido_web" p
    WHERE p.numero = p_numero AND p.cliente_web_id = p_cliente_web_id
    FOR UPDATE;
  IF v_cliente IS NULL OR NOT FOUND THEN
    RETURN QUERY SELECT 'no_encontrado'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  IF v_pedido.estado <> 'esperando_pago' OR v_pedido.vence_en <= now() THEN
    RETURN QUERY SELECT 'no_editable'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  -- Primero la cuenta (el orden de siempre), luego el canje.
  SELECT c.id INTO v_cuenta_id FROM "erp"."puntos_cuenta" c
    JOIN "erp"."puntos_canje" x ON x.cuenta_id = c.id
    WHERE x.id = p_canje_id AND x.pedido_web_id = v_pedido.id AND c.cliente_id = v_cliente
    FOR UPDATE OF c;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'sin_codigo'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  SELECT x.id, x.estado, x.intentos, x.vence_codigo_en, x.codigo_hash, x.puntos, x.monto INTO k
    FROM "erp"."puntos_canje" x WHERE x.id = p_canje_id FOR UPDATE;
  IF k.estado <> 'pedido' THEN
    RETURN QUERY SELECT 'usado'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  IF k.vence_codigo_en <= now() THEN
    RETURN QUERY SELECT 'vencido'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  IF k.intentos >= p_max_intentos THEN
    RETURN QUERY SELECT 'bloqueado'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  IF k.codigo_hash IS DISTINCT FROM p_codigo_hash THEN
    UPDATE "erp"."puntos_canje" SET intentos = least(p_max_intentos, intentos + 1),
        updated_at = now()
      WHERE id = k.id;
    RETURN QUERY SELECT 'incorrecto'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  IF k.puntos > "erp"."puntos_disponible"(v_cuenta_id, k.id) THEN
    UPDATE "erp"."puntos_canje" SET estado = 'liberado', updated_at = now() WHERE id = k.id;
    RETURN QUERY SELECT 'saldo_insuficiente'::text, NULL::integer, NULL::numeric, NULL::numeric;
    RETURN;
  END IF;
  UPDATE "erp"."puntos_canje" SET estado = 'reservado', reservado_en = now(), updated_at = now()
    WHERE id = k.id;
  RETURN QUERY SELECT 'reservado'::text, k.puntos, k.monto, v_pedido.total - k.monto;
END;
$$;
--> statement-breakpoint
-- DELETE /v1/pedidos/{id}/puntos: la clienta ya no quiere usar sus puntos en el pedido (el código
-- pedido o el canje reservado se liberan). `quitado`, `no_encontrado` o `no_editable`.
CREATE FUNCTION "erp"."puntos_web_quitar_canje"(p_cliente_web_id uuid, p_numero text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pedido record;
BEGIN
  IF "erp"."puntos_web_ficha"(p_cliente_web_id) IS NULL THEN RETURN 'no_encontrado'; END IF;
  SELECT p.id, p.estado, p.vence_en INTO v_pedido
    FROM "erp"."pedido_web" p
    WHERE p.numero = p_numero AND p.cliente_web_id = p_cliente_web_id
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'no_encontrado'; END IF;
  IF v_pedido.estado <> 'esperando_pago' OR v_pedido.vence_en <= now() THEN
    RETURN 'no_editable';
  END IF;
  UPDATE "erp"."puntos_canje" k SET estado = 'liberado', updated_at = now()
    WHERE k.pedido_web_id = v_pedido.id AND k.estado IN ('pedido', 'reservado');
  RETURN 'quitado';
END;
$$;
--> statement-breakpoint
-- La tienda cancela el pedido (PP-12): su reserva de puntos se libera en la misma transacción.
-- Solo suelta los canjes de un pedido ya cancelado o vencido.
CREATE FUNCTION "erp"."pedido_web_liberar_canjes"(p_pedido_id uuid)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_liberados integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "erp"."pedido_web" p
      WHERE p.id = p_pedido_id AND p.estado IN ('cancelado', 'vencido')) THEN
    RETURN 0;
  END IF;
  UPDATE "erp"."puntos_canje" k SET estado = 'liberado', updated_at = now()
    WHERE k.pedido_web_id = p_pedido_id AND k.estado IN ('pedido', 'reservado');
  GET DIAGNOSTICS v_liberados = ROW_COUNT;
  RETURN v_liberados;
END;
$$;
--> statement-breakpoint
-- El total del formulario de pago baja con el canje reservado (PP-10; pago-web.md P3: el monto lo
-- pone el ERP). Misma firma que en la 0041.
CREATE OR REPLACE FUNCTION "erp"."pedido_web_para_pago"(p_numero text)
RETURNS TABLE (estado text, vence_en timestamp with time zone, total numeric, correo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT p.estado, p.vence_en,
    CASE WHEN p.estado = 'esperando_pago' AND p.vence_en > now() THEN
      p.total - coalesce((SELECT sum(k.monto) FROM "erp"."puntos_canje" k
        WHERE k.pedido_web_id = p.id AND k.estado = 'reservado'), 0) END,
    CASE WHEN p.estado = 'esperando_pago' AND p.vence_en > now() THEN p.correo END
  FROM "erp"."pedido_web" p
  WHERE p.numero = p_numero
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_ficha"(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_disponible"(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_valor_y_tope"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_leer"(uuid, text, boolean) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_inscribir"(uuid, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_pedir_canje"(uuid, text, uuid, integer, numeric, text, text, integer, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_confirmar_canje"(uuid, text, uuid, text, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."puntos_web_quitar_canje"(uuid, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."pedido_web_liberar_canjes"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."puntos_web_leer"(uuid, text, boolean) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."puntos_web_inscribir"(uuid, text) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."puntos_web_pedir_canje"(uuid, text, uuid, integer, numeric, text, text, integer, integer) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."puntos_web_confirmar_canje"(uuid, text, uuid, text, integer) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."puntos_web_quitar_canje"(uuid, text) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."pedido_web_liberar_canjes"(uuid) TO aspire_api;

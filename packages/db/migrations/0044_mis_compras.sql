-- Migración 0044 («Mis compras», docs/modulos/mis-compras.md, aprobada por Andrés el 2026-12-13;
-- pregunta M5): el vínculo verificado entre la cuenta de la tienda web y la ficha del cliente, el
-- código de 6 dígitos que se manda al correo verificable y el correo `codigo_verificacion` con el
-- código cifrado (el cuerpo no se guarda). La API (aspire_api) no lee cliente, venta ni correo:
-- usa solo las funciones SECURITY DEFINER del final (regla 1, MC-17).
CREATE TABLE "erp"."cliente_codigo_web" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"cliente_web_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"correo_enmascarado" text NOT NULL,
	"vence_en" timestamp with time zone NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"usado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cliente_codigo_web_intentos" CHECK ("erp"."cliente_codigo_web"."intentos" >= 0),
	CONSTRAINT "cliente_codigo_web_vence_despues" CHECK ("erp"."cliente_codigo_web"."vence_en" >= "erp"."cliente_codigo_web"."created_at")
);
--> statement-breakpoint
CREATE TABLE "erp"."cliente_vinculo_web" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"cliente_web_id" uuid NOT NULL,
	"vinculado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"desvinculado_en" timestamp with time zone,
	CONSTRAINT "cliente_vinculo_web_fechas" CHECK ("erp"."cliente_vinculo_web"."desvinculado_en" IS NULL OR "erp"."cliente_vinculo_web"."desvinculado_en" >= "erp"."cliente_vinculo_web"."vinculado_en")
);
--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_entidad_valida";--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD COLUMN "codigo_cifrado" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente_codigo_web" ADD CONSTRAINT "cliente_codigo_web_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_vinculo_web" ADD CONSTRAINT "cliente_vinculo_web_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_codigo_web_cuenta_idx" ON "erp"."cliente_codigo_web" USING btree ("cliente_web_id","created_at");--> statement-breakpoint
CREATE INDEX "cliente_codigo_web_cliente_idx" ON "erp"."cliente_codigo_web" USING btree ("cliente_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cliente_vinculo_web_cliente_vivo" ON "erp"."cliente_vinculo_web" USING btree ("cliente_id") WHERE "erp"."cliente_vinculo_web"."desvinculado_en" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cliente_vinculo_web_cuenta_viva" ON "erp"."cliente_vinculo_web" USING btree ("cliente_web_id") WHERE "erp"."cliente_vinculo_web"."desvinculado_en" IS NULL;--> statement-breakpoint
CREATE INDEX "cliente_vinculo_web_cliente_idx" ON "erp"."cliente_vinculo_web" USING btree ("cliente_id");--> statement-breakpoint
CREATE UNIQUE INDEX "correo_uno_por_codigo" ON "erp"."correo" USING btree ("entidad_id") WHERE "erp"."correo"."entidad" = 'cliente_codigo_web';--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_codigo_cifrado" CHECK (CASE WHEN "erp"."correo"."tipo" = 'codigo_verificacion'
        THEN "erp"."correo"."entidad" = 'cliente_codigo_web'
          AND ("erp"."correo"."estado" = 'pendiente') = ("erp"."correo"."codigo_cifrado" IS NOT NULL)
        ELSE "erp"."correo"."entidad" <> 'cliente_codigo_web' AND "erp"."correo"."codigo_cifrado" IS NULL END);--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_tipo_valido" CHECK (tipo IN ('pedido_confirmado', 'comprobante', 'pedido_despachado', 'listo_para_recoger', 'recordatorio_recojo', 'pedido_cancelado', 'alerta_tienda', 'codigo_verificacion'));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_entidad_valida" CHECK (entidad IN ('pedido_web', 'alerta', 'cliente_codigo_web'));--> statement-breakpoint
-- ── Permisos de aspire_app (el ERP y el worker) ─────────────────────────────────────────────
-- Recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015); aquí se recortan. El
-- vínculo y el código los escriben solo las funciones de la API; el ERP lee el vínculo (la marca
-- «Vinculada a la web desde …» de la ficha) y `admin` lo cierra (regla 9). Del código, el worker
-- lee si sigue vigente al mandar el correo (el hash es un HMAC con la clave del ERP: sin ella no
-- sirve, y quien la tiene ya puede descifrar el correo pendiente).
REVOKE ALL ON "erp"."cliente_vinculo_web", "erp"."cliente_codigo_web" FROM aspire_app;
--> statement-breakpoint
GRANT SELECT ON "erp"."cliente_vinculo_web" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("desvinculado_en") ON "erp"."cliente_vinculo_web" TO aspire_app;
--> statement-breakpoint
GRANT SELECT ON "erp"."cliente_codigo_web" TO aspire_app;
--> statement-breakpoint
-- El worker borra el código cifrado al mandar el correo o al darlo por fallido.
GRANT UPDATE ("codigo_cifrado") ON "erp"."correo" TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON "erp"."cliente_vinculo_web", "erp"."cliente_codigo_web" FROM aspire_api, aspire_analytics;
--> statement-breakpoint
-- ── Reglas compartidas (no las ejecuta nadie fuera de las funciones de abajo) ──────────────
-- Regla 3, espejo de `correoVerificable` de @aspire/core (mis-compras.integracion.test.ts revisa
-- que den lo mismo): el último correo que puso el ERP; si nunca lo cambió el ERP, el de la
-- creación de la ficha, salvo que se haya creado por la web. `sin_dato` (fichas anteriores a la
-- 0032, todas del ERP) cuenta como del ERP.
CREATE FUNCTION "erp"."cliente_correo_verificable"(p_cliente_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_canal text;
  v_actual text;
  v_valor text;
BEGIN
  SELECT c.canal_origen, c.email INTO v_canal, v_actual
    FROM "erp"."cliente" c WHERE c.id = p_cliente_id AND c.tipo_documento <> '0';
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT h.valor_nuevo INTO v_valor
    FROM "erp"."cliente_contacto_historial" h
    WHERE h.cliente_id = p_cliente_id AND h.campo = 'email' AND h.origen = 'erp'
    ORDER BY h.cambiado_en DESC, h.id DESC LIMIT 1;
  IF FOUND THEN RETURN nullif(btrim(v_valor), ''); END IF;

  IF v_canal = 'web' THEN RETURN NULL; END IF;

  SELECT h.valor_anterior INTO v_valor
    FROM "erp"."cliente_contacto_historial" h
    WHERE h.cliente_id = p_cliente_id AND h.campo = 'email'
    ORDER BY h.cambiado_en ASC, h.id ASC LIMIT 1;
  IF FOUND THEN RETURN nullif(btrim(v_valor), ''); END IF;
  RETURN nullif(btrim(v_actual), '');
END;
$$;
--> statement-breakpoint
-- Espejo de `enmascararCorreo`: la primera letra y el dominio (`ana@x.pe` → `a**@x.pe`).
CREATE FUNCTION "erp"."enmascarar_correo"(p_correo text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN char_length(u.usuario) <= 1 THEN '*'
      ELSE left(u.usuario, 1) || repeat('*', char_length(u.usuario) - 1) END
    || '@' || u.dominio
  FROM (SELECT
      left(btrim(p_correo), char_length(btrim(p_correo)) - position('@' IN reverse(btrim(p_correo)))) AS usuario,
      right(btrim(p_correo), position('@' IN reverse(btrim(p_correo))) - 1) AS dominio) u
$$;
--> statement-breakpoint
-- ── Funciones de la API (aspire_api) ────────────────────────────────────────────────────────
-- Corren con los permisos de su dueño (aspire_migrator) y el search_path fijo, como las de la
-- 0041. Ninguna devuelve el correo, el documento ni el hash del código.
--
-- POST /v1/clientes/verificacion (regla 2 a 5). Busca la ficha y su correo verificable; si lo hay
-- y no se pasó el límite, vence el código vivo de la cuenta, guarda el nuevo (su hash) y encola el
-- correo con el código cifrado, en la misma transacción. Responde `enviado` con el correo
-- enmascarado, `sin_correo` (no hay ficha o no tiene correo verificable: no se distingue, M4) o
-- `limite`. Las ventanas y los topes los pone @aspire/core.
CREATE FUNCTION "erp"."cliente_web_pedir_codigo"(
  p_cliente_web_id uuid, p_tipo_documento text, p_numero_documento text,
  p_codigo_hash text, p_codigo_cifrado text, p_minutos_vigencia integer,
  p_max_por_documento_hora integer, p_max_por_cuenta_dia integer)
RETURNS TABLE (resultado text, correo_enmascarado text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_correo text;
  v_mascara text;
  v_codigo uuid;
BEGIN
  IF p_cliente_web_id IS NULL OR btrim(coalesce(p_codigo_hash, '')) = ''
      OR btrim(coalesce(p_codigo_cifrado, '')) = ''
      OR p_minutos_vigencia NOT BETWEEN 1 AND 60
      OR p_max_por_documento_hora NOT BETWEEN 1 AND 100
      OR p_max_por_cuenta_dia NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Parámetros inválidos para pedir el código'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT c.id INTO v_cliente FROM "erp"."cliente" c
    WHERE c.tipo_documento = p_tipo_documento AND c.numero_documento = p_numero_documento
      AND c.tipo_documento <> '0';
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'sin_correo'::text, NULL::text;
    RETURN;
  END IF;
  v_correo := "erp"."cliente_correo_verificable"(v_cliente);
  IF v_correo IS NULL THEN
    RETURN QUERY SELECT 'sin_correo'::text, NULL::text;
    RETURN;
  END IF;

  -- Dos pedidos a la vez de la misma ficha o de la misma cuenta se esperan: el tope no se pasa.
  PERFORM pg_advisory_xact_lock(hashtextextended('cliente_codigo_web:ficha:' || v_cliente::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('cliente_codigo_web:cuenta:' || p_cliente_web_id::text, 0));
  IF (SELECT count(*) FROM "erp"."cliente_codigo_web" k
        WHERE k.cliente_id = v_cliente AND k.created_at > now() - interval '1 hour')
        >= p_max_por_documento_hora
      OR (SELECT count(*) FROM "erp"."cliente_codigo_web" k
        WHERE k.cliente_web_id = p_cliente_web_id AND k.created_at > now() - interval '1 day')
        >= p_max_por_cuenta_dia THEN
    RETURN QUERY SELECT 'limite'::text, NULL::text;
    RETURN;
  END IF;

  -- Un código nuevo anula el anterior de esa cuenta (regla 2): vence ahora.
  UPDATE "erp"."cliente_codigo_web" k SET vence_en = now()
    WHERE k.cliente_web_id = p_cliente_web_id AND k.usado_en IS NULL AND k.vence_en > now();

  v_mascara := "erp"."enmascarar_correo"(v_correo);
  INSERT INTO "erp"."cliente_codigo_web"
      (cliente_id, cliente_web_id, codigo_hash, correo_enmascarado, vence_en)
    VALUES (v_cliente, p_cliente_web_id, p_codigo_hash, v_mascara,
      now() + make_interval(mins => p_minutos_vigencia))
    RETURNING id INTO v_codigo;
  INSERT INTO "erp"."correo" (tipo, entidad, entidad_id, para, codigo_cifrado)
    VALUES ('codigo_verificacion', 'cliente_codigo_web', v_codigo, v_correo, p_codigo_cifrado);
  RETURN QUERY SELECT 'enviado'::text, v_mascara;
END;
$$;
--> statement-breakpoint
-- POST /v1/clientes/verificacion/confirmar (reglas 2 y 6). Toma el último código de la cuenta y lo
-- bloquea: `usado`, `agotado` (5 intentos), `vencido`, `incorrecto` (suma un intento; al quinto,
-- `agotado`) o `vinculado`. Al vincular cierra el vínculo vivo de esa ficha (pasa a la nueva
-- cuenta, M3) y el de esa cuenta (una cuenta, una ficha), y lo deja en la auditoría.
CREATE FUNCTION "erp"."cliente_web_confirmar_codigo"(
  p_cliente_web_id uuid, p_codigo_hash text, p_max_intentos integer)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  k record;
  v record;
  v_nuevo uuid;
BEGIN
  IF p_cliente_web_id IS NULL OR btrim(coalesce(p_codigo_hash, '')) = ''
      OR p_max_intentos NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Parámetros inválidos para confirmar el código'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT c.id, c.cliente_id, c.codigo_hash, c.vence_en, c.intentos, c.usado_en INTO k
    FROM "erp"."cliente_codigo_web" c
    WHERE c.cliente_web_id = p_cliente_web_id
    ORDER BY c.created_at DESC, c.id DESC LIMIT 1
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'sin_codigo'; END IF;
  IF k.usado_en IS NOT NULL THEN RETURN 'usado'; END IF;
  IF k.intentos >= p_max_intentos THEN RETURN 'agotado'; END IF;
  IF k.vence_en <= now() THEN RETURN 'vencido'; END IF;

  IF k.codigo_hash IS DISTINCT FROM p_codigo_hash THEN
    UPDATE "erp"."cliente_codigo_web" SET intentos = intentos + 1 WHERE id = k.id;
    RETURN CASE WHEN k.intentos + 1 >= p_max_intentos THEN 'agotado' ELSE 'incorrecto' END;
  END IF;

  UPDATE "erp"."cliente_codigo_web" SET usado_en = now() WHERE id = k.id;

  PERFORM pg_advisory_xact_lock(hashtextextended('cliente_vinculo_web:' || k.cliente_id::text, 0));
  IF EXISTS (SELECT 1 FROM "erp"."cliente_vinculo_web" w
      WHERE w.cliente_id = k.cliente_id AND w.cliente_web_id = p_cliente_web_id
        AND w.desvinculado_en IS NULL) THEN
    RETURN 'vinculado';
  END IF;
  FOR v IN
    UPDATE "erp"."cliente_vinculo_web" w SET desvinculado_en = now()
      WHERE w.desvinculado_en IS NULL
        AND (w.cliente_id = k.cliente_id OR w.cliente_web_id = p_cliente_web_id)
      RETURNING w.id, w.cliente_id, w.cliente_web_id
  LOOP
    INSERT INTO "auditoria"."registro" (usuario_id, accion, entidad, entidad_id, despues)
      VALUES (NULL, 'desactivar', 'cliente_vinculo_web', v.id,
        jsonb_build_object('cliente_id', v.cliente_id, 'origen', 'web',
          'motivo', CASE WHEN v.cliente_id = k.cliente_id THEN 'otra_cuenta' ELSE 'otra_ficha' END));
  END LOOP;
  INSERT INTO "erp"."cliente_vinculo_web" (cliente_id, cliente_web_id)
    VALUES (k.cliente_id, p_cliente_web_id)
    RETURNING id INTO v_nuevo;
  INSERT INTO "auditoria"."registro" (usuario_id, accion, entidad, entidad_id, despues)
    VALUES (NULL, 'crear', 'cliente_vinculo_web', v_nuevo,
      jsonb_build_object('cliente_id', k.cliente_id, 'origen', 'web'));
  RETURN 'vinculado';
END;
$$;
--> statement-breakpoint
-- ¿La cuenta tiene un vínculo vivo? (sin vínculo, `…/compras` responde 404; MC-10 y MC-11).
CREATE FUNCTION "erp"."cliente_web_tiene_vinculo"(p_cliente_web_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM "erp"."cliente_vinculo_web" w
    JOIN "erp"."cliente" c ON c.id = w.cliente_id AND c.tipo_documento <> '0'
    WHERE w.cliente_web_id = p_cliente_web_id AND w.desvinculado_en IS NULL)
$$;
--> statement-breakpoint
-- GET /v1/clientes/{cliente_web_id}/compras (regla 7): las ventas de la ficha vinculada, de la más
-- reciente a la más antigua, desde el cursor (fecha e id de la última venta vista). Sin costo,
-- margen, almacén, proveedor ni quién vendió. Ventas a VARIOS nunca (no son de nadie).
CREATE FUNCTION "erp"."cliente_web_compras"(
  p_cliente_web_id uuid, p_antes_fecha timestamp with time zone, p_antes_id uuid, p_limite integer)
RETURNS TABLE (venta_id uuid, fecha timestamp with time zone, canal text, local text,
  tipo_comprobante text, serie text, correlativo integer, total text, estado text, pedido text,
  lineas jsonb, notas jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT v.id, v.fecha, v.canal, l.nombre,
    cp.tipo_documento::text, cp.serie::text, cp.correlativo, v.total::text, v.estado,
    coalesce(pw.numero, pm.numero),
    coalesce((SELECT jsonb_agg(jsonb_build_object(
        'tipo', vl.tipo, 'producto', pr.nombre, 'talla', ta.codigo, 'color', co.nombre,
        'cantidad', vl.cantidad, 'precio_unitario', vl.precio_unitario::text,
        'descuento', vl.descuento::text, 'total', vl.total::text)
        ORDER BY vl.created_at, vl.id)
      FROM "erp"."venta_linea" vl
      LEFT JOIN "erp"."sku" s ON s.id = vl.sku_id
      LEFT JOIN "erp"."producto" pr ON pr.id = s.producto_id
      LEFT JOIN "erp"."talla" ta ON ta.id = s.talla_id
      LEFT JOIN "erp"."color" co ON co.id = s.color_id
      WHERE vl.venta_id = v.id), '[]'::jsonb),
    coalesce((SELECT jsonb_agg(jsonb_build_object(
        'serie', nc.serie, 'correlativo', nc.correlativo, 'fecha', d.fecha,
        'monto', d.total::text,
        'lineas', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'tipo', vl.tipo, 'producto', pr.nombre, 'talla', ta.codigo, 'color', co.nombre,
            'cantidad', dl.cantidad, 'total', dl.total::text)
            ORDER BY dl.created_at, dl.id)
          FROM "erp"."devolucion_linea" dl
          JOIN "erp"."venta_linea" vl ON vl.id = dl.venta_linea_id
          LEFT JOIN "erp"."sku" s ON s.id = vl.sku_id
          LEFT JOIN "erp"."producto" pr ON pr.id = s.producto_id
          LEFT JOIN "erp"."talla" ta ON ta.id = s.talla_id
          LEFT JOIN "erp"."color" co ON co.id = s.color_id
          WHERE dl.devolucion_id = d.id), '[]'::jsonb))
        ORDER BY d.fecha, d.id)
      FROM "erp"."devolucion" d
      LEFT JOIN "erp"."comprobante" nc ON nc.devolucion_id = d.id AND nc.tipo_documento = '07'
      WHERE d.venta_id = v.id), '[]'::jsonb)
  FROM "erp"."cliente_vinculo_web" w
  JOIN "erp"."cliente" c ON c.id = w.cliente_id AND c.tipo_documento <> '0'
  JOIN "erp"."venta" v ON v.cliente_id = w.cliente_id
  JOIN "erp"."local" l ON l.id = v.local_id
  LEFT JOIN "erp"."comprobante" cp ON cp.venta_id = v.id AND cp.tipo_documento IN ('01', '03')
  LEFT JOIN "erp"."pedido_web" pw ON pw.venta_id = v.id
  LEFT JOIN "erp"."pedido_mensaje" pm ON pm.venta_id = v.id
  WHERE w.cliente_web_id = p_cliente_web_id AND w.desvinculado_en IS NULL
    AND (p_antes_fecha IS NULL OR (v.fecha, v.id) < (p_antes_fecha, p_antes_id))
  ORDER BY v.fecha DESC, v.id DESC
  LIMIT least(greatest(coalesce(p_limite, 20), 1), 50)
$$;
--> statement-breakpoint
-- DELETE /v1/clientes/{cliente_web_id}/vinculo (regla 9): la cuenta se desvincula. Devuelve si
-- había un vínculo vivo; queda en la auditoría.
CREATE FUNCTION "erp"."cliente_web_desvincular"(p_cliente_web_id uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v record;
BEGIN
  UPDATE "erp"."cliente_vinculo_web" w SET desvinculado_en = now()
    WHERE w.cliente_web_id = p_cliente_web_id AND w.desvinculado_en IS NULL
    RETURNING w.id, w.cliente_id INTO v;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO "auditoria"."registro" (usuario_id, accion, entidad, entidad_id, despues)
    VALUES (NULL, 'desactivar', 'cliente_vinculo_web', v.id,
      jsonb_build_object('cliente_id', v.cliente_id, 'origen', 'web', 'motivo', 'cuenta_web'));
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_correo_verificable"(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."enmascarar_correo"(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_web_pedir_codigo"(uuid, text, text, text, text, integer, integer, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_web_confirmar_codigo"(uuid, text, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_web_tiene_vinculo"(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_web_compras"(uuid, timestamp with time zone, uuid, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."cliente_web_desvincular"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."cliente_web_pedir_codigo"(uuid, text, text, text, text, integer, integer, integer) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."cliente_web_confirmar_codigo"(uuid, text, integer) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."cliente_web_tiene_vinculo"(uuid) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."cliente_web_compras"(uuid, timestamp with time zone, uuid, integer) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."cliente_web_desvincular"(uuid) TO aspire_api;

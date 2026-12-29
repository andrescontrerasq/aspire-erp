-- Migración 0063 (docs/modulos/clientes.md, sección 14.7; aprobada por Andrés el 2026-12-29): la
-- anonimización fallaba con cualquier clienta que tuviera un pedido web, porque vacía
-- `cliente_web_id`, que era obligatorio. Ninguna fila cambia al aplicarla.
ALTER TABLE "erp"."pedido_web" ALTER COLUMN "cliente_web_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_cuenta_salvo_anonimizado" CHECK ("erp"."pedido_web"."cliente_web_id" IS NOT NULL OR ("erp"."pedido_web"."nombre" = 'Cliente anonimizado'
        AND "erp"."pedido_web"."correo" = '—' AND "erp"."pedido_web"."telefono" = '—' AND "erp"."pedido_web"."numero_documento" ~ '^0+$'));
--> statement-breakpoint
-- La función de la 0053, igual salvo qué correos se vacían. Conserva su dueño y sus permisos.
CREATE OR REPLACE FUNCTION "erp"."anonimizar_cliente"(p_clientes uuid[], p_usuario uuid, p_ahora timestamptz)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_correos text[];
  v_web uuid[];
  v_n jsonb := '{}'::jsonb;
  v_filas integer;
BEGIN
  IF cardinality(p_clientes) = 0 OR (
    SELECT count(*) FROM "erp"."cliente" c
    WHERE c.id = ANY (p_clientes) AND c.tipo_documento <> '0' AND c.anonimizada_en IS NULL
  ) <> cardinality(p_clientes) THEN
    RAISE EXCEPTION 'Anonimización inválida: ficha inexistente, VARIOS o ya anonimizada'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM "erp"."pedido_mensaje" p WHERE p.cliente_id = ANY (p_clientes)
               AND p.estado IN ('nuevo', 'esperando_pago', 'pagado', 'vencido'))
     OR EXISTS (SELECT 1 FROM "erp"."pedido_web" p WHERE p.cliente_id = ANY (p_clientes)
               AND p.estado IN ('esperando_pago', 'pagado')) THEN
    RAISE EXCEPTION 'Anonimización inválida: pedidos abiertos'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM set_config('erp.anonimizar_cliente', 'on', true);

  SELECT array_agg(DISTINCT lower(c.email)) FILTER (WHERE c.email IS NOT NULL)
    INTO v_correos FROM "erp"."cliente" c WHERE c.id = ANY (p_clientes);
  SELECT array_agg(DISTINCT w) FILTER (WHERE w IS NOT NULL) INTO v_web FROM (
    SELECT c.cliente_web_id AS w FROM "erp"."cliente" c WHERE c.id = ANY (p_clientes)
    UNION SELECT v.cliente_web_id FROM "erp"."cliente_vinculo_web" v
      WHERE v.cliente_id = ANY (p_clientes)
  ) x;

  -- C8: el historial de contacto queda con fecha y quién, sin valores.
  UPDATE "erp"."cliente_contacto_historial" SET valor_anterior = NULL, valor_nuevo = NULL
    WHERE cliente_id = ANY (p_clientes) AND (valor_anterior IS NOT NULL OR valor_nuevo IS NOT NULL);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('cliente_contacto_historial', v_filas);
  UPDATE "erp"."cliente_contacto" SET nota = NULL
    WHERE cliente_id = ANY (p_clientes) AND nota IS NOT NULL;
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('cliente_contacto', v_filas);

  -- S29: las tareas pendientes se descartan; todas quedan sin textos (pueden tener datos).
  UPDATE "erp"."crm_tarea" SET
      motivo = 'Datos anonimizados',
      mensaje = NULL,
      motivo_descarte = CASE WHEN estado = 'hecha' THEN NULL ELSE 'Datos anonimizados' END,
      estado = CASE WHEN estado = 'pendiente' THEN 'descartada' ELSE estado END,
      cerrada_en = coalesce(cerrada_en, p_ahora),
      cerrada_por = CASE WHEN estado = 'pendiente' THEN p_usuario ELSE cerrada_por END,
      updated_at = p_ahora
    WHERE cliente_id = ANY (p_clientes);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('crm_tarea', v_filas);

  -- C9: los pedidos cerrados quedan sin nombre, teléfono ni dirección.
  UPDATE "erp"."pedido_mensaje" SET
      nombre = 'Cliente anonimizado', telefono = '—',
      direccion = CASE WHEN direccion IS NULL THEN NULL ELSE '—' END,
      updated_at = p_ahora
    WHERE cliente_id = ANY (p_clientes);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('pedido_mensaje', v_filas);
  UPDATE "erp"."pedido_web" SET
      nombre = 'Cliente anonimizado', correo = '—', telefono = '—',
      numero_documento = CASE tipo_documento
        WHEN '1' THEN '00000000' WHEN '6' THEN '00000000000' ELSE '000000000' END,
      razon_social = CASE WHEN razon_social IS NULL THEN NULL ELSE 'Cliente anonimizado' END,
      direccion = CASE WHEN direccion IS NULL THEN NULL ELSE '—' END,
      referencia = NULL,
      cliente_web_id = NULL,
      updated_at = p_ahora
    WHERE cliente_id = ANY (p_clientes);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('pedido_web', v_filas);

  -- Correos ya enviados o por enviar: sin destinatario; los que aún no salían ya no salen. Por el
  -- correo de la ficha y por lo que los originó (CA-17): un pedido pudo llevar otro correo.
  UPDATE "erp"."correo" SET
      para = NULL,
      estado = CASE WHEN estado = 'pendiente' THEN 'fallido' ELSE estado END,
      ultimo_error = CASE WHEN estado = 'pendiente' THEN 'Datos anonimizados' ELSE ultimo_error END,
      codigo_cifrado = NULL,
      updated_at = p_ahora
    WHERE para IS NOT NULL AND (
      lower(para) = ANY (coalesce(v_correos, '{}'))
      OR (entidad = 'pedido_web' AND entidad_id IN (
        SELECT p.id FROM "erp"."pedido_web" p WHERE p.cliente_id = ANY (p_clientes)))
      OR (entidad = 'pago_pasarela' AND entidad_id IN (
        SELECT g.id FROM "erp"."pago_pasarela" g
        JOIN "erp"."pedido_web" p ON p.id = g.pedido_web_id
        WHERE p.cliente_id = ANY (p_clientes)))
      OR (entidad = 'cliente_codigo_web' AND entidad_id IN (
        SELECT k.id FROM "erp"."cliente_codigo_web" k WHERE k.cliente_id = ANY (p_clientes)))
      OR (entidad = 'puntos_cuenta' AND entidad_id IN (
        SELECT u.id FROM "erp"."puntos_cuenta" u WHERE u.cliente_id = ANY (p_clientes)))
      OR (entidad = 'puntos_canje' AND entidad_id IN (
        SELECT j.id FROM "erp"."puntos_canje" j
        JOIN "erp"."puntos_cuenta" u ON u.id = j.cuenta_id
        WHERE u.cliente_id = ANY (p_clientes)))
    );
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('correo', v_filas);

  -- C10: vínculo web cerrado y códigos vigentes anulados.
  UPDATE "erp"."cliente_vinculo_web" SET desvinculado_en = greatest(p_ahora, vinculado_en)
    WHERE cliente_id = ANY (p_clientes) AND desvinculado_en IS NULL;
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('cliente_vinculo_web', v_filas);
  UPDATE "erp"."cliente_codigo_web" SET
      correo_enmascarado = '—',
      vence_en = greatest(created_at, least(vence_en, p_ahora))
    WHERE cliente_id = ANY (p_clientes);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('cliente_codigo_web', v_filas);

  -- C7 y CA-P3: la ficha.
  UPDATE "erp"."cliente" SET
      nombre = 'Cliente anonimizado',
      numero_documento = 'ANON-' || id::text,
      telefono = NULL, email = NULL, direccion = NULL, ubigeo = NULL,
      fecha_nacimiento = NULL, consiente_fecha_nacimiento = false,
      consentimiento_fecha_nacimiento_en = NULL,
      acepta_marketing = false, consentimiento_en = NULL,
      lista_precio_id = NULL, activo = false,
      telefono_equivocado = NULL, telefono_normalizado = NULL, nombre_busqueda = NULL,
      cliente_web_id = NULL,
      anonimizada_en = p_ahora, anonimizada_por = p_usuario,
      actualizado_por = p_usuario, updated_at = p_ahora
    WHERE id = ANY (p_clientes);
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  v_n := v_n || jsonb_build_object('cliente', v_filas);

  PERFORM set_config('erp.anonimizar_cliente', '', true);
  RETURN jsonb_build_object('filas', v_n, 'cuentas_web', to_jsonb(coalesce(v_web, '{}'::uuid[])));
END;
$$;

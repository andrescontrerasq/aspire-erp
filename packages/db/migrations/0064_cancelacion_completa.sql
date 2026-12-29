-- Migración 0064 (docs/modulos/clientes.md, sección 14.8; aprobada por Andrés el 2026-12-29):
-- solicitudes de borrado sin ficha, contacto de garantías que se puede borrar y vaciado de los
-- pedidos web que nunca tuvieron ficha. No borra columnas ni cambia ninguna fila al aplicarla.
ALTER TABLE "erp"."garantia_caso" DROP CONSTRAINT "garantia_caso_textos";--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" DROP CONSTRAINT "garantia_caso_contacto";--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ALTER COLUMN "cliente_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ALTER COLUMN "contacto_telefono" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD COLUMN "tipo_documento" char(1);--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD COLUMN "numero_documento" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD COLUMN "correo" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD COLUMN "caso_numero" text;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD COLUMN "filas_vaciadas" integer;--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD COLUMN "contacto_borrado_en" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "pedido_web_documento_sin_ficha" ON "erp"."pedido_web" USING btree ("tipo_documento",upper("numero_documento")) WHERE "erp"."pedido_web"."cliente_id" IS NULL AND "erp"."pedido_web"."cliente_web_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD CONSTRAINT "cliente_solicitud_cancelacion_sin_ficha" CHECK (("erp"."cliente_solicitud_cancelacion"."tipo_documento" IS NULL) = ("erp"."cliente_solicitud_cancelacion"."numero_documento" IS NULL)
        AND CASE WHEN "erp"."cliente_solicitud_cancelacion"."cliente_id" IS NOT NULL OR "erp"."cliente_solicitud_cancelacion"."atendida_en" IS NOT NULL
          THEN num_nonnulls("erp"."cliente_solicitud_cancelacion"."numero_documento", "erp"."cliente_solicitud_cancelacion"."correo", "erp"."cliente_solicitud_cancelacion"."caso_numero") = 0
          ELSE num_nonnulls("erp"."cliente_solicitud_cancelacion"."numero_documento", "erp"."cliente_solicitud_cancelacion"."correo", "erp"."cliente_solicitud_cancelacion"."caso_numero") > 0 END
        AND ("erp"."cliente_solicitud_cancelacion"."filas_vaciadas" IS NOT NULL) = ("erp"."cliente_solicitud_cancelacion"."cliente_id" IS NULL AND "erp"."cliente_solicitud_cancelacion"."atendida_en" IS NOT NULL)
        AND ("erp"."cliente_solicitud_cancelacion"."filas_vaciadas" IS NULL OR "erp"."cliente_solicitud_cancelacion"."filas_vaciadas" >= 0));--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_textos" CHECK (char_length(btrim("erp"."garantia_caso"."falla")) BETWEEN 3 AND 500
        AND char_length("erp"."garantia_caso"."accesorios") <= 500
        AND ("erp"."garantia_caso"."contacto_telefono" IS NULL
          OR char_length(btrim("erp"."garantia_caso"."contacto_telefono")) BETWEEN 6 AND 20));--> statement-breakpoint
ALTER TABLE "erp"."garantia_caso" ADD CONSTRAINT "garantia_caso_contacto" CHECK (CASE WHEN "erp"."garantia_caso"."contacto_borrado_en" IS NULL
          THEN ("erp"."garantia_caso"."cliente_id" IS NULL) = ("erp"."garantia_caso"."contacto_nombre" IS NOT NULL)
            AND "erp"."garantia_caso"."contacto_telefono" IS NOT NULL
          ELSE "erp"."garantia_caso"."contacto_nombre" IS NULL AND "erp"."garantia_caso"."contacto_telefono" IS NULL
            AND "erp"."garantia_caso"."estado" IN ('cerrado', 'anulado') END
        AND ("erp"."garantia_caso"."contacto_nombre" IS NULL OR "erp"."garantia_caso"."consentimiento_contacto"));
--> statement-breakpoint
-- ── Solicitudes: al atenderla, además se vacían los datos con que se buscó (C16). ──────────
CREATE OR REPLACE FUNCTION "erp"."solicitud_cancelacion_solo_atender"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_al_atender text[] := ARRAY['atendida_en', 'atendida_por', 'tipo_documento', 'numero_documento',
    'correo', 'caso_numero', 'filas_vaciadas'];
BEGIN
  -- El CHECK `..._sin_ficha` obliga a que, atendida, esos datos queden nulos.
  IF TG_OP = 'UPDATE' AND OLD.atendida_en IS NULL AND NEW.atendida_en IS NOT NULL
     AND (to_jsonb(NEW) - v_al_atender) = (to_jsonb(OLD) - v_al_atender) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'erp.cliente_solicitud_cancelacion solo se marca atendida una vez'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
GRANT UPDATE ("tipo_documento", "numero_documento", "correo", "caso_numero", "filas_vaciadas")
  ON "erp"."cliente_solicitud_cancelacion" TO aspire_app;
--> statement-breakpoint
-- ── Garantías (C25 y C26): de un caso cerrado o anulado se puede borrar el contacto, una vez y
-- nada más. Lo demás, igual que en la 0058. ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION "erp"."garantia_caso_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  fijas text[] := ARRAY['id', 'numero', 'local_id', 'venta_id', 'venta_linea_id', 'sku_id',
    'numero_serie_id', 'cantidad', 'created_at', 'created_by'];
  de_la_unidad text[] := ARRAY['unidad_destino', 'nota_proveedor_numero', 'nota_proveedor_monto',
    'ajuste_danado_id', 'numero_serie_repuesta_id', 'proveedor_id', 'venta_cambio_id', 'updated_at'];
  del_contacto text[] := ARRAY['contacto_nombre', 'contacto_telefono', 'contacto_borrado_en',
    'updated_at'];
  antes jsonb := to_jsonb(OLD);
  despues jsonb := to_jsonb(NEW);
  c text;
BEGIN
  FOREACH c IN ARRAY fijas LOOP
    IF antes -> c IS DISTINCT FROM despues -> c THEN
      RAISE EXCEPTION 'El caso % no cambia de %', OLD.numero, c
        USING ERRCODE = 'check_violation', CONSTRAINT = 'garantia_caso_datos_fijos';
    END IF;
  END LOOP;
  -- El CHECK `garantia_caso_contacto` obliga a que, borrado, no quede nombre ni teléfono.
  IF OLD.estado IN ('cerrado', 'anulado')
     AND OLD.contacto_borrado_en IS NULL AND NEW.contacto_borrado_en IS NOT NULL
     AND (antes - del_contacto) = (despues - del_contacto) THEN
    RETURN NULL;
  END IF;
  IF OLD.estado = 'anulado'
     OR (OLD.estado = 'cerrado' AND (antes - de_la_unidad) IS DISTINCT FROM (despues - de_la_unidad)) THEN
    RAISE EXCEPTION 'El caso % ya está %: no se edita', OLD.numero, OLD.estado
      USING ERRCODE = 'check_violation', CONSTRAINT = 'garantia_caso_cerrado_no_cambia';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- ── Pedidos web sin ficha (C17 a C20) ──────────────────────────────────────────────────────
-- La llama @aspire/core después de bloquear los pedidos y validar las reglas. Vacía lo mismo que
-- `erp.anonimizar_cliente` en un pedido pagado (C19), con sus correos. Repite aquí lo que protege
-- los datos: solo pedidos sin ficha, sin venta, sin vaciar y sin dinero ni pago abiertos (C18).
CREATE FUNCTION "erp"."vaciar_pedidos_web_sin_ficha"(p_pedidos uuid[], p_ahora timestamptz)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pedidos integer;
  v_correos integer;
BEGIN
  IF (SELECT count(*) FROM "erp"."pedido_web" p
      WHERE p.id = ANY (p_pedidos) AND p.cliente_id IS NULL AND p.venta_id IS NULL
        AND p.cliente_web_id IS NOT NULL
        AND (p.estado IN ('vencido', 'cancelado')
          OR (p.estado = 'esperando_pago' AND p.vence_en <= p_ahora))
     ) <> cardinality(p_pedidos) THEN
    RAISE EXCEPTION 'Vaciado inválido: pedido inexistente, con ficha, abierto o ya vaciado'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM "erp"."pago_pasarela" g WHERE g.pedido_web_id = ANY (p_pedidos)
      AND CASE g.tipo
        WHEN 'cobro' THEN g.resultado IS NULL
          OR (g.resultado = 'a_revisar' AND g.resuelto_en IS NULL)
        ELSE g.estado IN ('pendiente', 'fallida') END) THEN
    RAISE EXCEPTION 'Vaciado inválido: un pago o una devolución sin cerrar'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE "erp"."pedido_web" SET
      nombre = 'Cliente anonimizado', correo = '—', telefono = '—',
      numero_documento = CASE tipo_documento
        WHEN '1' THEN '00000000' WHEN '6' THEN '00000000000' ELSE '000000000' END,
      razon_social = CASE WHEN razon_social IS NULL THEN NULL ELSE 'Cliente anonimizado' END,
      direccion = CASE WHEN direccion IS NULL THEN NULL ELSE '—' END,
      referencia = NULL,
      cliente_web_id = NULL,
      updated_at = p_ahora
    WHERE id = ANY (p_pedidos);
  GET DIAGNOSTICS v_pedidos = ROW_COUNT;
  UPDATE "erp"."correo" SET
      para = NULL,
      estado = CASE WHEN estado = 'pendiente' THEN 'fallido' ELSE estado END,
      ultimo_error = CASE WHEN estado = 'pendiente' THEN 'Datos anonimizados' ELSE ultimo_error END,
      updated_at = p_ahora
    WHERE para IS NOT NULL AND (
      (entidad = 'pedido_web' AND entidad_id = ANY (p_pedidos))
      OR (entidad = 'pago_pasarela' AND entidad_id IN (
        SELECT g.id FROM "erp"."pago_pasarela" g WHERE g.pedido_web_id = ANY (p_pedidos))));
  GET DIAGNOSTICS v_correos = ROW_COUNT;
  RETURN jsonb_build_object('pedido_web', v_pedidos, 'correo', v_correos);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."vaciar_pedidos_web_sin_ficha"(uuid[], timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."vaciar_pedidos_web_sin_ficha"(uuid[], timestamptz) TO aspire_app;

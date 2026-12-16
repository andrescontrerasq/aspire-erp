-- Migración 0050 (docs/modulos/clientes.md, sección 13; aprobada por Andrés el 2026-12-16):
-- fusión de fichas duplicadas (entrega 8.1b). La tabla `cliente_fusion` guarda quién, cuándo, por
-- qué y qué filas se movieron (F20); `cliente.fusionada_en_id` marca la ficha absorbida (F15, F21).
-- Las reglas viven en @aspire/core (clientes/fusion.ts). Las filas inmutables (venta, pedido por
-- chat cerrado, contactos del CRM y movimientos de puntos) solo cambian de
-- dueño por la función SECURITY DEFINER del final (F22), que cambia `cliente_id` (o `cuenta_id`) y
-- nada más; los triggers de esas tablas aceptan ese único cambio solo dentro de ella.
CREATE TABLE "erp"."cliente_fusion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"origen_id" uuid NOT NULL,
	"destino_id" uuid NOT NULL,
	"motivo" text NOT NULL,
	"movidos" jsonb NOT NULL,
	"fusionado_por" uuid NOT NULL,
	"fusionado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cliente_fusion_distintas" CHECK ("erp"."cliente_fusion"."origen_id" <> "erp"."cliente_fusion"."destino_id"),
	CONSTRAINT "cliente_fusion_motivo" CHECK (length(btrim("erp"."cliente_fusion"."motivo")) BETWEEN 5 AND 300)
);
--> statement-breakpoint
ALTER TABLE "auditoria"."registro" DROP CONSTRAINT "registro_accion_valida";--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "fusionada_en_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cliente_fusion" ADD CONSTRAINT "cliente_fusion_origen_id_cliente_id_fk" FOREIGN KEY ("origen_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_fusion" ADD CONSTRAINT "cliente_fusion_destino_id_cliente_id_fk" FOREIGN KEY ("destino_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_fusion" ADD CONSTRAINT "cliente_fusion_fusionado_por_usuario_id_fk" FOREIGN KEY ("fusionado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cliente_fusion_origen" ON "erp"."cliente_fusion" USING btree ("origen_id");--> statement-breakpoint
CREATE INDEX "cliente_fusion_destino_idx" ON "erp"."cliente_fusion" USING btree ("destino_id");--> statement-breakpoint
CREATE INDEX "cliente_fusion_fusionado_por_idx" ON "erp"."cliente_fusion" USING btree ("fusionado_por");--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_fusionada_en_id_cliente_id_fk" FOREIGN KEY ("fusionada_en_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_fusionada_en_idx" ON "erp"."cliente" USING btree ("fusionada_en_id");--> statement-breakpoint
ALTER TABLE "auditoria"."registro" ADD CONSTRAINT "registro_accion_valida" CHECK (accion IN ('crear', 'modificar', 'desactivar', 'reactivar', 'aprobar', 'anular', 'ingresar', 'salir', 'ingreso_fallido', 'bloquear', 'liberar', 'rechazar', 'cerrar', 'reservar', 'confirmar_pago', 'reabrir', 'despachar', 'cancelar', 'fusionar'));--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_fusionada_inactiva" CHECK ("erp"."cliente"."fusionada_en_id" IS NULL OR (NOT "erp"."cliente"."activo" AND "erp"."cliente"."fusionada_en_id" <> "erp"."cliente"."id"));
--> statement-breakpoint
-- La marca de la ficha absorbida la pone solo la función de abajo y no se quita (F15, F18): la app
-- deja de tener UPDATE de tabla en `cliente` y lo recibe por columna, sin `id` ni
-- `fusionada_en_id`. Una columna nueva de `cliente` necesita su GRANT en su migración.
REVOKE UPDATE ON "erp"."cliente" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("tipo_documento", "numero_documento", "nombre", "telefono", "email", "direccion", "ubigeo",
  "lista_precio_id", "acepta_marketing", "consentimiento_en", "fecha_nacimiento",
  "consiente_fecha_nacimiento", "consentimiento_fecha_nacimiento_en", "activo", "created_at",
  "updated_at", "created_by", "canal_origen", "local_origen_id", "telefono_normalizado",
  "nombre_busqueda", "actualizado_por", "cliente_web_id", "telefono_equivocado")
  ON "erp"."cliente" TO aspire_app;
--> statement-breakpoint
-- cliente_fusion solo se inserta.
CREATE TRIGGER "cliente_fusion_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."cliente_fusion"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "cliente_fusion_sin_truncate" BEFORE TRUNCATE ON "erp"."cliente_fusion"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "erp"."cliente_fusion" FROM aspire_app;
--> statement-breakpoint
REVOKE ALL ON "erp"."cliente_fusion" FROM aspire_api, aspire_analytics;
--> statement-breakpoint
-- ── ¿Este cambio lo hace la fusión? ──────────────────────────────────────────────────────────
-- Verdadero solo dentro de `fusionar_cliente_mover`: la marca de la transacción y el dueño de la
-- función (la app no puede ser ese rol). Una marca puesta a mano por la app no basta.
CREATE FUNCTION "erp"."en_fusion_cliente"()
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(current_setting('erp.fusion_cliente', true), '') = 'on'
    AND current_user = (SELECT p.proowner::regrole::name FROM pg_proc p
      WHERE p.oid = 'erp.en_fusion_cliente()'::regprocedure)
$$;
--> statement-breakpoint
-- Tablas de solo inserción que la fusión mueve: aceptan un UPDATE que cambie solo la columna de
-- dueño (TG_ARGV[0]) y solo dentro de la fusión. Lo demás se rechaza como antes.
CREATE FUNCTION "erp"."solo_insertar_salvo_fusion"()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND "erp"."en_fusion_cliente"()
     AND (to_jsonb(NEW) - TG_ARGV[0]) = (to_jsonb(OLD) - TG_ARGV[0]) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%.% no admite % (registro protegido)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
DROP TRIGGER "cliente_contacto_solo_insertar" ON "erp"."cliente_contacto";
--> statement-breakpoint
CREATE TRIGGER "cliente_contacto_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."cliente_contacto"
  FOR EACH ROW EXECUTE FUNCTION "erp"."solo_insertar_salvo_fusion"('cliente_id');
--> statement-breakpoint
DROP TRIGGER "puntos_movimiento_solo_insertar" ON "erp"."puntos_movimiento";
--> statement-breakpoint
CREATE TRIGGER "puntos_movimiento_solo_insertar" BEFORE DELETE OR UPDATE ON "erp"."puntos_movimiento"
  FOR EACH ROW EXECUTE FUNCTION "erp"."solo_insertar_salvo_fusion"('cuenta_id');
--> statement-breakpoint
-- La venta: igual que antes (solo se anula), salvo el cambio de dueño dentro de la fusión.
CREATE OR REPLACE FUNCTION "erp"."venta_solo_anular"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.venta no se borra: se anula'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF "erp"."en_fusion_cliente"()
     AND (to_jsonb(NEW) - 'cliente_id') = (to_jsonb(OLD) - 'cliente_id') THEN
    RETURN NEW;
  END IF;
  IF OLD.estado <> 'completada' OR NEW.estado <> 'anulada'
     OR (to_jsonb(NEW) - ARRAY['estado', 'anulada_por', 'anulada_en', 'motivo_anulacion', 'updated_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['estado', 'anulada_por', 'anulada_en', 'motivo_anulacion', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.venta solo admite anularse'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- El pedido por chat: igual que antes, salvo el cambio de dueño dentro de la fusión (también en
-- un pedido cerrado).
CREATE OR REPLACE FUNCTION "erp"."pedido_mensaje_validar_cambio"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.pedido_mensaje no se borra: se cancela con motivo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF "erp"."en_fusion_cliente"()
     AND (to_jsonb(NEW) - 'cliente_id') = (to_jsonb(OLD) - 'cliente_id') THEN
    RETURN NEW;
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
--> statement-breakpoint
-- ── Mover lo inmutable (F10, F11, F22) ───────────────────────────────────────────────────────
-- La llama @aspire/core (fusionarClientes) dentro de su transacción, después de bloquear las dos
-- fichas y validar las reglas. Repite aquí lo que protege los datos si alguien la llamara sin
-- pasar por core: dos fichas distintas que existen, ninguna VARIOS ni ya absorbida, y las cuentas
-- de puntos de cada una. Devuelve los ids movidos por tabla (para `cliente_fusion.movidos`).
CREATE FUNCTION "erp"."fusionar_cliente_mover"(
  p_origen uuid, p_destino uuid, p_cuenta_origen uuid, p_cuenta_destino uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_fichas integer;
  v_movidos jsonb := '{}'::jsonb;
  v_ids jsonb;
  v_web uuid;
  v_vinculo uuid;
BEGIN
  IF p_origen IS NULL OR p_destino IS NULL OR p_origen = p_destino THEN
    RAISE EXCEPTION 'Fusión inválida: dos fichas distintas' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT count(*) INTO v_fichas FROM (
    SELECT c.id FROM "erp"."cliente" c
      WHERE c.id IN (p_origen, p_destino) AND c.tipo_documento <> '0'
        AND c.fusionada_en_id IS NULL
      ORDER BY c.id FOR UPDATE) f;
  IF v_fichas <> 2 THEN
    RAISE EXCEPTION 'Fusión inválida: ficha inexistente, VARIOS o ya unida'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_cuenta_origen IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "erp"."puntos_cuenta"
       WHERE id = p_cuenta_origen AND cliente_id = p_origen)
     OR p_cuenta_destino IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "erp"."puntos_cuenta"
       WHERE id = p_cuenta_destino AND cliente_id = p_destino)
     OR (p_cuenta_origen IS NULL) <> (p_cuenta_destino IS NULL) THEN
    RAISE EXCEPTION 'Fusión inválida: cuentas de puntos' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  PERFORM set_config('erp.fusion_cliente', 'on', true);

  WITH m AS (UPDATE "erp"."venta" SET cliente_id = p_destino WHERE cliente_id = p_origen
    RETURNING id)
  SELECT coalesce(jsonb_agg(id ORDER BY id), '[]') INTO v_ids FROM m;
  v_movidos := v_movidos || jsonb_build_object('venta', v_ids);

  WITH m AS (UPDATE "erp"."pedido_mensaje" SET cliente_id = p_destino WHERE cliente_id = p_origen
    RETURNING id)
  SELECT coalesce(jsonb_agg(id ORDER BY id), '[]') INTO v_ids FROM m;
  v_movidos := v_movidos || jsonb_build_object('pedido_mensaje', v_ids);

  WITH m AS (UPDATE "erp"."cliente_contacto" SET cliente_id = p_destino
    WHERE cliente_id = p_origen RETURNING id)
  SELECT coalesce(jsonb_agg(id ORDER BY id), '[]') INTO v_ids FROM m;
  v_movidos := v_movidos || jsonb_build_object('cliente_contacto', v_ids);

  IF p_cuenta_origen IS NOT NULL THEN
    WITH m AS (UPDATE "erp"."puntos_movimiento" SET cuenta_id = p_cuenta_destino
      WHERE cuenta_id = p_cuenta_origen RETURNING id)
    SELECT coalesce(jsonb_agg(id ORDER BY id), '[]') INTO v_ids FROM m;
    v_movidos := v_movidos || jsonb_build_object('puntos_movimiento', v_ids);
  END IF;

  -- Vínculo web (F12): el de la absorbida se cierra y, si la que queda no tiene, pasa a ella.
  -- Dos cuentas distintas ya las rechazó core (F9); aquí se repite.
  SELECT w.cliente_web_id INTO v_web FROM "erp"."cliente_vinculo_web" w
    WHERE w.cliente_id = p_origen AND w.desvinculado_en IS NULL;
  IF v_web IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "erp"."cliente_vinculo_web" w WHERE w.cliente_id = p_destino
        AND w.desvinculado_en IS NULL AND w.cliente_web_id <> v_web) THEN
      RAISE EXCEPTION 'Fusión inválida: vínculos web distintos'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    UPDATE "erp"."cliente_vinculo_web" SET desvinculado_en = now()
      WHERE cliente_id = p_origen AND desvinculado_en IS NULL;
    IF NOT EXISTS (SELECT 1 FROM "erp"."cliente_vinculo_web" w WHERE w.cliente_id = p_destino
        AND w.desvinculado_en IS NULL) THEN
      INSERT INTO "erp"."cliente_vinculo_web" (cliente_id, cliente_web_id)
        VALUES (p_destino, v_web) RETURNING id INTO v_vinculo;
      v_movidos := v_movidos || jsonb_build_object('cliente_vinculo_web', jsonb_build_array(v_vinculo));
    END IF;
  END IF;

  -- La ficha absorbida: desactivada y unida (F15). Lo demás de la ficha lo pone core.
  UPDATE "erp"."cliente" SET fusionada_en_id = p_destino, activo = false, updated_at = now()
    WHERE id = p_origen;

  -- Códigos de «Mis compras» sin usar de la absorbida: vencen ya (F12).
  UPDATE "erp"."cliente_codigo_web" SET vence_en = greatest(created_at, now())
    WHERE cliente_id = p_origen AND usado_en IS NULL AND vence_en > now();

  PERFORM set_config('erp.fusion_cliente', '', true);
  RETURN v_movidos;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."fusionar_cliente_mover"(uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."fusionar_cliente_mover"(uuid, uuid, uuid, uuid) TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."en_fusion_cliente"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."en_fusion_cliente"() TO aspire_app, aspire_api;
--> statement-breakpoint
-- Una ficha absorbida no recibe códigos de «Mis compras» ni de puntos (F12, F16): su correo deja
-- de ser verificable. Igual que en la 0044, salvo la condición `fusionada_en_id IS NULL`.
CREATE OR REPLACE FUNCTION "erp"."cliente_correo_verificable"(p_cliente_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_canal text;
  v_actual text;
  v_valor text;
BEGIN
  SELECT c.canal_origen, c.email INTO v_canal, v_actual
    FROM "erp"."cliente" c WHERE c.id = p_cliente_id AND c.tipo_documento <> '0'
      AND c.fusionada_en_id IS NULL;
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
-- Los documentos de las fichas unidas con la de este documento (la que queda y todas las que se
-- le unieron, también en cadena): el límite de un cupón por documento los cuenta juntos (F17,
-- FC-14). SECURITY DEFINER porque la API valida cupones y no lee `cliente`; solo devuelve
-- documentos que quien llama ya tiene. Sin el documento propio.
CREATE FUNCTION "erp"."documentos_unidos"(p_tipo text, p_numero text)
RETURNS TABLE (tipo_documento text, numero_documento text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  WITH RECURSIVE arriba AS (
    SELECT c.id, c.fusionada_en_id FROM "erp"."cliente" c
      WHERE c.tipo_documento = p_tipo AND c.numero_documento = p_numero AND c.tipo_documento <> '0'
    UNION
    SELECT c.id, c.fusionada_en_id FROM "erp"."cliente" c JOIN arriba a ON c.id = a.fusionada_en_id
  ),
  raiz AS (SELECT id FROM arriba WHERE fusionada_en_id IS NULL),
  grupo AS (
    SELECT id FROM raiz
    UNION
    SELECT c.id FROM "erp"."cliente" c JOIN grupo g ON c.fusionada_en_id = g.id
  )
  SELECT c.tipo_documento::text, c.numero_documento FROM "erp"."cliente" c JOIN grupo g ON g.id = c.id
    WHERE NOT (c.tipo_documento = p_tipo AND c.numero_documento = p_numero)
    ORDER BY 1, 2
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."documentos_unidos"(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."documentos_unidos"(text, text) TO aspire_app, aspire_api

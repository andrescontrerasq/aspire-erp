CREATE TABLE "erp"."cliente_solicitud_cancelacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"recibida_el" date NOT NULL,
	"canal" text NOT NULL,
	"verificacion" text NOT NULL,
	"vence_el" date NOT NULL,
	"registrada_por" uuid NOT NULL,
	"atendida_en" timestamp with time zone,
	"atendida_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cliente_solicitud_cancelacion_canal" CHECK (canal IN ('tienda', 'chat', 'correo', 'web')),
	CONSTRAINT "cliente_solicitud_cancelacion_verificacion" CHECK (length(btrim("erp"."cliente_solicitud_cancelacion"."verificacion")) BETWEEN 5 AND 300),
	CONSTRAINT "cliente_solicitud_cancelacion_vence" CHECK ("erp"."cliente_solicitud_cancelacion"."vence_el" >= "erp"."cliente_solicitud_cancelacion"."recibida_el"),
	CONSTRAINT "cliente_solicitud_cancelacion_atendida" CHECK (("erp"."cliente_solicitud_cancelacion"."atendida_en" IS NULL) = ("erp"."cliente_solicitud_cancelacion"."atendida_por" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "auditoria"."registro" DROP CONSTRAINT "registro_accion_valida";--> statement-breakpoint
ALTER TABLE "erp"."cliente" DROP CONSTRAINT "cliente_documento_formato";--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "anonimizada_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "anonimizada_por" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD CONSTRAINT "cliente_solicitud_cancelacion_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD CONSTRAINT "cliente_solicitud_cancelacion_registrada_por_usuario_id_fk" FOREIGN KEY ("registrada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente_solicitud_cancelacion" ADD CONSTRAINT "cliente_solicitud_cancelacion_atendida_por_usuario_id_fk" FOREIGN KEY ("atendida_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_solicitud_cancelacion_cliente_idx" ON "erp"."cliente_solicitud_cancelacion" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "cliente_solicitud_cancelacion_pendientes" ON "erp"."cliente_solicitud_cancelacion" USING btree ("vence_el") WHERE "erp"."cliente_solicitud_cancelacion"."atendida_en" IS NULL;--> statement-breakpoint
CREATE INDEX "cliente_solicitud_cancelacion_registrada_por_idx" ON "erp"."cliente_solicitud_cancelacion" USING btree ("registrada_por");--> statement-breakpoint
CREATE INDEX "cliente_solicitud_cancelacion_atendida_por_idx" ON "erp"."cliente_solicitud_cancelacion" USING btree ("atendida_por");--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_anonimizada_por_usuario_id_fk" FOREIGN KEY ("anonimizada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_anonimizada_por_idx" ON "erp"."cliente" USING btree ("anonimizada_por");--> statement-breakpoint
ALTER TABLE "auditoria"."registro" ADD CONSTRAINT "registro_accion_valida" CHECK (accion IN ('crear', 'modificar', 'desactivar', 'reactivar', 'aprobar', 'anular', 'ingresar', 'salir', 'ingreso_fallido', 'bloquear', 'liberar', 'rechazar', 'cerrar', 'reservar', 'confirmar_pago', 'reabrir', 'despachar', 'cancelar', 'fusionar', 'anonimizar'));--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_anonimizada" CHECK ("erp"."cliente"."anonimizada_en" IS NULL
        OR (NOT "erp"."cliente"."activo" AND "erp"."cliente"."anonimizada_por" IS NOT NULL
          AND "erp"."cliente"."telefono" IS NULL AND "erp"."cliente"."email" IS NULL AND "erp"."cliente"."direccion" IS NULL
          AND "erp"."cliente"."fecha_nacimiento" IS NULL AND NOT "erp"."cliente"."acepta_marketing"
          AND "erp"."cliente"."numero_documento" = 'ANON-' || "erp"."cliente"."id"::text));--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_documento_formato" CHECK (("erp"."cliente"."tipo_documento" = '0')
        OR ("erp"."cliente"."anonimizada_en" IS NOT NULL AND "erp"."cliente"."numero_documento" ~ '^ANON-[0-9a-f-]{36}$')
        OR ("erp"."cliente"."tipo_documento" = '1' AND "erp"."cliente"."numero_documento" ~ '^[0-9]{8}$')
        OR ("erp"."cliente"."tipo_documento" = '6' AND "erp"."cliente"."numero_documento" ~ '^[0-9]{11}$')
        OR ("erp"."cliente"."tipo_documento" IN ('4', '7') AND btrim("erp"."cliente"."numero_documento") <> ''));--> statement-breakpoint
-- ── Solicitudes: constancia (C2, C12). Solo se inserta, salvo marcarla atendida una vez. ──────
CREATE FUNCTION "erp"."solicitud_cancelacion_solo_atender"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.atendida_en IS NULL AND NEW.atendida_en IS NOT NULL
     AND (to_jsonb(NEW) - ARRAY['atendida_en', 'atendida_por'])
       = (to_jsonb(OLD) - ARRAY['atendida_en', 'atendida_por']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'erp.cliente_solicitud_cancelacion solo se marca atendida una vez'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "cliente_solicitud_cancelacion_solo_atender"
  BEFORE DELETE OR UPDATE ON "erp"."cliente_solicitud_cancelacion"
  FOR EACH ROW EXECUTE FUNCTION "erp"."solicitud_cancelacion_solo_atender"();
--> statement-breakpoint
CREATE TRIGGER "cliente_solicitud_cancelacion_sin_truncate"
  BEFORE TRUNCATE ON "erp"."cliente_solicitud_cancelacion"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "erp"."cliente_solicitud_cancelacion" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("atendida_en", "atendida_por") ON "erp"."cliente_solicitud_cancelacion" TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON "erp"."cliente_solicitud_cancelacion" FROM aspire_api, aspire_analytics;
--> statement-breakpoint
-- ── ¿Este cambio lo hace la anonimización? (como en_fusion_cliente, 0050) ────────────────────
CREATE FUNCTION "erp"."en_anonimizar_cliente"()
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(current_setting('erp.anonimizar_cliente', true), '') = 'on'
    AND current_user = (SELECT p.proowner::regrole::name FROM pg_proc p
      WHERE p.oid = 'erp.en_anonimizar_cliente()'::regprocedure)
$$;
--> statement-breakpoint
-- Tablas de solo inserción: dentro de la fusión cambia solo la columna de dueño (TG_ARGV[0]);
-- dentro de la anonimización, solo las columnas de datos personales (TG_ARGV[1] en adelante).
CREATE OR REPLACE FUNCTION "erp"."solo_insertar_salvo_fusion"()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_personales text[] := TG_ARGV[1:];
BEGIN
  IF TG_OP = 'UPDATE' AND "erp"."en_fusion_cliente"()
     AND (to_jsonb(NEW) - TG_ARGV[0]) = (to_jsonb(OLD) - TG_ARGV[0]) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND cardinality(v_personales) > 0 AND "erp"."en_anonimizar_cliente"()
     AND (to_jsonb(NEW) - v_personales) = (to_jsonb(OLD) - v_personales) THEN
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
  FOR EACH ROW EXECUTE FUNCTION "erp"."solo_insertar_salvo_fusion"('cliente_id', 'nota');
--> statement-breakpoint
DROP TRIGGER "cliente_contacto_historial_solo_insertar" ON "erp"."cliente_contacto_historial";
--> statement-breakpoint
-- El historial no se mueve en la fusión (memoria de la 0050): la columna de fusión es una que no
-- existe, así que en la fusión no admite cambios.
CREATE TRIGGER "cliente_contacto_historial_solo_insertar"
  BEFORE DELETE OR UPDATE ON "erp"."cliente_contacto_historial"
  FOR EACH ROW EXECUTE FUNCTION "erp"."solo_insertar_salvo_fusion"(
    '-', 'valor_anterior', 'valor_nuevo');
--> statement-breakpoint
-- Tareas del CRM (S29): en la anonimización también cambian las cerradas (motivo y textos).
CREATE OR REPLACE FUNCTION "erp"."crm_tarea_solo_pendiente"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.crm_tarea no se borra' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF "erp"."en_anonimizar_cliente"()
     AND (to_jsonb(NEW) - ARRAY['motivo', 'mensaje', 'motivo_descarte', 'estado', 'cerrada_en',
          'cerrada_por', 'updated_at'])
       = (to_jsonb(OLD) - ARRAY['motivo', 'mensaje', 'motivo_descarte', 'estado', 'cerrada_en',
          'cerrada_por', 'updated_at']) THEN
    RETURN NEW;
  END IF;
  IF OLD.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'erp.crm_tarea cerrada no cambia' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- El pedido por chat: igual que en la 0050, más el vaciado de los datos de contacto (C9).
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
  IF "erp"."en_anonimizar_cliente"()
     AND (to_jsonb(NEW) - ARRAY['nombre', 'telefono', 'direccion', 'updated_at'])
       = (to_jsonb(OLD) - ARRAY['nombre', 'telefono', 'direccion', 'updated_at']) THEN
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
-- ── Anonimizar (C7 a C10, C15) ───────────────────────────────────────────────────────────────
-- La llama @aspire/core (anonimizarCliente) dentro de su transacción, después de bloquear las
-- fichas y validar las reglas (pendientes, saldo, confirmación). Repite aquí lo que protege los
-- datos si alguien la llamara sin pasar por core: fichas que existen, ninguna VARIOS ni ya
-- anonimizada, y sin pedidos abiertos. Vacía solo columnas de datos personales: montos,
-- productos, estados y comprobantes no se tocan (C11). Devuelve cuántas filas cambió por tabla y
-- las cuentas web que tenía (para avisar a la tienda, CA-P5). Nunca devuelve datos personales.
CREATE FUNCTION "erp"."anonimizar_cliente"(p_clientes uuid[], p_usuario uuid, p_ahora timestamptz)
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

  -- Correos ya enviados o por enviar: sin destinatario; los que aún no salían ya no salen.
  UPDATE "erp"."correo" SET
      para = NULL,
      estado = CASE WHEN estado = 'pendiente' THEN 'fallido' ELSE estado END,
      ultimo_error = CASE WHEN estado = 'pendiente' THEN 'Datos anonimizados' ELSE ultimo_error END,
      codigo_cifrado = NULL,
      updated_at = p_ahora
    WHERE para IS NOT NULL AND lower(para) = ANY (coalesce(v_correos, '{}'));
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."anonimizar_cliente"(uuid[], uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."anonimizar_cliente"(uuid[], uuid, timestamptz) TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."en_anonimizar_cliente"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."en_anonimizar_cliente"() TO aspire_app, aspire_api;

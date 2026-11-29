CREATE SEQUENCE "erp"."pedido_mensaje_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."pedido_mensaje" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'PM-' || lpad(nextval('erp.pedido_mensaje_numero_seq')::text, 6, '0') NOT NULL,
	"canal" text NOT NULL,
	"estado" text DEFAULT 'nuevo' NOT NULL,
	"cliente_id" uuid,
	"tipo_comprobante" char(2) NOT NULL,
	"entrega" text NOT NULL,
	"local_recojo_id" uuid,
	"almacen_origen_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"telefono" text NOT NULL,
	"direccion" text,
	"distrito" text,
	"costo_envio" numeric(14, 2) DEFAULT '0' NOT NULL,
	"courier" text,
	"guia_courier" text,
	"atendido_por" uuid NOT NULL,
	"venta_id" uuid,
	"enviado_a_pago_en" timestamp with time zone,
	"vence_en" timestamp with time zone,
	"motivo_cancelacion" text,
	"despachado_por" uuid,
	"despachado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "pedido_mensaje_numero_unique" UNIQUE("numero"),
	CONSTRAINT "pedido_canal_valido" CHECK (canal IN ('whatsapp', 'instagram', 'telefono')),
	CONSTRAINT "pedido_estado_valido" CHECK (estado IN ('nuevo', 'esperando_pago', 'pagado', 'despachado', 'vencido', 'cancelado')),
	CONSTRAINT "pedido_entrega_valida" CHECK (entrega IN ('despacho', 'recojo')),
	CONSTRAINT "pedido_tipo_comprobante_valido" CHECK (tipo_comprobante IN ('01', '03')),
	CONSTRAINT "pedido_datos_contacto" CHECK (btrim("erp"."pedido_mensaje"."nombre") <> '' AND btrim("erp"."pedido_mensaje"."telefono") <> ''),
	CONSTRAINT "pedido_envio_no_negativo" CHECK ("erp"."pedido_mensaje"."costo_envio" >= 0),
	CONSTRAINT "pedido_entrega_segun_tipo" CHECK (CASE "erp"."pedido_mensaje"."entrega"
        WHEN 'despacho' THEN btrim(coalesce(direccion, '')) <> '' AND btrim(coalesce(distrito, '')) <> ''
          AND "erp"."pedido_mensaje"."local_recojo_id" IS NULL
        ELSE "erp"."pedido_mensaje"."local_recojo_id" IS NOT NULL AND "erp"."pedido_mensaje"."costo_envio" = 0
      END),
	CONSTRAINT "pedido_cliente_desde_pago" CHECK ("erp"."pedido_mensaje"."estado" IN ('nuevo', 'cancelado') OR "erp"."pedido_mensaje"."cliente_id" IS NOT NULL),
	CONSTRAINT "pedido_reserva_completa" CHECK ("erp"."pedido_mensaje"."estado" NOT IN ('esperando_pago', 'pagado', 'despachado', 'vencido')
        OR ("erp"."pedido_mensaje"."enviado_a_pago_en" IS NOT NULL AND "erp"."pedido_mensaje"."vence_en" IS NOT NULL)),
	CONSTRAINT "pedido_vence_despues" CHECK ("erp"."pedido_mensaje"."vence_en" IS NULL OR "erp"."pedido_mensaje"."vence_en" > "erp"."pedido_mensaje"."enviado_a_pago_en"),
	CONSTRAINT "pedido_venta_si_pagado" CHECK (("erp"."pedido_mensaje"."estado" IN ('pagado', 'despachado')) = ("erp"."pedido_mensaje"."venta_id" IS NOT NULL)),
	CONSTRAINT "pedido_cancelacion_con_motivo" CHECK (("erp"."pedido_mensaje"."estado" = 'cancelado') = (btrim(coalesce(motivo_cancelacion, '')) <> '')),
	CONSTRAINT "pedido_despacho_completo" CHECK (("erp"."pedido_mensaje"."estado" = 'despachado') = ("erp"."pedido_mensaje"."despachado_por" IS NOT NULL)
        AND ("erp"."pedido_mensaje"."estado" = 'despachado') = ("erp"."pedido_mensaje"."despachado_en" IS NOT NULL)
        AND ("erp"."pedido_mensaje"."estado" <> 'despachado' OR "erp"."pedido_mensaje"."entrega" = 'recojo'
          OR (btrim(coalesce(courier, '')) <> '' AND btrim(coalesce(guia_courier, '')) <> '')))
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_mensaje_estado" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"estado" text NOT NULL,
	"usuario_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_estado_hist_valido" CHECK (estado IN ('nuevo', 'esperando_pago', 'pagado', 'despachado', 'vencido', 'cancelado'))
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_mensaje_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_lista" numeric(14, 2) NOT NULL,
	"origen_precio" text NOT NULL,
	"precio_unitario" numeric(14, 2) NOT NULL,
	"descuento" numeric(14, 2) DEFAULT '0' NOT NULL,
	"descuento_motivo" text,
	"descuento_motivo_texto" text,
	"descuento_autorizado_por" uuid,
	"aprobacion_id" uuid,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_linea_un_sku" UNIQUE("pedido_id","sku_id"),
	CONSTRAINT "pedido_linea_cantidad_positiva" CHECK ("erp"."pedido_mensaje_linea"."cantidad" > 0),
	CONSTRAINT "pedido_linea_origen_valido" CHECK (origen_precio IN ('base', 'escala', 'lista_cliente')),
	CONSTRAINT "pedido_linea_motivo_valido" CHECK ("erp"."pedido_mensaje_linea"."descuento_motivo" IS NULL OR descuento_motivo IN ('cliente_frecuente', 'producto_con_falla', 'ajuste_precio', 'liquidacion', 'otro')),
	CONSTRAINT "pedido_linea_afectacion_valida" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "pedido_linea_precios_positivos" CHECK ("erp"."pedido_mensaje_linea"."precio_lista" > 0 AND "erp"."pedido_mensaje_linea"."precio_unitario" > 0),
	CONSTRAINT "pedido_linea_descuento_no_negativo" CHECK ("erp"."pedido_mensaje_linea"."descuento" >= 0),
	CONSTRAINT "pedido_linea_descuento_con_motivo" CHECK (("erp"."pedido_mensaje_linea"."descuento" > 0) = ("erp"."pedido_mensaje_linea"."descuento_motivo" IS NOT NULL)),
	CONSTRAINT "pedido_linea_motivo_otro_con_texto" CHECK ("erp"."pedido_mensaje_linea"."descuento_motivo" IS DISTINCT FROM 'otro' OR btrim(coalesce(descuento_motivo_texto, '')) <> ''),
	CONSTRAINT "pedido_linea_total_positivo" CHECK ("erp"."pedido_mensaje_linea"."total" > 0),
	CONSTRAINT "pedido_linea_montos_cuadran" CHECK ("erp"."pedido_mensaje_linea"."total" = "erp"."pedido_mensaje_linea"."base_imponible" + "erp"."pedido_mensaje_linea"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."pedido_mensaje_pago" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"medio" text NOT NULL,
	"numero_operacion" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"pagado_en" timestamp with time zone NOT NULL,
	"confirmacion" text DEFAULT 'manual' NOT NULL,
	"confirmado_por" uuid,
	"confirmado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_mensaje_pago_pedido_id_unique" UNIQUE("pedido_id"),
	CONSTRAINT "pedido_mensaje_pago_numero_operacion_unique" UNIQUE("numero_operacion"),
	CONSTRAINT "pedido_pago_medio_valido" CHECK (medio IN ('yape', 'plin')),
	CONSTRAINT "pedido_pago_confirmacion_valida" CHECK (confirmacion IN ('manual', 'automatico')),
	CONSTRAINT "pedido_pago_monto_positivo" CHECK ("erp"."pedido_mensaje_pago"."monto" > 0),
	CONSTRAINT "pedido_pago_operacion_no_vacia" CHECK (btrim("erp"."pedido_mensaje_pago"."numero_operacion") <> ''),
	CONSTRAINT "pedido_pago_confirma_usuario" CHECK (("erp"."pedido_mensaje_pago"."confirmacion" = 'manual') = ("erp"."pedido_mensaje_pago"."confirmado_por" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."reserva_stock" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"origen" text NOT NULL,
	"origen_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"estado" text DEFAULT 'activa' NOT NULL,
	"vence_en" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reserva_origen_valido" CHECK (origen IN ('pedido_mensaje', 'pedido_web')),
	CONSTRAINT "reserva_estado_valido" CHECK (estado IN ('activa', 'consumida', 'vencida', 'liberada')),
	CONSTRAINT "reserva_cantidad_positiva" CHECK ("erp"."reserva_stock"."cantidad" > 0)
);
--> statement-breakpoint
ALTER TABLE "auditoria"."registro" DROP CONSTRAINT "registro_accion_valida";--> statement-breakpoint
ALTER TABLE "erp"."local" DROP CONSTRAINT "local_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_local_recojo_id_local_id_fk" FOREIGN KEY ("local_recojo_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_almacen_origen_id_almacen_id_fk" FOREIGN KEY ("almacen_origen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_atendido_por_usuario_id_fk" FOREIGN KEY ("atendido_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_despachado_por_usuario_id_fk" FOREIGN KEY ("despachado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje" ADD CONSTRAINT "pedido_mensaje_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_estado" ADD CONSTRAINT "pedido_mensaje_estado_pedido_id_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_estado" ADD CONSTRAINT "pedido_mensaje_estado_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_mensaje_linea_pedido_id_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_mensaje_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_mensaje_linea_descuento_autorizado_por_usuario_id_fk" FOREIGN KEY ("descuento_autorizado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_linea" ADD CONSTRAINT "pedido_mensaje_linea_aprobacion_id_aprobacion_id_fk" FOREIGN KEY ("aprobacion_id") REFERENCES "erp"."aprobacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_pago" ADD CONSTRAINT "pedido_mensaje_pago_pedido_id_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_mensaje_pago" ADD CONSTRAINT "pedido_mensaje_pago_confirmado_por_usuario_id_fk" FOREIGN KEY ("confirmado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."reserva_stock" ADD CONSTRAINT "reserva_stock_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."reserva_stock" ADD CONSTRAINT "reserva_stock_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pedido_estado_vence" ON "erp"."pedido_mensaje" USING btree ("estado","vence_en");--> statement-breakpoint
CREATE INDEX "pedido_atendido_por" ON "erp"."pedido_mensaje" USING btree ("atendido_por");--> statement-breakpoint
CREATE INDEX "pedido_cliente" ON "erp"."pedido_mensaje" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "pedido_almacen_origen" ON "erp"."pedido_mensaje" USING btree ("almacen_origen_id");--> statement-breakpoint
CREATE INDEX "pedido_local_recojo" ON "erp"."pedido_mensaje" USING btree ("local_recojo_id");--> statement-breakpoint
CREATE INDEX "pedido_venta" ON "erp"."pedido_mensaje" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "pedido_created_by" ON "erp"."pedido_mensaje" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "pedido_despachado_por" ON "erp"."pedido_mensaje" USING btree ("despachado_por");--> statement-breakpoint
CREATE INDEX "pedido_estado_hist_pedido" ON "erp"."pedido_mensaje_estado" USING btree ("pedido_id","created_at");--> statement-breakpoint
CREATE INDEX "pedido_estado_hist_usuario" ON "erp"."pedido_mensaje_estado" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "pedido_linea_sku" ON "erp"."pedido_mensaje_linea" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "pedido_linea_descuento_autorizado_por" ON "erp"."pedido_mensaje_linea" USING btree ("descuento_autorizado_por");--> statement-breakpoint
CREATE INDEX "pedido_linea_aprobacion" ON "erp"."pedido_mensaje_linea" USING btree ("aprobacion_id");--> statement-breakpoint
CREATE INDEX "pedido_pago_confirmado_por" ON "erp"."pedido_mensaje_pago" USING btree ("confirmado_por");--> statement-breakpoint
CREATE UNIQUE INDEX "reserva_una_activa_por_sku" ON "erp"."reserva_stock" USING btree ("origen","origen_id","sku_id") WHERE "erp"."reserva_stock"."estado" = 'activa';--> statement-breakpoint
CREATE INDEX "reserva_almacen_sku" ON "erp"."reserva_stock" USING btree ("almacen_id","sku_id");--> statement-breakpoint
CREATE INDEX "reserva_origen" ON "erp"."reserva_stock" USING btree ("origen","origen_id");--> statement-breakpoint
CREATE INDEX "reserva_sku" ON "erp"."reserva_stock" USING btree ("sku_id");--> statement-breakpoint
CREATE INDEX "reserva_vence" ON "erp"."reserva_stock" USING btree ("vence_en") WHERE "erp"."reserva_stock"."estado" = 'activa';--> statement-breakpoint
ALTER TABLE "auditoria"."registro" ADD CONSTRAINT "registro_accion_valida" CHECK (accion IN ('crear', 'modificar', 'desactivar', 'reactivar', 'aprobar', 'anular', 'ingresar', 'salir', 'ingreso_fallido', 'bloquear', 'liberar', 'rechazar', 'cerrar', 'reservar', 'confirmar_pago', 'reabrir', 'despachar', 'cancelar'));--> statement-breakpoint
ALTER TABLE "erp"."local" ADD CONSTRAINT "local_tipo_valido" CHECK (tipo IN ('tienda', 'almacen', 'virtual'));
--> statement-breakpoint
-- Redes de seguridad de los pedidos por mensaje (docs/modulos/pedidos-mensaje.md, sección 11).
-- Las reglas las aplica core; estos triggers impiden que un error las rompa.

-- 1. El local virtual (series de chat) no tiene caja ni almacén propios.
CREATE FUNCTION "erp"."local_virtual_sin_caja_ni_almacen"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.local_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM "erp"."local" WHERE id = NEW.local_id AND tipo = 'virtual'
  ) THEN
    RAISE EXCEPTION 'Un local virtual no tiene caja ni almacén propios'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "caja_no_en_local_virtual"
  BEFORE INSERT ON "erp"."caja"
  FOR EACH ROW EXECUTE FUNCTION "erp"."local_virtual_sin_caja_ni_almacen"();
--> statement-breakpoint
CREATE TRIGGER "almacen_no_en_local_virtual"
  BEFORE INSERT ON "erp"."almacen"
  FOR EACH ROW EXECUTE FUNCTION "erp"."local_virtual_sin_caja_ni_almacen"();
--> statement-breakpoint

-- 2. El pedido nunca se borra. Cambia solo por transiciones válidas (las de core/pedidos) y,
--    una vez enviado a pago, deja de editarse; pagado y despachado solo cambian por el despacho.
CREATE FUNCTION "erp"."pedido_mensaje_validar_cambio"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.pedido_mensaje no se borra: se cancela con motivo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.estado <> OLD.estado AND NOT (
       (OLD.estado = 'nuevo' AND NEW.estado IN ('esperando_pago', 'cancelado'))
    OR (OLD.estado = 'esperando_pago' AND NEW.estado IN ('pagado', 'vencido', 'cancelado'))
    OR (OLD.estado = 'pagado' AND NEW.estado = 'despachado')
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
  -- Con venta, el pedido solo cambia por el despacho.
  IF OLD.estado IN ('pagado', 'despachado') AND
     (to_jsonb(NEW) - ARRAY['estado', 'courier', 'guia_courier', 'despachado_por',
        'despachado_en', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['estado', 'courier', 'guia_courier', 'despachado_por',
        'despachado_en', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.pedido_mensaje pagado: solo cambia por el despacho'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_validar_cambio"
  BEFORE UPDATE OR DELETE ON "erp"."pedido_mensaje"
  FOR EACH ROW EXECUTE FUNCTION "erp"."pedido_mensaje_validar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_sin_truncate"
  BEFORE TRUNCATE ON "erp"."pedido_mensaje"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint

-- 3. Las líneas solo se arman o cambian mientras el pedido está `nuevo`.
CREATE FUNCTION "erp"."pedido_mensaje_linea_solo_nuevo"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_pedido uuid;
  v_estado text;
BEGIN
  v_pedido := CASE WHEN TG_OP = 'DELETE' THEN OLD.pedido_id ELSE NEW.pedido_id END;
  SELECT estado INTO v_estado FROM "erp"."pedido_mensaje" WHERE id = v_pedido;
  IF v_estado IS DISTINCT FROM 'nuevo' THEN
    RAISE EXCEPTION 'Las líneas de un pedido solo cambian mientras está nuevo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.pedido_id <> OLD.pedido_id THEN
    RAISE EXCEPTION 'Una línea no cambia de pedido' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_linea_solo_nuevo"
  BEFORE INSERT OR UPDATE OR DELETE ON "erp"."pedido_mensaje_linea"
  FOR EACH ROW EXECUTE FUNCTION "erp"."pedido_mensaje_linea_solo_nuevo"();
--> statement-breakpoint

-- 4. El pago: monto exacto al total del pedido y quien confirma no es quien lo creó ni lo atendió.
--    Es de solo inserción. (El número de operación único lo da su restricción UNIQUE.)
CREATE FUNCTION "erp"."pedido_mensaje_pago_validar"() RETURNS trigger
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
  SELECT coalesce(sum(total), 0) + v_pedido.costo_envio INTO v_total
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
CREATE TRIGGER "pedido_mensaje_pago_validar"
  BEFORE INSERT ON "erp"."pedido_mensaje_pago"
  FOR EACH ROW EXECUTE FUNCTION "erp"."pedido_mensaje_pago_validar"();
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_pago_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."pedido_mensaje_pago"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_pago_sin_truncate"
  BEFORE TRUNCATE ON "erp"."pedido_mensaje_pago"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint

-- 5. El historial de estados y las reservas no se borran; el historial tampoco se edita.
CREATE TRIGGER "pedido_mensaje_estado_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."pedido_mensaje_estado"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "pedido_mensaje_estado_sin_truncate"
  BEFORE TRUNCATE ON "erp"."pedido_mensaje_estado"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE FUNCTION "erp"."reserva_stock_no_se_borra"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'erp.reserva_stock no se borra: se libera o vence'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "reserva_stock_no_se_borra"
  BEFORE DELETE ON "erp"."reserva_stock"
  FOR EACH ROW EXECUTE FUNCTION "erp"."reserva_stock_no_se_borra"();
--> statement-breakpoint
CREATE TRIGGER "reserva_stock_sin_truncate"
  BEFORE TRUNCATE ON "erp"."reserva_stock"
  FOR EACH STATEMENT EXECUTE FUNCTION "erp"."reserva_stock_no_se_borra"();
--> statement-breakpoint

-- 6. Permisos de la app: las tablas de solo inserción no reciben UPDATE; las líneas de un pedido
--    nuevo sí se borran (core las reemplaza al editar).
--    La línea no se actualiza: core borra y vuelve a insertar (mientras el pedido es nuevo).
REVOKE UPDATE ON "erp"."pedido_mensaje_pago", "erp"."pedido_mensaje_estado",
  "erp"."pedido_mensaje_linea" FROM aspire_app;
--> statement-breakpoint
GRANT DELETE ON "erp"."pedido_mensaje_linea" TO aspire_app;
--> statement-breakpoint
-- El pedido solo cambia en las columnas que permite su trigger (no id, número, quién lo atendió
-- ni quién lo creó).
REVOKE UPDATE ON "erp"."pedido_mensaje" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("canal", "estado", "cliente_id", "tipo_comprobante", "entrega", "local_recojo_id",
  "almacen_origen_id", "nombre", "telefono", "direccion", "distrito", "costo_envio", "courier",
  "guia_courier", "venta_id", "enviado_a_pago_en", "vence_en", "motivo_cancelacion",
  "despachado_por", "despachado_en", "updated_at")
  ON "erp"."pedido_mensaje" TO aspire_app;

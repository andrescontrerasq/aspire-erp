CREATE TABLE "erp"."correo" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" uuid NOT NULL,
	"para" text,
	"usuario_id" uuid,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"proximo_intento_en" timestamp with time zone DEFAULT now() NOT NULL,
	"proveedor_id" text,
	"ultimo_error" text,
	"enviado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "correo_tipo_valido" CHECK (tipo IN ('pedido_confirmado', 'comprobante', 'pedido_despachado', 'listo_para_recoger', 'recordatorio_recojo', 'pedido_cancelado', 'alerta_tienda')),
	CONSTRAINT "correo_entidad_valida" CHECK (entidad IN ('pedido_web', 'alerta')),
	CONSTRAINT "correo_estado_valido" CHECK (estado IN ('pendiente', 'enviado', 'fallido')),
	CONSTRAINT "correo_intentos_no_negativo" CHECK ("erp"."correo"."intentos" >= 0),
	CONSTRAINT "correo_destino_segun_entidad" CHECK (CASE "erp"."correo"."entidad"
        WHEN 'alerta' THEN "erp"."correo"."tipo" = 'alerta_tienda' AND "erp"."correo"."usuario_id" IS NOT NULL
        ELSE "erp"."correo"."tipo" <> 'alerta_tienda' AND "erp"."correo"."usuario_id" IS NULL
      END),
	CONSTRAINT "correo_pendiente_con_destino" CHECK ("erp"."correo"."estado" <> 'pendiente' OR "erp"."correo"."para" IS NOT NULL),
	CONSTRAINT "correo_enviado_completo" CHECK (("erp"."correo"."estado" = 'enviado') = ("erp"."correo"."enviado_en" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."pago_pasarela" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"proveedor" text NOT NULL,
	"pedido_web_id" uuid NOT NULL,
	"tipo" text DEFAULT 'cobro' NOT NULL,
	"transaccion_id" text NOT NULL,
	"estado" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"moneda" char(3) NOT NULL,
	"marca_tarjeta" text,
	"ultimos_digitos" char(4),
	"resultado" text,
	"operacion_devolucion" text,
	"recibido_en" timestamp with time zone DEFAULT now() NOT NULL,
	"procesado_en" timestamp with time zone,
	"intentos" integer DEFAULT 0 NOT NULL,
	"ultimo_error" text,
	"resuelto_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pago_pasarela_transaccion_unica" UNIQUE("proveedor","transaccion_id","tipo"),
	CONSTRAINT "pago_pasarela_proveedor_valido" CHECK (proveedor IN ('simulador', 'izipay')),
	CONSTRAINT "pago_pasarela_tipo_valido" CHECK (tipo IN ('cobro', 'devolucion')),
	CONSTRAINT "pago_pasarela_estado_segun_tipo" CHECK (CASE "erp"."pago_pasarela"."tipo"
        WHEN 'cobro' THEN "erp"."pago_pasarela"."estado" IN ('aprobado', 'rechazado')
          AND "erp"."pago_pasarela"."operacion_devolucion" IS NULL AND "erp"."pago_pasarela"."resuelto_por" IS NULL
        ELSE "erp"."pago_pasarela"."estado" IN ('pendiente', 'enviada', 'fallida', 'hecha_a_mano')
          AND "erp"."pago_pasarela"."resultado" IS NULL
      END),
	CONSTRAINT "pago_pasarela_resultado_valido" CHECK ("erp"."pago_pasarela"."resultado" IS NULL OR resultado IN ('pagado', 'repetido', 'tardio_sin_stock', 'a_revisar', 'doble', 'rechazado')),
	CONSTRAINT "pago_pasarela_resultado_segun_estado" CHECK ("erp"."pago_pasarela"."resultado" IS NULL OR ("erp"."pago_pasarela"."estado" = 'rechazado') = ("erp"."pago_pasarela"."resultado" = 'rechazado')),
	CONSTRAINT "pago_pasarela_procesado_con_resultado" CHECK ("erp"."pago_pasarela"."tipo" = 'devolucion' OR ("erp"."pago_pasarela"."resultado" IS NULL) = ("erp"."pago_pasarela"."procesado_en" IS NULL)),
	CONSTRAINT "pago_pasarela_hecha_a_mano" CHECK (("erp"."pago_pasarela"."estado" = 'hecha_a_mano') = ("erp"."pago_pasarela"."resuelto_por" IS NOT NULL)
        AND ("erp"."pago_pasarela"."estado" <> 'hecha_a_mano' OR btrim(coalesce(operacion_devolucion, '')) <> '')),
	CONSTRAINT "pago_pasarela_monto_positivo" CHECK ("erp"."pago_pasarela"."monto" > 0),
	CONSTRAINT "pago_pasarela_moneda_formato" CHECK ("erp"."pago_pasarela"."moneda" ~ '^[A-Z]{3}$'),
	CONSTRAINT "pago_pasarela_transaccion_no_vacia" CHECK (btrim("erp"."pago_pasarela"."transaccion_id") <> ''),
	CONSTRAINT "pago_pasarela_ultimos_digitos" CHECK ("erp"."pago_pasarela"."ultimos_digitos" IS NULL OR "erp"."pago_pasarela"."ultimos_digitos" ~ '^[0-9]{4}$'),
	CONSTRAINT "pago_pasarela_intentos_no_negativo" CHECK ("erp"."pago_pasarela"."intentos" >= 0)
);
--> statement-breakpoint
ALTER TABLE "erp"."venta" DROP CONSTRAINT "venta_canal_valido";--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" DROP CONSTRAINT "venta_pago_medio_valido";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_motivo_valido";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_condiciones";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_reembolso_solo_falla";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_cancelacion_reembolsada";--> statement-breakpoint
ALTER TABLE "erp"."devolucion" DROP CONSTRAINT "devolucion_reembolso_medio_valido";--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "vendedora_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD COLUMN "cliente_web_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto_historial" ADD COLUMN "pedido_web_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."local" ADD COLUMN "canal_virtual" text;--> statement-breakpoint
-- El local virtual que ya existe es el de los pedidos por chat (pago-web.md, sección 7, P9).
UPDATE "erp"."local" SET "canal_virtual" = 'chat' WHERE "tipo" = 'virtual';--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "pagado_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "courier" text;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "guia_courier" text;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "despachado_por" uuid;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "despachado_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "recordatorio_recojo_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "cancelado_por" uuid;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD COLUMN "devolucion_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_pedido_web_id_pedido_web_id_fk" FOREIGN KEY ("pedido_web_id") REFERENCES "erp"."pedido_web"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_resuelto_por_usuario_id_fk" FOREIGN KEY ("resuelto_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "correo_uno_por_tipo_y_pedido" ON "erp"."correo" USING btree ("tipo","entidad_id") WHERE "erp"."correo"."entidad" = 'pedido_web';--> statement-breakpoint
CREATE INDEX "correo_pendientes" ON "erp"."correo" USING btree ("proximo_intento_en","id") WHERE "erp"."correo"."estado" = 'pendiente';--> statement-breakpoint
CREATE INDEX "correo_usuario" ON "erp"."correo" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "correo_entidad" ON "erp"."correo" USING btree ("entidad","entidad_id");--> statement-breakpoint
CREATE INDEX "pago_pasarela_pedido" ON "erp"."pago_pasarela" USING btree ("pedido_web_id");--> statement-breakpoint
CREATE INDEX "pago_pasarela_resuelto_por" ON "erp"."pago_pasarela" USING btree ("resuelto_por");--> statement-breakpoint
CREATE INDEX "pago_pasarela_por_procesar" ON "erp"."pago_pasarela" USING btree ("recibido_en") WHERE "erp"."pago_pasarela"."tipo" = 'cobro' AND "erp"."pago_pasarela"."resultado" IS NULL;--> statement-breakpoint
CREATE INDEX "pago_pasarela_devoluciones_pendientes" ON "erp"."pago_pasarela" USING btree ("created_at") WHERE "erp"."pago_pasarela"."tipo" = 'devolucion' AND "erp"."pago_pasarela"."estado" = 'pendiente';--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto_historial" ADD CONSTRAINT "cliente_contacto_historial_pedido_web_id_pedido_web_id_fk" FOREIGN KEY ("pedido_web_id") REFERENCES "erp"."pedido_web"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_despachado_por_usuario_id_fk" FOREIGN KEY ("despachado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_cancelado_por_usuario_id_fk" FOREIGN KEY ("cancelado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_cliente_web_idx" ON "erp"."cliente" USING btree ("cliente_web_id");--> statement-breakpoint
CREATE INDEX "cliente_contacto_historial_pedido_web_idx" ON "erp"."cliente_contacto_historial" USING btree ("pedido_web_id");--> statement-breakpoint
CREATE UNIQUE INDEX "local_un_virtual_activo_por_canal" ON "erp"."local" USING btree ("canal_virtual") WHERE "erp"."local"."activo" AND "erp"."local"."canal_virtual" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pedido_web_despachado_por" ON "erp"."pedido_web" USING btree ("despachado_por");--> statement-breakpoint
CREATE INDEX "pedido_web_cancelado_por" ON "erp"."pedido_web" USING btree ("cancelado_por");--> statement-breakpoint
CREATE INDEX "pedido_web_devolucion" ON "erp"."pedido_web" USING btree ("devolucion_id");--> statement-breakpoint
ALTER TABLE "erp"."cliente_contacto_historial" ADD CONSTRAINT "cliente_contacto_pedido_web_solo_web" CHECK ("erp"."cliente_contacto_historial"."pedido_web_id" IS NULL OR "erp"."cliente_contacto_historial"."origen" = 'web');--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_creado_por" CHECK ("erp"."movimiento_kardex"."created_by" IS NOT NULL OR "erp"."movimiento_kardex"."venta_linea_id" IS NOT NULL OR "erp"."movimiento_kardex"."devolucion_linea_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "erp"."local" ADD CONSTRAINT "local_canal_virtual_segun_tipo" CHECK (("erp"."local"."tipo" = 'virtual') = ("erp"."local"."canal_virtual" IS NOT NULL)
        AND ("erp"."local"."canal_virtual" IS NULL OR canal_virtual IN ('chat', 'web')));--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_motivo_cancelacion_valido" CHECK ("erp"."pedido_web"."motivo_cancelacion" IS NULL OR motivo_cancelacion IN ('abandono', 'pago_rechazado', 'pago_tardio_sin_stock', 'recojo_vencido', 'cancelado_erp'));--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_pagado_en_con_venta" CHECK (("erp"."pedido_web"."venta_id" IS NOT NULL) = ("erp"."pedido_web"."pagado_en" IS NOT NULL)
        AND ("erp"."pedido_web"."devolucion_id" IS NULL OR "erp"."pedido_web"."venta_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_despacho_completo" CHECK (("erp"."pedido_web"."estado" = 'despachado') = ("erp"."pedido_web"."despachado_por" IS NOT NULL)
        AND ("erp"."pedido_web"."estado" = 'despachado') = ("erp"."pedido_web"."despachado_en" IS NOT NULL)
        AND ("erp"."pedido_web"."estado" <> 'despachado' OR "erp"."pedido_web"."entrega" = 'recojo'
          OR (btrim(coalesce(courier, '')) <> '' AND btrim(coalesce(guia_courier, '')) <> '')));--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_motivo_segun_cobro" CHECK ("erp"."pedido_web"."motivo_cancelacion" IS NULL
        OR ("erp"."pedido_web"."motivo_cancelacion" IN ('recojo_vencido', 'cancelado_erp')) = ("erp"."pedido_web"."venta_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "erp"."pedido_web" ADD CONSTRAINT "pedido_web_cancelado_por_erp" CHECK ("erp"."pedido_web"."cancelado_por" IS NULL OR "erp"."pedido_web"."motivo_cancelacion" = 'cancelado_erp');--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_creado_por" CHECK ("erp"."comprobante"."created_by" IS NOT NULL OR "erp"."comprobante"."venta_id" IS NOT NULL OR "erp"."comprobante"."devolucion_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_usuarios_segun_canal" CHECK (CASE WHEN "erp"."venta"."canal" = 'web' THEN "erp"."venta"."vendedora_id" IS NULL AND "erp"."venta"."created_by" IS NULL
        ELSE "erp"."venta"."vendedora_id" IS NOT NULL AND "erp"."venta"."created_by" IS NOT NULL END);--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_canal_valido" CHECK (canal IN ('tienda', 'whatsapp', 'instagram', 'telefono', 'web'));--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_creado_por_segun_medio" CHECK ("erp"."venta_pago"."created_by" IS NOT NULL OR "erp"."venta_pago"."medio_pago" = 'pasarela');--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_medio_valido" CHECK (medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia', 'nota_credito', 'pasarela'));;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_creado_por_segun_motivo" CHECK (("erp"."devolucion"."created_by" IS NULL) = ("erp"."devolucion"."motivo" = 'recojo_vencido'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_recojo_vencido_por_pasarela" CHECK ("erp"."devolucion"."motivo" <> 'recojo_vencido'
        OR ("erp"."devolucion"."reembolso_medio_pago" = 'pasarela' AND "erp"."devolucion"."turno_caja_id" IS NULL
          AND "erp"."devolucion"."tipo" = 'total'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_motivo_valido" CHECK (motivo IN ('cambio', 'falla', 'cancelacion', 'recojo_vencido'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_condiciones" CHECK ("erp"."devolucion"."condiciones_confirmadas" OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion', 'recojo_vencido'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_pasarela_sin_turno" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR "erp"."devolucion"."reembolso_medio_pago" <> 'pasarela'
        OR "erp"."devolucion"."turno_caja_id" IS NULL);--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_reembolso_solo_falla" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR "erp"."devolucion"."reembolso_medio_pago" = 'pasarela'
        OR "erp"."devolucion"."motivo" IN ('falla', 'cancelacion', 'recojo_vencido'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_cancelacion_reembolsada" CHECK ("erp"."devolucion"."motivo" <> 'cancelacion'
        OR ("erp"."devolucion"."reembolso_medio_pago" IN ('yape', 'plin', 'pasarela') AND "erp"."devolucion"."turno_caja_id" IS NULL
          AND "erp"."devolucion"."tipo" = 'total'));--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_reembolso_medio_valido" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR reembolso_medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia', 'pasarela'));--> statement-breakpoint
-- ADR 0021, extendida a la cancelación automática del recojo (pago-web.md, DW-06). La devolución
-- `recojo_vencido` es la única sin usuario (CHECK `devolucion_creado_por_segun_motivo`); este
-- trigger exige que su venta sea web, igual que todo reembolso por la pasarela.
CREATE FUNCTION "erp"."devolucion_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  canal_venta text;
BEGIN
  IF NEW.motivo = 'recojo_vencido' OR NEW.reembolso_medio_pago = 'pasarela' THEN
    SELECT canal INTO canal_venta FROM "erp"."venta" WHERE id = NEW.venta_id;
    IF canal_venta IS DISTINCT FROM 'web' THEN
      RAISE EXCEPTION 'El recojo vencido y el reembolso por la pasarela son solo de una venta web'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'devolucion_pasarela_solo_web';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "devolucion_validar"
  BEFORE INSERT ON "erp"."devolucion"
  FOR EACH ROW EXECUTE FUNCTION "erp"."devolucion_validar"();
--> statement-breakpoint
-- La devolución no se edita (ningún servicio la actualiza): así su motivo y quién la registró,
-- de los que dependen la nota de crédito y el reingreso, no cambian después.
REVOKE UPDATE ON "erp"."devolucion" FROM aspire_app;
--> statement-breakpoint
-- La nota de crédito va sin usuario si y solo si su devolución es la cancelación automática del
-- recojo; la de una devolución de caja o de una cancelación manual siempre lleva quién la emitió.
CREATE FUNCTION "erp"."comprobante_validar_creado_por"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  motivo_devolucion text;
BEGIN
  IF NEW.devolucion_id IS NOT NULL THEN
    SELECT motivo INTO motivo_devolucion FROM "erp"."devolucion" WHERE id = NEW.devolucion_id;
    IF (NEW.created_by IS NULL) IS DISTINCT FROM (motivo_devolucion = 'recojo_vencido') THEN
      RAISE EXCEPTION 'La nota de crédito va sin usuario solo en la cancelación automática del recojo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'comprobante_creado_por';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "comprobante_validar_creado_por"
  BEFORE INSERT ON "erp"."comprobante"
  FOR EACH ROW EXECUTE FUNCTION "erp"."comprobante_validar_creado_por"();
--> statement-breakpoint
-- El reingreso de una devolución va sin usuario si y solo si es la cancelación automática del
-- recojo. El kardex no se edita (0007): basta con validarlo al insertar.
CREATE FUNCTION "erp"."kardex_validar_creado_por"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  motivo_devolucion text;
BEGIN
  IF NEW.devolucion_linea_id IS NOT NULL THEN
    SELECT d.motivo INTO motivo_devolucion
      FROM "erp"."devolucion_linea" dl JOIN "erp"."devolucion" d ON d.id = dl.devolucion_id
      WHERE dl.id = NEW.devolucion_linea_id;
    IF (NEW.created_by IS NULL) IS DISTINCT FROM (motivo_devolucion = 'recojo_vencido') THEN
      RAISE EXCEPTION 'El reingreso va sin usuario solo en la cancelación automática del recojo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'kardex_creado_por';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "kardex_validar_creado_por"
  BEFORE INSERT ON "erp"."movimiento_kardex"
  FOR EACH ROW EXECUTE FUNCTION "erp"."kardex_validar_creado_por"();
--> statement-breakpoint
-- Lo que se cobró y lo que se pidió devolver no cambia: aspire_app (privilegios por defecto de la
-- 0015) solo actualiza el estado del procesamiento y de la devolución.
REVOKE UPDATE ON "erp"."pago_pasarela" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado", "resultado", "operacion_devolucion", "procesado_en", "intentos",
  "ultimo_error", "resuelto_por", "updated_at") ON "erp"."pago_pasarela" TO aspire_app;
--> statement-breakpoint
-- La cola de correo: el worker cambia el estado del envío y borra `para` a los 180 días (regla 7);
-- el tipo y el pedido no cambian.
REVOKE UPDATE ON "erp"."correo" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("para", "estado", "intentos", "proximo_intento_en", "proveedor_id", "ultimo_error",
  "enviado_en", "updated_at") ON "erp"."correo" TO aspire_app;
--> statement-breakpoint
-- aspire_api (pago-web.md, sección 7; rol-api.integracion.test.ts lo fija). Guarda el aviso con
-- firma válida y lee lo justo para responder a la tienda. Sin `tipo` (por defecto `cobro`): la API
-- no puede pedir una devolución. Nada sobre venta, kardex, cliente ni correo.
GRANT INSERT ("proveedor", "pedido_web_id", "transaccion_id", "estado", "monto", "moneda",
  "marca_tarjeta", "ultimos_digitos", "recibido_en", "created_at", "updated_at")
  ON "erp"."pago_pasarela" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("id", "estado", "resultado") ON "erp"."pago_pasarela" TO aspire_api;
--> statement-breakpoint
GRANT SELECT ("venta_id") ON "erp"."pedido_web" TO aspire_api;
--> statement-breakpoint
-- El número del comprobante del pedido (GET /v1/pedidos/{id}): sin cliente ni montos.
GRANT SELECT ("venta_id", "serie", "correlativo") ON "erp"."comprobante" TO aspire_api;

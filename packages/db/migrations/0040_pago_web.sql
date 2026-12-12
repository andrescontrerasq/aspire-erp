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
ALTER TABLE "erp"."movimiento_kardex" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "vendedora_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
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
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_creado_por" CHECK ("erp"."movimiento_kardex"."created_by" IS NOT NULL OR "erp"."movimiento_kardex"."venta_linea_id" IS NOT NULL);--> statement-breakpoint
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
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_creado_por" CHECK ("erp"."comprobante"."created_by" IS NOT NULL OR "erp"."comprobante"."venta_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_usuarios_segun_canal" CHECK (CASE WHEN "erp"."venta"."canal" = 'web' THEN "erp"."venta"."vendedora_id" IS NULL AND "erp"."venta"."created_by" IS NULL
        ELSE "erp"."venta"."vendedora_id" IS NOT NULL AND "erp"."venta"."created_by" IS NOT NULL END);--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_canal_valido" CHECK (canal IN ('tienda', 'whatsapp', 'instagram', 'telefono', 'web'));--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_creado_por_segun_medio" CHECK ("erp"."venta_pago"."created_by" IS NOT NULL OR "erp"."venta_pago"."medio_pago" = 'pasarela');--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_medio_valido" CHECK (medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia', 'nota_credito', 'pasarela'));;--> statement-breakpoint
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

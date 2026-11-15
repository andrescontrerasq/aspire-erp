CREATE SEQUENCE "erp"."devolucion_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."cliente" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo_documento" char(1) NOT NULL,
	"numero_documento" text NOT NULL,
	"nombre" text NOT NULL,
	"telefono" text,
	"email" text,
	"direccion" text,
	"ubigeo" char(6),
	"lista_precio_id" uuid,
	"acepta_marketing" boolean DEFAULT false NOT NULL,
	"consentimiento_en" timestamp with time zone,
	"fecha_nacimiento" date,
	"consiente_fecha_nacimiento" boolean DEFAULT false NOT NULL,
	"consentimiento_fecha_nacimiento_en" timestamp with time zone,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "cliente_documento" UNIQUE("tipo_documento","numero_documento"),
	CONSTRAINT "cliente_tipo_documento_valido" CHECK (tipo_documento IN ('0', '1', '4', '6', '7')),
	CONSTRAINT "cliente_documento_formato" CHECK (("erp"."cliente"."tipo_documento" = '0')
        OR ("erp"."cliente"."tipo_documento" = '1' AND "erp"."cliente"."numero_documento" ~ '^[0-9]{8}$')
        OR ("erp"."cliente"."tipo_documento" = '6' AND "erp"."cliente"."numero_documento" ~ '^[0-9]{11}$')
        OR ("erp"."cliente"."tipo_documento" IN ('4', '7') AND btrim("erp"."cliente"."numero_documento") <> '')),
	CONSTRAINT "cliente_nombre_no_vacio" CHECK (btrim("erp"."cliente"."nombre") <> ''),
	CONSTRAINT "cliente_ubigeo_formato" CHECK ("erp"."cliente"."ubigeo" IS NULL OR "erp"."cliente"."ubigeo" ~ '^[0-9]{6}$'),
	CONSTRAINT "cliente_consentimiento_marketing" CHECK (NOT "erp"."cliente"."acepta_marketing" OR "erp"."cliente"."consentimiento_en" IS NOT NULL),
	CONSTRAINT "cliente_fecha_nacimiento_con_consentimiento" CHECK ("erp"."cliente"."fecha_nacimiento" IS NULL
        OR ("erp"."cliente"."consiente_fecha_nacimiento" AND "erp"."cliente"."consentimiento_fecha_nacimiento_en" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."politica_descuento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"rol" text NOT NULL,
	"porcentaje_maximo" numeric(5, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "politica_descuento_rol_unique" UNIQUE("rol"),
	CONSTRAINT "politica_descuento_rol_valido" CHECK ("erp"."politica_descuento"."rol" IN ('vendedora', 'encargada')),
	CONSTRAINT "politica_descuento_porcentaje" CHECK ("erp"."politica_descuento"."porcentaje_maximo" >= 0 AND "erp"."politica_descuento"."porcentaje_maximo" <= 100)
);
--> statement-breakpoint
CREATE TABLE "erp"."equipo_caja" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"caja_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"token_hash" text NOT NULL,
	"vinculado_por" uuid NOT NULL,
	"vinculado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"desvinculado_por" uuid,
	"desvinculado_en" timestamp with time zone,
	CONSTRAINT "equipo_caja_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "equipo_caja_nombre_no_vacio" CHECK (btrim("erp"."equipo_caja"."nombre") <> ''),
	CONSTRAINT "equipo_caja_desvinculado_completo" CHECK (("erp"."equipo_caja"."desvinculado_en" IS NULL) = ("erp"."equipo_caja"."desvinculado_por" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."aprobacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo" text NOT NULL,
	"estado" text NOT NULL,
	"canal" text NOT NULL,
	"caja_id" uuid,
	"solicitado_por" uuid NOT NULL,
	"aprobado_por" uuid,
	"motivo" text,
	"venta_id" uuid,
	"sku_id" uuid,
	"cantidad" integer,
	"precio_unitario" numeric(14, 2),
	"total_linea" numeric(14, 2),
	"cliente_id" uuid,
	"vence_en" timestamp with time zone,
	"respondida_en" timestamp with time zone,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "aprobacion_tipo_valido" CHECK (tipo IN ('descuento_sobre_tope', 'venta_bajo_costo', 'anulacion', 'correccion_pago', 'devolucion')),
	CONSTRAINT "aprobacion_estado_valido" CHECK (estado IN ('pendiente', 'aprobada', 'rechazada', 'vencida')),
	CONSTRAINT "aprobacion_canal_valido" CHECK (canal IN ('pin', 'remota')),
	CONSTRAINT "aprobacion_no_propia" CHECK ("erp"."aprobacion"."aprobado_por" IS DISTINCT FROM "erp"."aprobacion"."solicitado_por"),
	CONSTRAINT "aprobacion_respuesta_completa" CHECK (("erp"."aprobacion"."estado" IN ('aprobada', 'rechazada')) = ("erp"."aprobacion"."aprobado_por" IS NOT NULL)
        AND ("erp"."aprobacion"."estado" IN ('aprobada', 'rechazada')) = ("erp"."aprobacion"."respondida_en" IS NOT NULL)),
	CONSTRAINT "aprobacion_pin_inmediata" CHECK ("erp"."aprobacion"."canal" = 'remota' OR "erp"."aprobacion"."estado" = 'aprobada'),
	CONSTRAINT "aprobacion_remota_vence" CHECK ("erp"."aprobacion"."canal" = 'pin' OR "erp"."aprobacion"."vence_en" IS NOT NULL),
	CONSTRAINT "aprobacion_linea_para_descuento_y_costo" CHECK ("erp"."aprobacion"."tipo" NOT IN ('descuento_sobre_tope', 'venta_bajo_costo')
        OR ("erp"."aprobacion"."sku_id" IS NOT NULL AND "erp"."aprobacion"."cantidad" > 0 AND "erp"."aprobacion"."precio_unitario" IS NOT NULL
          AND "erp"."aprobacion"."total_linea" IS NOT NULL)),
	CONSTRAINT "aprobacion_venta_para_anulacion_y_pago" CHECK ("erp"."aprobacion"."tipo" NOT IN ('anulacion', 'correccion_pago') OR "erp"."aprobacion"."venta_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "erp"."arqueo" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"turno_caja_id" uuid NOT NULL,
	"medio_pago" text NOT NULL,
	"monto_esperado" numeric(14, 2) NOT NULL,
	"monto_contado" numeric(14, 2) NOT NULL,
	"diferencia" numeric(14, 2) NOT NULL,
	"observacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "arqueo_medio_por_turno" UNIQUE("turno_caja_id","medio_pago"),
	CONSTRAINT "arqueo_medio_valido" CHECK (medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia')),
	CONSTRAINT "arqueo_contado_no_negativo" CHECK ("erp"."arqueo"."monto_contado" >= 0),
	CONSTRAINT "arqueo_diferencia_cuadra" CHECK ("erp"."arqueo"."diferencia" = "erp"."arqueo"."monto_contado" - "erp"."arqueo"."monto_esperado"),
	CONSTRAINT "arqueo_observacion_si_hay_diferencia" CHECK ("erp"."arqueo"."diferencia" = 0 OR btrim(coalesce("erp"."arqueo"."observacion", '')) <> '')
);
--> statement-breakpoint
CREATE TABLE "erp"."comprobante" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo_documento" char(2) NOT NULL,
	"serie_id" uuid NOT NULL,
	"serie" char(4) NOT NULL,
	"correlativo" integer NOT NULL,
	"fecha_emision" date NOT NULL,
	"venta_id" uuid,
	"devolucion_id" uuid,
	"comprobante_referencia_id" uuid,
	"motivo_nota" char(2),
	"cliente_tipo_documento" char(1) NOT NULL,
	"cliente_numero_documento" text NOT NULL,
	"cliente_nombre" text NOT NULL,
	"cliente_direccion" text,
	"moneda" char(3) DEFAULT 'PEN' NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"estado_sunat" text DEFAULT 'pendiente' NOT NULL,
	"codigo_respuesta" text,
	"descripcion_respuesta" text,
	"hash" text,
	"enlace_xml" text,
	"enlace_cdr" text,
	"enlace_pdf" text,
	"por_dar_de_baja" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "comprobante_serie_correlativo" UNIQUE("serie_id","correlativo"),
	CONSTRAINT "comprobante_tipo_valido" CHECK (tipo_documento IN ('01', '03', '07')),
	CONSTRAINT "comprobante_estado_sunat_valido" CHECK (estado_sunat IN ('pendiente', 'enviado', 'aceptado', 'observado', 'rechazado', 'de_baja')),
	CONSTRAINT "comprobante_cliente_tipo_valido" CHECK (cliente_tipo_documento IN ('0', '1', '4', '6', '7')),
	CONSTRAINT "comprobante_moneda" CHECK ("erp"."comprobante"."moneda" = 'PEN'),
	CONSTRAINT "comprobante_correlativo_rango" CHECK ("erp"."comprobante"."correlativo" BETWEEN 1 AND 99999999),
	CONSTRAINT "comprobante_total_positivo" CHECK ("erp"."comprobante"."total" > 0),
	CONSTRAINT "comprobante_montos_cuadran" CHECK ("erp"."comprobante"."total" = "erp"."comprobante"."base_imponible" + "erp"."comprobante"."igv"),
	CONSTRAINT "comprobante_origen_segun_tipo" CHECK (CASE WHEN "erp"."comprobante"."tipo_documento" = '07'
        THEN "erp"."comprobante"."devolucion_id" IS NOT NULL AND "erp"."comprobante"."venta_id" IS NULL
          AND "erp"."comprobante"."comprobante_referencia_id" IS NOT NULL AND "erp"."comprobante"."motivo_nota" IS NOT NULL
        ELSE "erp"."comprobante"."venta_id" IS NOT NULL AND "erp"."comprobante"."devolucion_id" IS NULL
          AND "erp"."comprobante"."comprobante_referencia_id" IS NULL AND "erp"."comprobante"."motivo_nota" IS NULL
      END),
	CONSTRAINT "comprobante_motivo_nota_valido" CHECK ("erp"."comprobante"."motivo_nota" IS NULL OR motivo_nota IN ('06', '07')),
	CONSTRAINT "comprobante_factura_con_ruc" CHECK ("erp"."comprobante"."tipo_documento" <> '01' OR "erp"."comprobante"."cliente_tipo_documento" = '6')
);
--> statement-breakpoint
CREATE TABLE "erp"."comprobante_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"comprobante_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"descripcion" text NOT NULL,
	"unidad_medida" text NOT NULL,
	"cantidad" integer NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"precio_unitario" numeric(14, 2) NOT NULL,
	"afectacion_igv" char(2) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comprobante_linea_cantidad_positiva" CHECK ("erp"."comprobante_linea"."cantidad" > 0),
	CONSTRAINT "comprobante_linea_unidad_valida" CHECK (unidad_medida IN ('NIU', 'ZZ')),
	CONSTRAINT "comprobante_linea_afectacion_valida" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "comprobante_linea_total_positivo" CHECK ("erp"."comprobante_linea"."total" > 0),
	CONSTRAINT "comprobante_linea_montos_cuadran" CHECK ("erp"."comprobante_linea"."total" = "erp"."comprobante_linea"."base_imponible" + "erp"."comprobante_linea"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."devolucion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"numero" text DEFAULT 'DV-' || lpad(nextval('erp.devolucion_numero_seq')::text, 6, '0') NOT NULL,
	"venta_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"motivo" text NOT NULL,
	"tipo" text NOT NULL,
	"condiciones_confirmadas" boolean DEFAULT false NOT NULL,
	"saldo_vence_en" timestamp with time zone,
	"reembolso_medio_pago" text,
	"reembolso_monto" numeric(14, 2),
	"reembolso_numero_operacion" text,
	"turno_caja_id" uuid,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "devolucion_numero_unique" UNIQUE("numero"),
	CONSTRAINT "devolucion_motivo_valido" CHECK (motivo IN ('cambio', 'falla')),
	CONSTRAINT "devolucion_tipo_valido" CHECK (tipo IN ('parcial', 'total')),
	CONSTRAINT "devolucion_condiciones" CHECK ("erp"."devolucion"."condiciones_confirmadas" OR "erp"."devolucion"."motivo" = 'falla'),
	CONSTRAINT "devolucion_total_positivo" CHECK ("erp"."devolucion"."total" > 0),
	CONSTRAINT "devolucion_montos_cuadran" CHECK ("erp"."devolucion"."total" = "erp"."devolucion"."base_imponible" + "erp"."devolucion"."igv"),
	CONSTRAINT "devolucion_reembolso_solo_falla" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR "erp"."devolucion"."motivo" = 'falla'),
	CONSTRAINT "devolucion_reembolso_o_saldo" CHECK (CASE WHEN "erp"."devolucion"."reembolso_medio_pago" IS NULL
        THEN "erp"."devolucion"."saldo_vence_en" IS NOT NULL AND "erp"."devolucion"."reembolso_monto" IS NULL
          AND "erp"."devolucion"."reembolso_numero_operacion" IS NULL AND "erp"."devolucion"."turno_caja_id" IS NULL
        ELSE "erp"."devolucion"."saldo_vence_en" IS NULL AND "erp"."devolucion"."reembolso_monto" = "erp"."devolucion"."total"
          AND "erp"."devolucion"."turno_caja_id" IS NOT NULL
          AND ("erp"."devolucion"."reembolso_medio_pago" = 'efectivo') = ("erp"."devolucion"."reembolso_numero_operacion" IS NULL)
      END),
	CONSTRAINT "devolucion_reembolso_medio_valido" CHECK ("erp"."devolucion"."reembolso_medio_pago" IS NULL OR reembolso_medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia'))
);
--> statement-breakpoint
CREATE TABLE "erp"."devolucion_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"devolucion_id" uuid NOT NULL,
	"venta_linea_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" numeric(14, 6) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devolucion_linea_una_por_linea" UNIQUE("devolucion_id","venta_linea_id"),
	CONSTRAINT "devolucion_linea_cantidad_positiva" CHECK ("erp"."devolucion_linea"."cantidad" > 0),
	CONSTRAINT "devolucion_linea_costo_no_negativo" CHECK ("erp"."devolucion_linea"."costo_unitario" >= 0),
	CONSTRAINT "devolucion_linea_total_positivo" CHECK ("erp"."devolucion_linea"."total" > 0),
	CONSTRAINT "devolucion_linea_montos_cuadran" CHECK ("erp"."devolucion_linea"."total" = "erp"."devolucion_linea"."base_imponible" + "erp"."devolucion_linea"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."movimiento_caja" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"turno_caja_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"motivo" text NOT NULL,
	"usuario_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movimiento_caja_tipo_valido" CHECK (tipo IN ('ingreso', 'egreso')),
	CONSTRAINT "movimiento_caja_monto_positivo" CHECK ("erp"."movimiento_caja"."monto" > 0),
	CONSTRAINT "movimiento_caja_motivo_no_vacio" CHECK (btrim("erp"."movimiento_caja"."motivo") <> '')
);
--> statement-breakpoint
CREATE TABLE "erp"."turno_caja" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"caja_id" uuid NOT NULL,
	"estado" text DEFAULT 'abierto' NOT NULL,
	"abierto_por" uuid NOT NULL,
	"abierto_en" timestamp with time zone DEFAULT now() NOT NULL,
	"fondo_inicial" numeric(14, 2) NOT NULL,
	"observacion_apertura" text,
	"cerrado_por" uuid,
	"cerrado_en" timestamp with time zone,
	"fondo_queda" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "turno_estado_valido" CHECK (estado IN ('abierto', 'cerrado')),
	CONSTRAINT "turno_fondo_inicial_no_negativo" CHECK ("erp"."turno_caja"."fondo_inicial" >= 0),
	CONSTRAINT "turno_fondo_queda_no_negativo" CHECK ("erp"."turno_caja"."fondo_queda" IS NULL OR "erp"."turno_caja"."fondo_queda" >= 0),
	CONSTRAINT "turno_cierre_completo" CHECK (("erp"."turno_caja"."estado" = 'cerrado') = ("erp"."turno_caja"."cerrado_por" IS NOT NULL)
        AND ("erp"."turno_caja"."estado" = 'cerrado') = ("erp"."turno_caja"."cerrado_en" IS NOT NULL)
        AND ("erp"."turno_caja"."estado" = 'cerrado') = ("erp"."turno_caja"."fondo_queda" IS NOT NULL)),
	CONSTRAINT "turno_cierre_despues_de_apertura" CHECK ("erp"."turno_caja"."cerrado_en" IS NULL OR "erp"."turno_caja"."cerrado_en" >= "erp"."turno_caja"."abierto_en")
);
--> statement-breakpoint
CREATE TABLE "erp"."venta" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"local_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"turno_caja_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"vendedora_id" uuid NOT NULL,
	"canal" text DEFAULT 'tienda' NOT NULL,
	"tipo_comprobante" char(2) NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"estado" text DEFAULT 'completada' NOT NULL,
	"anulada_por" uuid,
	"anulada_en" timestamp with time zone,
	"motivo_anulacion" text,
	"descuento_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "venta_canal_valido" CHECK (canal IN ('tienda')),
	CONSTRAINT "venta_tipo_comprobante_valido" CHECK (tipo_comprobante IN ('01', '03')),
	CONSTRAINT "venta_estado_valido" CHECK (estado IN ('completada', 'anulada')),
	CONSTRAINT "venta_anulacion_completa" CHECK (("erp"."venta"."estado" = 'anulada') = ("erp"."venta"."anulada_por" IS NOT NULL)
        AND ("erp"."venta"."estado" = 'anulada') = ("erp"."venta"."anulada_en" IS NOT NULL)
        AND ("erp"."venta"."estado" = 'anulada') = (btrim(coalesce("erp"."venta"."motivo_anulacion", '')) <> '')),
	CONSTRAINT "venta_total_positivo" CHECK ("erp"."venta"."total" > 0),
	CONSTRAINT "venta_descuento_no_negativo" CHECK ("erp"."venta"."descuento_total" >= 0),
	CONSTRAINT "venta_montos_cuadran" CHECK ("erp"."venta"."total" = "erp"."venta"."base_imponible" + "erp"."venta"."igv")
);
--> statement-breakpoint
CREATE TABLE "erp"."venta_linea" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"venta_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_lista" numeric(14, 2) NOT NULL,
	"origen_precio" text NOT NULL,
	"precio_unitario" numeric(14, 2) NOT NULL,
	"descuento" numeric(14, 2) DEFAULT '0' NOT NULL,
	"descuento_motivo" text,
	"descuento_motivo_texto" text,
	"descuento_autorizado_por" uuid,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"valor_unitario" numeric(14, 6) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"costo_unitario" numeric(14, 6) NOT NULL,
	"costo_total" numeric(14, 2) NOT NULL,
	"bajo_costo_autorizado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venta_linea_cantidad_positiva" CHECK ("erp"."venta_linea"."cantidad" > 0),
	CONSTRAINT "venta_linea_origen_valido" CHECK (origen_precio IN ('base', 'escala', 'lista_cliente')),
	CONSTRAINT "venta_linea_motivo_valido" CHECK ("erp"."venta_linea"."descuento_motivo" IS NULL OR descuento_motivo IN ('cliente_frecuente', 'producto_con_falla', 'ajuste_precio', 'liquidacion', 'otro')),
	CONSTRAINT "venta_linea_afectacion_valida" CHECK (afectacion_igv IN ('10', '20', '30')),
	CONSTRAINT "venta_linea_precios_positivos" CHECK ("erp"."venta_linea"."precio_lista" > 0 AND "erp"."venta_linea"."precio_unitario" > 0),
	CONSTRAINT "venta_linea_descuento_no_negativo" CHECK ("erp"."venta_linea"."descuento" >= 0),
	CONSTRAINT "venta_linea_descuento_con_motivo" CHECK (("erp"."venta_linea"."descuento" > 0) = ("erp"."venta_linea"."descuento_motivo" IS NOT NULL)),
	CONSTRAINT "venta_linea_motivo_otro_con_texto" CHECK ("erp"."venta_linea"."descuento_motivo" IS DISTINCT FROM 'otro' OR btrim(coalesce("erp"."venta_linea"."descuento_motivo_texto", '')) <> ''),
	CONSTRAINT "venta_linea_total_positivo" CHECK ("erp"."venta_linea"."total" > 0),
	CONSTRAINT "venta_linea_montos_cuadran" CHECK ("erp"."venta_linea"."total" = "erp"."venta_linea"."base_imponible" + "erp"."venta_linea"."igv"),
	CONSTRAINT "venta_linea_costo_no_negativo" CHECK ("erp"."venta_linea"."costo_unitario" >= 0 AND "erp"."venta_linea"."costo_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "erp"."venta_pago" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"venta_id" uuid NOT NULL,
	"medio_pago" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"numero_operacion" text,
	"monto_recibido" numeric(14, 2),
	"vuelto" numeric(14, 2),
	"comprobante_id" uuid,
	"reemplaza_a_id" uuid,
	"reemplazado_en" timestamp with time zone,
	"aprobacion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "venta_pago_medio_valido" CHECK (medio_pago IN ('efectivo', 'yape', 'plin', 'tarjeta', 'transferencia', 'nota_credito')),
	CONSTRAINT "venta_pago_monto_positivo" CHECK ("erp"."venta_pago"."monto" > 0),
	CONSTRAINT "venta_pago_datos_segun_medio" CHECK (CASE "erp"."venta_pago"."medio_pago"
        WHEN 'efectivo' THEN "erp"."venta_pago"."numero_operacion" IS NULL AND "erp"."venta_pago"."comprobante_id" IS NULL
          AND "erp"."venta_pago"."monto_recibido" IS NOT NULL AND "erp"."venta_pago"."vuelto" IS NOT NULL
          AND "erp"."venta_pago"."vuelto" >= 0 AND "erp"."venta_pago"."vuelto" = "erp"."venta_pago"."monto_recibido" - "erp"."venta_pago"."monto"
        WHEN 'nota_credito' THEN "erp"."venta_pago"."comprobante_id" IS NOT NULL AND "erp"."venta_pago"."numero_operacion" IS NULL
          AND "erp"."venta_pago"."monto_recibido" IS NULL AND "erp"."venta_pago"."vuelto" IS NULL
        ELSE btrim(coalesce("erp"."venta_pago"."numero_operacion", '')) <> '' AND "erp"."venta_pago"."comprobante_id" IS NULL
          AND "erp"."venta_pago"."monto_recibido" IS NULL AND "erp"."venta_pago"."vuelto" IS NULL
      END),
	CONSTRAINT "venta_pago_reemplazo_aprobado" CHECK ("erp"."venta_pago"."reemplaza_a_id" IS NULL OR "erp"."venta_pago"."aprobacion_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" DROP CONSTRAINT "kardex_un_solo_origen";--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "admite_cambio" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "venta_linea_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD COLUMN "devolucion_linea_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."caja" ADD COLUMN "fondo_fijo" numeric(14, 2) DEFAULT '100.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_lista_precio_id_lista_precio_id_fk" FOREIGN KEY ("lista_precio_id") REFERENCES "erp"."lista_precio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cliente" ADD CONSTRAINT "cliente_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."politica_descuento" ADD CONSTRAINT "politica_descuento_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."equipo_caja" ADD CONSTRAINT "equipo_caja_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."equipo_caja" ADD CONSTRAINT "equipo_caja_vinculado_por_usuario_id_fk" FOREIGN KEY ("vinculado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."equipo_caja" ADD CONSTRAINT "equipo_caja_desvinculado_por_usuario_id_fk" FOREIGN KEY ("desvinculado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_solicitado_por_usuario_id_fk" FOREIGN KEY ("solicitado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_aprobado_por_usuario_id_fk" FOREIGN KEY ("aprobado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."aprobacion" ADD CONSTRAINT "aprobacion_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."arqueo" ADD CONSTRAINT "arqueo_turno_caja_id_turno_caja_id_fk" FOREIGN KEY ("turno_caja_id") REFERENCES "erp"."turno_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."arqueo" ADD CONSTRAINT "arqueo_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_serie_id_serie_id_fk" FOREIGN KEY ("serie_id") REFERENCES "erp"."serie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_comprobante_referencia_id_comprobante_id_fk" FOREIGN KEY ("comprobante_referencia_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD CONSTRAINT "comprobante_linea_comprobante_id_comprobante_id_fk" FOREIGN KEY ("comprobante_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD CONSTRAINT "comprobante_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_turno_caja_id_turno_caja_id_fk" FOREIGN KEY ("turno_caja_id") REFERENCES "erp"."turno_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion" ADD CONSTRAINT "devolucion_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion_linea" ADD CONSTRAINT "devolucion_linea_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."devolucion_linea" ADD CONSTRAINT "devolucion_linea_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_caja" ADD CONSTRAINT "movimiento_caja_turno_caja_id_turno_caja_id_fk" FOREIGN KEY ("turno_caja_id") REFERENCES "erp"."turno_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_caja" ADD CONSTRAINT "movimiento_caja_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."turno_caja" ADD CONSTRAINT "turno_caja_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."turno_caja" ADD CONSTRAINT "turno_caja_abierto_por_usuario_id_fk" FOREIGN KEY ("abierto_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."turno_caja" ADD CONSTRAINT "turno_caja_cerrado_por_usuario_id_fk" FOREIGN KEY ("cerrado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_turno_caja_id_turno_caja_id_fk" FOREIGN KEY ("turno_caja_id") REFERENCES "erp"."turno_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_almacen_id_almacen_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "erp"."almacen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_vendedora_id_usuario_id_fk" FOREIGN KEY ("vendedora_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_anulada_por_usuario_id_fk" FOREIGN KEY ("anulada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_descuento_autorizado_por_usuario_id_fk" FOREIGN KEY ("descuento_autorizado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_bajo_costo_autorizado_por_usuario_id_fk" FOREIGN KEY ("bajo_costo_autorizado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_comprobante_id_comprobante_id_fk" FOREIGN KEY ("comprobante_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_reemplaza_a_id_venta_pago_id_fk" FOREIGN KEY ("reemplaza_a_id") REFERENCES "erp"."venta_pago"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_aprobacion_id_aprobacion_id_fk" FOREIGN KEY ("aprobacion_id") REFERENCES "erp"."aprobacion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."venta_pago" ADD CONSTRAINT "venta_pago_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipo_caja_caja" ON "erp"."equipo_caja" USING btree ("caja_id");--> statement-breakpoint
CREATE INDEX "aprobacion_pendiente_caja" ON "erp"."aprobacion" USING btree ("caja_id","fecha") WHERE "erp"."aprobacion"."estado" = 'pendiente';--> statement-breakpoint
CREATE INDEX "aprobacion_venta" ON "erp"."aprobacion" USING btree ("venta_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comprobante_una_por_venta" ON "erp"."comprobante" USING btree ("venta_id") WHERE "erp"."comprobante"."venta_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "comprobante_una_por_devolucion" ON "erp"."comprobante" USING btree ("devolucion_id") WHERE "erp"."comprobante"."devolucion_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "comprobante_fecha" ON "erp"."comprobante" USING btree ("fecha_emision");--> statement-breakpoint
CREATE INDEX "comprobante_estado_sunat" ON "erp"."comprobante" USING btree ("estado_sunat");--> statement-breakpoint
CREATE INDEX "comprobante_referencia" ON "erp"."comprobante" USING btree ("comprobante_referencia_id");--> statement-breakpoint
CREATE INDEX "comprobante_linea_comprobante" ON "erp"."comprobante_linea" USING btree ("comprobante_id");--> statement-breakpoint
CREATE INDEX "devolucion_venta" ON "erp"."devolucion" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "devolucion_turno" ON "erp"."devolucion" USING btree ("turno_caja_id");--> statement-breakpoint
CREATE INDEX "devolucion_linea_venta_linea" ON "erp"."devolucion_linea" USING btree ("venta_linea_id");--> statement-breakpoint
CREATE INDEX "movimiento_caja_turno" ON "erp"."movimiento_caja" USING btree ("turno_caja_id");--> statement-breakpoint
CREATE UNIQUE INDEX "turno_un_abierto_por_caja" ON "erp"."turno_caja" USING btree ("caja_id") WHERE "erp"."turno_caja"."estado" = 'abierto';--> statement-breakpoint
CREATE INDEX "turno_caja_abierto_en" ON "erp"."turno_caja" USING btree ("caja_id","abierto_en");--> statement-breakpoint
CREATE INDEX "venta_turno" ON "erp"."venta" USING btree ("turno_caja_id");--> statement-breakpoint
CREATE INDEX "venta_local_fecha" ON "erp"."venta" USING btree ("local_id","fecha");--> statement-breakpoint
CREATE INDEX "venta_cliente" ON "erp"."venta" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "venta_linea_venta" ON "erp"."venta_linea" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "venta_linea_sku" ON "erp"."venta_linea" USING btree ("sku_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venta_pago_nota_una_vez" ON "erp"."venta_pago" USING btree ("comprobante_id") WHERE "erp"."venta_pago"."comprobante_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "venta_pago_reemplazo_unico" ON "erp"."venta_pago" USING btree ("reemplaza_a_id") WHERE "erp"."venta_pago"."reemplaza_a_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "venta_pago_venta" ON "erp"."venta_pago" USING btree ("venta_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_venta_linea_id_venta_linea_id_fk" FOREIGN KEY ("venta_linea_id") REFERENCES "erp"."venta_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "movimiento_kardex_devolucion_linea_id_devolucion_linea_id_fk" FOREIGN KEY ("devolucion_linea_id") REFERENCES "erp"."devolucion_linea"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kardex_venta_linea" ON "erp"."movimiento_kardex" USING btree ("venta_linea_id");--> statement-breakpoint
CREATE INDEX "kardex_devolucion_linea" ON "erp"."movimiento_kardex" USING btree ("devolucion_linea_id");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_kardex" ADD CONSTRAINT "kardex_un_solo_origen" CHECK (num_nonnulls("erp"."movimiento_kardex"."transferencia_linea_id", "erp"."movimiento_kardex"."ajuste_linea_id", "erp"."movimiento_kardex"."recepcion_linea_id", "erp"."movimiento_kardex"."venta_linea_id", "erp"."movimiento_kardex"."devolucion_linea_id") = 1);--> statement-breakpoint
ALTER TABLE "erp"."caja" ADD CONSTRAINT "caja_fondo_fijo_no_negativo" CHECK ("erp"."caja"."fondo_fijo" >= 0);
CREATE TABLE "erp"."puntos_canje" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"puntos" integer NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"estado" text DEFAULT 'pedido' NOT NULL,
	"codigo_hash" text NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"vence_codigo_en" timestamp with time zone NOT NULL,
	"pedido_mensaje_id" uuid,
	"pedido_web_id" uuid,
	"venta_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "puntos_canje_estado_valido" CHECK (estado IN ('pedido', 'reservado', 'aplicado', 'liberado')),
	CONSTRAINT "puntos_canje_positivo" CHECK ("erp"."puntos_canje"."puntos" > 0 AND "erp"."puntos_canje"."monto" > 0),
	CONSTRAINT "puntos_canje_intentos" CHECK ("erp"."puntos_canje"."intentos" BETWEEN 0 AND 5),
	CONSTRAINT "puntos_canje_un_destino" CHECK (num_nonnulls("erp"."puntos_canje"."pedido_mensaje_id", "erp"."puntos_canje"."pedido_web_id") <= 1),
	CONSTRAINT "puntos_canje_aplicado_con_venta" CHECK (("erp"."puntos_canje"."estado" = 'aplicado') = ("erp"."puntos_canje"."venta_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."puntos_cuenta" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"terminos_version" text NOT NULL,
	"inscrito_en" timestamp with time zone DEFAULT now() NOT NULL,
	"inscrito_por" uuid,
	"canal" text NOT NULL,
	"retirado_en" timestamp with time zone,
	"aviso_vencimiento_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "puntos_cuenta_canal_valido" CHECK (canal IN ('tienda', 'chat', 'web')),
	CONSTRAINT "puntos_cuenta_terminos" CHECK (btrim("erp"."puntos_cuenta"."terminos_version") <> '' AND length("erp"."puntos_cuenta"."terminos_version") <= 40),
	CONSTRAINT "puntos_cuenta_inscrito_por" CHECK (("erp"."puntos_cuenta"."canal" = 'web') = ("erp"."puntos_cuenta"."inscrito_por" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."puntos_movimiento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"puntos" integer NOT NULL,
	"disponible_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"venta_id" uuid,
	"devolucion_id" uuid,
	"canje_id" uuid,
	"motivo" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "puntos_movimiento_tipo_valido" CHECK (tipo IN ('gana', 'revierte', 'canjea', 'devuelve_canje', 'vence', 'ajuste', 'retiro')),
	CONSTRAINT "puntos_movimiento_signo" CHECK (CASE "erp"."puntos_movimiento"."tipo"
        WHEN 'gana' THEN "erp"."puntos_movimiento"."puntos" > 0
        WHEN 'devuelve_canje' THEN "erp"."puntos_movimiento"."puntos" > 0
        WHEN 'ajuste' THEN "erp"."puntos_movimiento"."puntos" <> 0
        ELSE "erp"."puntos_movimiento"."puntos" < 0 END),
	CONSTRAINT "puntos_movimiento_referencias" CHECK (CASE "erp"."puntos_movimiento"."tipo"
        WHEN 'gana' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL
        WHEN 'canjea' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL AND "erp"."puntos_movimiento"."canje_id" IS NOT NULL
        WHEN 'revierte' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL
        WHEN 'devuelve_canje' THEN "erp"."puntos_movimiento"."venta_id" IS NOT NULL AND "erp"."puntos_movimiento"."canje_id" IS NOT NULL
        ELSE true END),
	CONSTRAINT "puntos_movimiento_ajuste_con_motivo" CHECK (("erp"."puntos_movimiento"."tipo" = 'ajuste') = ("erp"."puntos_movimiento"."motivo" IS NOT NULL)
        AND ("erp"."puntos_movimiento"."motivo" IS NULL OR (btrim("erp"."puntos_movimiento"."motivo") <> '' AND length("erp"."puntos_movimiento"."motivo") <= 300)))
);
--> statement-breakpoint
CREATE TABLE "erp"."puntos_parametro" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"puntos_por_sol" integer NOT NULL,
	"valor_punto" numeric(14, 4) NOT NULL,
	"minimo_canje" integer NOT NULL,
	"multiplo_canje" integer NOT NULL,
	"tope_porcentaje" integer NOT NULL,
	"dias_disponible" integer NOT NULL,
	"dias_vencer" integer NOT NULL,
	"dias_aviso" integer NOT NULL,
	"vigente_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"vigente_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "puntos_parametro_valores" CHECK ("erp"."puntos_parametro"."puntos_por_sol" > 0 AND "erp"."puntos_parametro"."valor_punto" > 0 AND "erp"."puntos_parametro"."multiplo_canje" > 0
        AND "erp"."puntos_parametro"."minimo_canje" > 0 AND "erp"."puntos_parametro"."minimo_canje" % "erp"."puntos_parametro"."multiplo_canje" = 0
        AND "erp"."puntos_parametro"."tope_porcentaje" BETWEEN 1 AND 100 AND "erp"."puntos_parametro"."dias_disponible" >= 0
        AND "erp"."puntos_parametro"."dias_vencer" > 0 AND "erp"."puntos_parametro"."dias_aviso" > 0 AND "erp"."puntos_parametro"."dias_aviso" < "erp"."puntos_parametro"."dias_vencer"),
	CONSTRAINT "puntos_parametro_multiplo_en_decimos" CHECK (mod("erp"."puntos_parametro"."valor_punto" * "erp"."puntos_parametro"."multiplo_canje" * 10, 1) = 0),
	CONSTRAINT "puntos_parametro_vigencia_ordenada" CHECK ("erp"."puntos_parametro"."vigente_hasta" IS NULL OR "erp"."puntos_parametro"."vigente_desde" < "erp"."puntos_parametro"."vigente_hasta")
);
--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_entidad_valida";--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_codigo_cifrado";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD COLUMN "descuento_puntos" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_cuenta_id_puntos_cuenta_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "erp"."puntos_cuenta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_pedido_mensaje_id_pedido_mensaje_id_fk" FOREIGN KEY ("pedido_mensaje_id") REFERENCES "erp"."pedido_mensaje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_pedido_web_id_pedido_web_id_fk" FOREIGN KEY ("pedido_web_id") REFERENCES "erp"."pedido_web"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_canje" ADD CONSTRAINT "puntos_canje_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_cuenta" ADD CONSTRAINT "puntos_cuenta_cliente_id_cliente_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "erp"."cliente"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_cuenta" ADD CONSTRAINT "puntos_cuenta_inscrito_por_usuario_id_fk" FOREIGN KEY ("inscrito_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_cuenta_id_puntos_cuenta_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "erp"."puntos_cuenta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_venta_id_venta_id_fk" FOREIGN KEY ("venta_id") REFERENCES "erp"."venta"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_canje_id_puntos_canje_id_fk" FOREIGN KEY ("canje_id") REFERENCES "erp"."puntos_canje"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_movimiento" ADD CONSTRAINT "puntos_movimiento_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."puntos_parametro" ADD CONSTRAINT "puntos_parametro_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "puntos_canje_cuenta_estado" ON "erp"."puntos_canje" USING btree ("cuenta_id","estado");--> statement-breakpoint
CREATE INDEX "puntos_canje_pedido_mensaje" ON "erp"."puntos_canje" USING btree ("pedido_mensaje_id");--> statement-breakpoint
CREATE INDEX "puntos_canje_pedido_web" ON "erp"."puntos_canje" USING btree ("pedido_web_id");--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_canje_venta" ON "erp"."puntos_canje" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "puntos_canje_created_by_idx" ON "erp"."puntos_canje" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_cuenta_cliente" ON "erp"."puntos_cuenta" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "puntos_cuenta_inscrito_por_idx" ON "erp"."puntos_cuenta" USING btree ("inscrito_por");--> statement-breakpoint
CREATE INDEX "puntos_movimiento_cuenta" ON "erp"."puntos_movimiento" USING btree ("cuenta_id","created_at");--> statement-breakpoint
CREATE INDEX "puntos_movimiento_venta" ON "erp"."puntos_movimiento" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "puntos_movimiento_devolucion" ON "erp"."puntos_movimiento" USING btree ("devolucion_id");--> statement-breakpoint
CREATE INDEX "puntos_movimiento_canje" ON "erp"."puntos_movimiento" USING btree ("canje_id");--> statement-breakpoint
CREATE INDEX "puntos_movimiento_created_by_idx" ON "erp"."puntos_movimiento" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_movimiento_gana_una_vez" ON "erp"."puntos_movimiento" USING btree ("venta_id") WHERE "erp"."puntos_movimiento"."tipo" = 'gana';--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_movimiento_canjea_una_vez" ON "erp"."puntos_movimiento" USING btree ("venta_id") WHERE "erp"."puntos_movimiento"."tipo" = 'canjea';--> statement-breakpoint
CREATE UNIQUE INDEX "puntos_parametro_uno_vigente" ON "erp"."puntos_parametro" USING btree ((true)) WHERE "erp"."puntos_parametro"."vigente_hasta" IS NULL;--> statement-breakpoint
CREATE INDEX "puntos_parametro_desde" ON "erp"."puntos_parametro" USING btree ("vigente_desde");--> statement-breakpoint
CREATE INDEX "puntos_parametro_created_by_idx" ON "erp"."puntos_parametro" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "correo_uno_por_canje" ON "erp"."correo" USING btree ("entidad_id") WHERE "erp"."correo"."entidad" = 'puntos_canje';--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_puntos_cuenta" CHECK (("erp"."correo"."entidad" = 'puntos_cuenta')
        = ("erp"."correo"."tipo" IN ('terminos_puntos', 'aviso_vencimiento_puntos')));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_tipo_valido" CHECK (tipo IN ('pedido_confirmado', 'comprobante', 'pedido_despachado', 'listo_para_recoger', 'recordatorio_recojo', 'pedido_cancelado', 'alerta_tienda', 'codigo_verificacion', 'codigo_puntos', 'terminos_puntos', 'aviso_vencimiento_puntos'));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_entidad_valida" CHECK (entidad IN ('pedido_web', 'alerta', 'cliente_codigo_web', 'puntos_canje', 'puntos_cuenta'));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_codigo_cifrado" CHECK (CASE
        WHEN "erp"."correo"."tipo" = 'codigo_verificacion' THEN "erp"."correo"."entidad" = 'cliente_codigo_web'
          AND ("erp"."correo"."estado" = 'pendiente') = ("erp"."correo"."codigo_cifrado" IS NOT NULL)
        WHEN "erp"."correo"."tipo" = 'codigo_puntos' THEN "erp"."correo"."entidad" = 'puntos_canje'
          AND ("erp"."correo"."estado" = 'pendiente') = ("erp"."correo"."codigo_cifrado" IS NOT NULL)
        ELSE "erp"."correo"."entidad" NOT IN ('cliente_codigo_web', 'puntos_canje')
          AND "erp"."correo"."codigo_cifrado" IS NULL END);--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_puntos_solo_producto" CHECK ("erp"."venta_linea"."descuento_puntos" >= 0 AND ("erp"."venta_linea"."descuento_puntos" = 0 OR "erp"."venta_linea"."tipo" = 'producto'));--> statement-breakpoint
-- Movimientos de puntos: solo se insertan (el saldo es su suma; puntos.md, sección 1).
CREATE TRIGGER "puntos_movimiento_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."puntos_movimiento"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "puntos_movimiento_sin_truncate"
  BEFORE TRUNCATE ON "erp"."puntos_movimiento"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Parámetros con historial (regla 26): una fila vigente solo se cierra.
CREATE FUNCTION "erp"."puntos_parametro_solo_cerrar"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.puntos_parametro no se borra: se cierra con vigente_hasta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.vigente_hasta IS NOT NULL THEN
    RAISE EXCEPTION 'erp.puntos_parametro ya cerrado: no se modifica'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.vigente_hasta IS NULL
     OR (to_jsonb(NEW) - 'vigente_hasta') IS DISTINCT FROM (to_jsonb(OLD) - 'vigente_hasta') THEN
    RAISE EXCEPTION 'erp.puntos_parametro solo admite cerrarse (vigente_hasta); para cambiarlo se crea otro'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "puntos_parametro_solo_cerrar"
  BEFORE UPDATE OR DELETE ON "erp"."puntos_parametro"
  FOR EACH ROW EXECUTE FUNCTION "erp"."puntos_parametro_solo_cerrar"();
--> statement-breakpoint
CREATE TRIGGER "puntos_parametro_sin_truncate"
  BEFORE TRUNCATE ON "erp"."puntos_parametro"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015). Del
-- movimiento solo inserta; del parámetro solo cierra (vigente_hasta). La cuenta y el canje sí se
-- actualizan (retiro, aviso, estado e intentos del código). La API de la tienda (7.2) tendrá sus
-- funciones SECURITY DEFINER; ni ella ni analytics leen estas tablas (ADR 0017).
REVOKE UPDATE ON "erp"."puntos_movimiento" FROM aspire_app;
--> statement-breakpoint
REVOKE UPDATE ON "erp"."puntos_parametro" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("vigente_hasta") ON "erp"."puntos_parametro" TO aspire_app;
--> statement-breakpoint
REVOKE ALL ON "erp"."puntos_movimiento", "erp"."puntos_parametro", "erp"."puntos_cuenta", "erp"."puntos_canje" FROM aspire_api, aspire_analytics;

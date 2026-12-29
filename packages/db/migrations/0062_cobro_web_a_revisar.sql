-- Migración 0062 (docs/modulos/pago-web.md, sección 12; aprobada por Andrés el 2026-12-29): cómo
-- terminó un cobro web «a revisar», sus dos correos a la clienta y lo que la API lee de él. Solo
-- agrega: ninguna fila cambia. Un cobro cerrado antes queda con `resolucion` nula.
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_tipo_valido";--> statement-breakpoint
ALTER TABLE "erp"."correo" DROP CONSTRAINT "correo_entidad_valida";--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" DROP CONSTRAINT "pago_pasarela_estado_segun_tipo";--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD COLUMN "resolucion" text;--> statement-breakpoint
CREATE UNIQUE INDEX "correo_uno_por_tipo_y_cobro" ON "erp"."correo" USING btree ("tipo","entidad_id") WHERE "erp"."correo"."entidad" = 'pago_pasarela';--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_pago_pasarela" CHECK (("erp"."correo"."entidad" = 'pago_pasarela')
        = ("erp"."correo"."tipo" IN ('pago_en_revision', 'pago_resuelto')));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_tipo_valido" CHECK (tipo IN ('pedido_confirmado', 'comprobante', 'pedido_despachado', 'listo_para_recoger', 'recordatorio_recojo', 'pedido_cancelado', 'alerta_tienda', 'codigo_verificacion', 'codigo_puntos', 'terminos_puntos', 'aviso_vencimiento_puntos', 'pago_en_revision', 'pago_resuelto'));--> statement-breakpoint
ALTER TABLE "erp"."correo" ADD CONSTRAINT "correo_entidad_valida" CHECK (entidad IN ('pedido_web', 'alerta', 'cliente_codigo_web', 'puntos_canje', 'puntos_cuenta', 'pago_pasarela'));--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_resolucion_valida" CHECK ("erp"."pago_pasarela"."resolucion" IS NULL OR resolucion IN ('devuelto', 'atendido'));--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_resolucion_cobro" CHECK (CASE "erp"."pago_pasarela"."tipo"
        WHEN 'cobro' THEN ("erp"."pago_pasarela"."resolucion" IS NULL OR "erp"."pago_pasarela"."resuelto_por" IS NOT NULL)
          AND (coalesce("erp"."pago_pasarela"."resolucion", '') = 'devuelto') = ("erp"."pago_pasarela"."operacion_devolucion" IS NOT NULL)
          AND ("erp"."pago_pasarela"."operacion_devolucion" IS NULL
            OR (btrim(coalesce(operacion_devolucion, '')) <> '' AND char_length("erp"."pago_pasarela"."operacion_devolucion") <= 60))
        ELSE "erp"."pago_pasarela"."resolucion" IS NULL
      END);--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_estado_segun_tipo" CHECK (CASE "erp"."pago_pasarela"."tipo"
        WHEN 'cobro' THEN "erp"."pago_pasarela"."estado" IN ('aprobado', 'rechazado')
          AND "erp"."pago_pasarela"."devolucion_id" IS NULL
          AND ("erp"."pago_pasarela"."resuelto_por" IS NULL OR "erp"."pago_pasarela"."resultado" = 'a_revisar')
        ELSE "erp"."pago_pasarela"."estado" IN ('pendiente', 'enviada', 'fallida', 'hecha_a_mano')
          AND "erp"."pago_pasarela"."resultado" IS NULL AND "erp"."pago_pasarela"."motivo_resolucion" IS NULL
      END);
--> statement-breakpoint
-- La aplicación anota cómo terminó el cobro (la 0040 dejó UPDATE por columna).
GRANT UPDATE ("resolucion") ON "erp"."pago_pasarela" TO aspire_app;
--> statement-breakpoint
-- Lo que la tienda necesita saber de los cobros de UN pedido (POST /pago y GET /v1/pedidos/{id}).
-- Corre con los permisos de su dueño (aspire_migrator) y el search_path fijo, como las de la 0041.
-- Sin monto, motivo, transacción, tarjeta ni devoluciones; la prioridad la decide @aspire/core.
CREATE FUNCTION "erp"."pedido_web_pago"(p_numero text)
RETURNS TABLE (estado text, resultado text, resolucion text, resuelto_en timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.estado, c.resultado, c.resolucion, c.resuelto_en
  FROM "erp"."pago_pasarela" c
  JOIN "erp"."pedido_web" p ON p.id = c.pedido_web_id
  WHERE p.numero = p_numero AND c.tipo = 'cobro'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."pedido_web_pago"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."pedido_web_pago"(text) TO aspire_api;

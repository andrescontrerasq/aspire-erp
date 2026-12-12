-- Migración 0041 (docs/modulos/pago-web.md, sección 11, 2026-12-12: «Andrés aprueba la 0041 con los
-- tres ajustes»):
-- 1. Lectura estrecha del pedido para la API: dos funciones SECURITY DEFINER en vez de abrirle
--    columnas de `pedido_web` (el correo sigue sin leerse por columna).
-- 2. Varias devoluciones parciales por la pasarela de un mismo cobro, con tope en lo cobrado.
-- 3. Cerrar un cobro «a revisar» sin devolver (quién, cuándo y por qué).
ALTER TABLE "erp"."pago_pasarela" DROP CONSTRAINT "pago_pasarela_transaccion_unica";--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" DROP CONSTRAINT "pago_pasarela_estado_segun_tipo";--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" DROP CONSTRAINT "pago_pasarela_hecha_a_mano";--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD COLUMN "resuelto_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD COLUMN "motivo_resolucion" text;--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD COLUMN "devolucion_id" uuid;--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_devolucion_id_devolucion_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "erp"."devolucion"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Las devoluciones hechas a mano antes de la 0041 no guardaban cuándo: se toma el procesamiento.
UPDATE "erp"."pago_pasarela" SET "resuelto_en" = coalesce("procesado_en", "updated_at")
  WHERE "resuelto_por" IS NOT NULL;--> statement-breakpoint
-- Con la 0040 hubo a lo más una devolución por la pasarela por cobro: se enlaza con la devolución
-- (nota de crédito) que la originó, que guarda la transacción del cobro y el mismo monto. La de un
-- pago doble o tardío (sin venta) queda sin devolución de origen.
UPDATE "erp"."pago_pasarela" pp SET "devolucion_id" = d."id"
  FROM "erp"."devolucion" d
  WHERE pp."tipo" = 'devolucion' AND d."reembolso_medio_pago" = 'pasarela'
    AND d."reembolso_numero_operacion" = pp."transaccion_id" AND d."reembolso_monto" = pp."monto";--> statement-breakpoint
CREATE UNIQUE INDEX "pago_pasarela_cobro_unico" ON "erp"."pago_pasarela" USING btree ("proveedor","transaccion_id") WHERE "erp"."pago_pasarela"."tipo" = 'cobro';--> statement-breakpoint
CREATE UNIQUE INDEX "pago_pasarela_devolucion_unica" ON "erp"."pago_pasarela" USING btree ("devolucion_id") WHERE "erp"."pago_pasarela"."devolucion_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pago_pasarela_devolucion_completa_unica" ON "erp"."pago_pasarela" USING btree ("proveedor","transaccion_id") WHERE "erp"."pago_pasarela"."tipo" = 'devolucion' AND "erp"."pago_pasarela"."devolucion_id" IS NULL;--> statement-breakpoint
CREATE INDEX "pago_pasarela_devoluciones_de_cobro" ON "erp"."pago_pasarela" USING btree ("proveedor","transaccion_id") WHERE "erp"."pago_pasarela"."tipo" = 'devolucion';--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_resolucion_completa" CHECK (("erp"."pago_pasarela"."resuelto_por" IS NULL) = ("erp"."pago_pasarela"."resuelto_en" IS NULL)
        AND ("erp"."pago_pasarela"."tipo" = 'devolucion' OR ("erp"."pago_pasarela"."resuelto_por" IS NULL) = ("erp"."pago_pasarela"."motivo_resolucion" IS NULL))
        AND ("erp"."pago_pasarela"."motivo_resolucion" IS NULL
          OR (btrim(coalesce(motivo_resolucion, '')) <> '' AND char_length("erp"."pago_pasarela"."motivo_resolucion") <= 300)));--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_estado_segun_tipo" CHECK (CASE "erp"."pago_pasarela"."tipo"
        WHEN 'cobro' THEN "erp"."pago_pasarela"."estado" IN ('aprobado', 'rechazado')
          AND "erp"."pago_pasarela"."operacion_devolucion" IS NULL AND "erp"."pago_pasarela"."devolucion_id" IS NULL
          AND ("erp"."pago_pasarela"."resuelto_por" IS NULL OR "erp"."pago_pasarela"."resultado" = 'a_revisar')
        ELSE "erp"."pago_pasarela"."estado" IN ('pendiente', 'enviada', 'fallida', 'hecha_a_mano')
          AND "erp"."pago_pasarela"."resultado" IS NULL AND "erp"."pago_pasarela"."motivo_resolucion" IS NULL
      END);--> statement-breakpoint
ALTER TABLE "erp"."pago_pasarela" ADD CONSTRAINT "pago_pasarela_hecha_a_mano" CHECK ("erp"."pago_pasarela"."tipo" = 'cobro' OR (("erp"."pago_pasarela"."estado" = 'hecha_a_mano') = ("erp"."pago_pasarela"."resuelto_por" IS NOT NULL)
        AND ("erp"."pago_pasarela"."estado" <> 'hecha_a_mano' OR btrim(coalesce(operacion_devolucion, '')) <> '')));--> statement-breakpoint
-- 2. Tope de las devoluciones por la pasarela de un cobro. Bloquea el cobro (FOR UPDATE): dos
-- devoluciones simultáneas del mismo cobro se esperan y la segunda ve la primera, así la suma de lo
-- devuelto nunca pasa lo cobrado. La devolución con devolución de origen debe coincidir con ella
-- (reembolso por la pasarela, mismo monto y la transacción del cobro). Una fila repetida (la misma
-- devolución de origen, o una segunda devolución completa) la responde el índice único, así el
-- `ON CONFLICT DO NOTHING` del worker sigue igual.
CREATE FUNCTION "erp"."pago_pasarela_devolucion_tope"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cobrado numeric(14, 2);
  moneda_cobro char(3);
  devuelto numeric(14, 2);
  medio_origen text;
  monto_origen numeric(14, 2);
  operacion_origen text;
BEGIN
  SELECT monto, moneda INTO cobrado, moneda_cobro
    FROM "erp"."pago_pasarela"
    WHERE tipo = 'cobro' AND estado = 'aprobado'
      AND proveedor = NEW.proveedor AND transaccion_id = NEW.transaccion_id
    FOR UPDATE;
  IF NOT FOUND OR NEW.moneda IS DISTINCT FROM moneda_cobro THEN
    RAISE EXCEPTION 'La devolución por la pasarela no corresponde a un cobro aprobado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pago_pasarela_devolucion_de_cobro';
  END IF;

  IF NEW.devolucion_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM "erp"."pago_pasarela"
        WHERE tipo = 'devolucion' AND devolucion_id IS NULL
          AND proveedor = NEW.proveedor AND transaccion_id = NEW.transaccion_id) THEN
      RETURN NEW;
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM "erp"."pago_pasarela" WHERE devolucion_id = NEW.devolucion_id) THEN
      RETURN NEW;
    END IF;
    SELECT reembolso_medio_pago, reembolso_monto, reembolso_numero_operacion
      INTO medio_origen, monto_origen, operacion_origen
      FROM "erp"."devolucion" WHERE id = NEW.devolucion_id;
    IF medio_origen IS DISTINCT FROM 'pasarela' OR monto_origen IS DISTINCT FROM NEW.monto
        OR operacion_origen IS DISTINCT FROM NEW.transaccion_id THEN
      RAISE EXCEPTION 'La devolución por la pasarela no coincide con su devolución de origen'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'pago_pasarela_devolucion_origen';
    END IF;
  END IF;

  SELECT coalesce(sum(monto), 0) INTO devuelto
    FROM "erp"."pago_pasarela"
    WHERE tipo = 'devolucion' AND proveedor = NEW.proveedor AND transaccion_id = NEW.transaccion_id;
  IF devuelto + NEW.monto > cobrado THEN
    RAISE EXCEPTION 'Lo devuelto por la pasarela (% + %) pasaría lo cobrado (%)',
        devuelto, NEW.monto, cobrado
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pago_pasarela_devolucion_tope';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pago_pasarela_devolucion_tope"
  BEFORE INSERT ON "erp"."pago_pasarela"
  FOR EACH ROW WHEN (NEW.tipo = 'devolucion')
  EXECUTE FUNCTION "erp"."pago_pasarela_devolucion_tope"();
--> statement-breakpoint
-- 3. El admin cierra un cobro «a revisar» sin devolver: quién, cuándo y por qué. El monto, la
-- transacción y el resultado no cambian.
GRANT UPDATE ("resuelto_en", "motivo_resolucion") ON "erp"."pago_pasarela" TO aspire_app;
--> statement-breakpoint
-- 1. Lectura estrecha para aspire_api (pago-web.md P17 y sección 8). Corren con los permisos de su
-- dueño (aspire_migrator) y el search_path fijo; solo aspire_api las ejecuta. No abren la tabla:
-- la API sigue sin leer `pedido_web.correo` ni `total` por columna (rol-api.integracion.test.ts).
--
-- Lo necesario para pedir el formulario de pago de UN pedido: el estado y el vencimiento siempre;
-- el total y el correo solo si el pedido espera el pago con la reserva vigente.
CREATE FUNCTION "erp"."pedido_web_para_pago"(p_numero text)
RETURNS TABLE (estado text, vence_en timestamp with time zone, total numeric, correo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT p.estado, p.vence_en,
    CASE WHEN p.estado = 'esperando_pago' AND p.vence_en > now() THEN p.total END,
    CASE WHEN p.estado = 'esperando_pago' AND p.vence_en > now() THEN p.correo END
  FROM "erp"."pedido_web" p
  WHERE p.numero = p_numero
$$;
--> statement-breakpoint
-- El courier y la guía de un pedido despachado a domicilio (GET /v1/pedidos/{id}); nada más.
CREATE FUNCTION "erp"."pedido_web_despacho"(p_numero text)
RETURNS TABLE (courier text, guia text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT p.courier, p.guia_courier
  FROM "erp"."pedido_web" p
  WHERE p.numero = p_numero AND p.estado = 'despachado' AND p.entrega = 'despacho'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."pedido_web_para_pago"(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "erp"."pedido_web_despacho"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."pedido_web_para_pago"(text) TO aspire_api;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "erp"."pedido_web_despacho"(text) TO aspire_api;

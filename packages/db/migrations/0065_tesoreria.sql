-- Migración 0065 (docs/modulos/contabilidad.md §12.6, aprobada por Andrés el 2026-12-30): cuadro
-- de movimientos de banco y efectivo. Cuentas de dinero, a qué cuenta va cada medio, movimientos
-- anotados a mano, el comprobante que se le pone después a un movimiento del ERP y la casilla
-- «retiro a bóveda» del egreso de caja. No borra columnas; crea la cuenta de cada caja y la
-- bóveda de cada tienda que ya existen (CB-P2).
CREATE TABLE "erp"."cuenta_dinero" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tipo" text NOT NULL,
	"nombre" text NOT NULL,
	"caja_id" uuid,
	"local_id" uuid,
	"saldo_inicial" numeric(14, 2),
	"saldo_inicial_fecha" date,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "cuenta_dinero_nombre_unico" UNIQUE("nombre"),
	CONSTRAINT "cuenta_dinero_tipo_valido" CHECK (tipo IN ('banco', 'billetera', 'caja', 'boveda', 'por_liquidar')),
	CONSTRAINT "cuenta_dinero_nombre_no_vacio" CHECK (btrim("erp"."cuenta_dinero"."nombre") <> ''),
	CONSTRAINT "cuenta_dinero_caja" CHECK (("erp"."cuenta_dinero"."tipo" = 'caja') = ("erp"."cuenta_dinero"."caja_id" IS NOT NULL)),
	CONSTRAINT "cuenta_dinero_boveda" CHECK (("erp"."cuenta_dinero"."tipo" = 'boveda') = ("erp"."cuenta_dinero"."local_id" IS NOT NULL)),
	CONSTRAINT "cuenta_dinero_saldo_inicial" CHECK (("erp"."cuenta_dinero"."saldo_inicial" IS NULL) = ("erp"."cuenta_dinero"."saldo_inicial_fecha" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."medio_cuenta_dinero" (
	"medio" text PRIMARY KEY NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "medio_cuenta_dinero_medio_valido" CHECK (medio IN ('yape', 'plin', 'tarjeta', 'transferencia', 'pasarela'))
);
--> statement-breakpoint
CREATE TABLE "erp"."movimiento_dinero" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"fecha" timestamp with time zone NOT NULL,
	"sentido" text NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"numero_operacion" text,
	"descripcion" text NOT NULL,
	"comprobante" text,
	"nota" text,
	"traslado_id" uuid,
	"sustentado_en" timestamp with time zone,
	"sustentado_por" uuid,
	"anulado_en" timestamp with time zone,
	"anulado_por" uuid,
	"motivo_anulacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "movimiento_dinero_sentido_valido" CHECK (sentido IN ('ingreso', 'salida')),
	CONSTRAINT "movimiento_dinero_monto_positivo" CHECK ("erp"."movimiento_dinero"."monto" > 0),
	CONSTRAINT "movimiento_dinero_descripcion" CHECK (btrim("erp"."movimiento_dinero"."descripcion") <> ''),
	CONSTRAINT "movimiento_dinero_comprobante" CHECK ("erp"."movimiento_dinero"."comprobante" IS NULL OR btrim("erp"."movimiento_dinero"."comprobante") <> ''),
	CONSTRAINT "movimiento_dinero_sustentado" CHECK (("erp"."movimiento_dinero"."sustentado_en" IS NULL) = ("erp"."movimiento_dinero"."sustentado_por" IS NULL)
        AND ("erp"."movimiento_dinero"."sustentado_en" IS NULL OR "erp"."movimiento_dinero"."comprobante" IS NOT NULL)),
	CONSTRAINT "movimiento_dinero_anulado" CHECK (("erp"."movimiento_dinero"."anulado_en" IS NULL) = ("erp"."movimiento_dinero"."anulado_por" IS NULL)
        AND ("erp"."movimiento_dinero"."anulado_en" IS NULL) = ("erp"."movimiento_dinero"."motivo_anulacion" IS NULL)
        AND ("erp"."movimiento_dinero"."motivo_anulacion" IS NULL OR btrim("erp"."movimiento_dinero"."motivo_anulacion") <> ''))
);
--> statement-breakpoint
CREATE TABLE "erp"."sustento_movimiento_erp" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"origen" text NOT NULL,
	"origen_id" uuid NOT NULL,
	"comprobante" text NOT NULL,
	"nota" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "sustento_movimiento_erp_unico" UNIQUE("origen","origen_id"),
	CONSTRAINT "sustento_movimiento_erp_origen_valido" CHECK (origen IN ('venta', 'devolucion', 'caja', 'arqueo', 'apertura')),
	CONSTRAINT "sustento_movimiento_erp_comprobante" CHECK (btrim("erp"."sustento_movimiento_erp"."comprobante") <> '')
);
--> statement-breakpoint
ALTER TABLE "erp"."movimiento_caja" ADD COLUMN "a_boveda" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."cuenta_dinero" ADD CONSTRAINT "cuenta_dinero_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cuenta_dinero" ADD CONSTRAINT "cuenta_dinero_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cuenta_dinero" ADD CONSTRAINT "cuenta_dinero_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cuenta_dinero" ADD CONSTRAINT "cuenta_dinero_updated_by_usuario_id_fk" FOREIGN KEY ("updated_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."medio_cuenta_dinero" ADD CONSTRAINT "medio_cuenta_dinero_cuenta_id_cuenta_dinero_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "erp"."cuenta_dinero"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."medio_cuenta_dinero" ADD CONSTRAINT "medio_cuenta_dinero_updated_by_usuario_id_fk" FOREIGN KEY ("updated_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_dinero" ADD CONSTRAINT "movimiento_dinero_cuenta_id_cuenta_dinero_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "erp"."cuenta_dinero"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_dinero" ADD CONSTRAINT "movimiento_dinero_sustentado_por_usuario_id_fk" FOREIGN KEY ("sustentado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_dinero" ADD CONSTRAINT "movimiento_dinero_anulado_por_usuario_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."movimiento_dinero" ADD CONSTRAINT "movimiento_dinero_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sustento_movimiento_erp" ADD CONSTRAINT "sustento_movimiento_erp_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cuenta_dinero_caja_unica" ON "erp"."cuenta_dinero" USING btree ("caja_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cuenta_dinero_boveda_unica" ON "erp"."cuenta_dinero" USING btree ("local_id");--> statement-breakpoint
CREATE INDEX "medio_cuenta_dinero_cuenta_idx" ON "erp"."medio_cuenta_dinero" USING btree ("cuenta_id");--> statement-breakpoint
CREATE INDEX "movimiento_dinero_cuenta_fecha" ON "erp"."movimiento_dinero" USING btree ("cuenta_id","fecha");--> statement-breakpoint
CREATE INDEX "movimiento_dinero_traslado_idx" ON "erp"."movimiento_dinero" USING btree ("traslado_id");--> statement-breakpoint
CREATE INDEX "movimiento_dinero_created_by_idx" ON "erp"."movimiento_dinero" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sustento_movimiento_erp_created_by_idx" ON "erp"."sustento_movimiento_erp" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "erp"."movimiento_caja" ADD CONSTRAINT "movimiento_caja_boveda_es_egreso" CHECK (NOT "erp"."movimiento_caja"."a_boveda" OR "erp"."movimiento_caja"."tipo" = 'egreso');
--> statement-breakpoint
-- ── Cuentas de efectivo y bóveda: se crean solas (CB-P2), para lo que ya existe y lo nuevo. ──
INSERT INTO "erp"."cuenta_dinero" ("tipo", "nombre", "caja_id")
SELECT 'caja', 'Caja ' || l."codigo" || ' · ' || c."nombre", c."id"
FROM "erp"."caja" c JOIN "erp"."local" l ON l."id" = c."local_id";
--> statement-breakpoint
INSERT INTO "erp"."cuenta_dinero" ("tipo", "nombre", "local_id")
SELECT 'boveda', 'Bóveda ' || l."codigo", l."id" FROM "erp"."local" l WHERE l."tipo" = 'tienda';
--> statement-breakpoint
CREATE FUNCTION "erp"."caja_crear_cuenta_dinero"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO "erp"."cuenta_dinero" ("tipo", "nombre", "caja_id", "created_by")
  SELECT 'caja', 'Caja ' || l."codigo" || ' · ' || NEW."nombre", NEW."id", NEW."created_by"
  FROM "erp"."local" l WHERE l."id" = NEW."local_id";
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "caja_crear_cuenta_dinero" AFTER INSERT ON "erp"."caja"
  FOR EACH ROW EXECUTE FUNCTION "erp"."caja_crear_cuenta_dinero"();
--> statement-breakpoint
CREATE FUNCTION "erp"."local_crear_boveda"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."tipo" = 'tienda' THEN
    INSERT INTO "erp"."cuenta_dinero" ("tipo", "nombre", "local_id", "created_by")
    VALUES ('boveda', 'Bóveda ' || NEW."codigo", NEW."id", NEW."created_by");
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "local_crear_boveda" AFTER INSERT ON "erp"."local"
  FOR EACH ROW EXECUTE FUNCTION "erp"."local_crear_boveda"();
--> statement-breakpoint
-- ── Movimiento manual (regla 5): no se edita ni se borra. Solo se anula una vez, o se le pone el
-- comprobante una vez si estaba por sustentar (regla 4). ─────────────────────────────────────
CREATE FUNCTION "erp"."movimiento_dinero_validar_cambio"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  de_anular text[] := ARRAY['anulado_en', 'anulado_por', 'motivo_anulacion'];
  de_sustentar text[] := ARRAY['comprobante', 'nota', 'sustentado_en', 'sustentado_por'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.movimiento_dinero no se borra: se anula'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."anulado_en" IS NULL AND NEW."anulado_en" IS NOT NULL
     AND (to_jsonb(NEW) - de_anular) = (to_jsonb(OLD) - de_anular) THEN
    RETURN NEW;
  END IF;
  IF OLD."anulado_en" IS NULL AND OLD."comprobante" IS NULL AND NEW."sustentado_en" IS NOT NULL
     AND (to_jsonb(NEW) - de_sustentar) = (to_jsonb(OLD) - de_sustentar) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'erp.movimiento_dinero solo se anula o se sustenta una vez'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "movimiento_dinero_validar_cambio" BEFORE UPDATE OR DELETE ON "erp"."movimiento_dinero"
  FOR EACH ROW EXECUTE FUNCTION "erp"."movimiento_dinero_validar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "sustento_movimiento_erp_solo_insertar" BEFORE UPDATE OR DELETE ON "erp"."sustento_movimiento_erp"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "cuenta_dinero_sin_truncate" BEFORE TRUNCATE ON "erp"."cuenta_dinero"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "movimiento_dinero_sin_truncate" BEFORE TRUNCATE ON "erp"."movimiento_dinero"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "sustento_movimiento_erp_sin_truncate" BEFORE TRUNCATE ON "erp"."sustento_movimiento_erp"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- La cuenta se desactiva, no se borra; el tipo y a qué caja o tienda pertenece no cambian.
REVOKE UPDATE, DELETE ON "erp"."cuenta_dinero", "erp"."movimiento_dinero",
  "erp"."sustento_movimiento_erp" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("nombre", "saldo_inicial", "saldo_inicial_fecha", "activa", "updated_at", "updated_by")
  ON "erp"."cuenta_dinero" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("anulado_en", "anulado_por", "motivo_anulacion", "comprobante", "nota",
  "sustentado_en", "sustentado_por") ON "erp"."movimiento_dinero" TO aspire_app;
--> statement-breakpoint
REVOKE DELETE ON "erp"."medio_cuenta_dinero" FROM aspire_app;
--> statement-breakpoint
-- El dinero de la empresa no lo leen la API de la tienda ni analytics.
REVOKE ALL ON "erp"."cuenta_dinero", "erp"."medio_cuenta_dinero", "erp"."movimiento_dinero",
  "erp"."sustento_movimiento_erp" FROM aspire_api, aspire_analytics;

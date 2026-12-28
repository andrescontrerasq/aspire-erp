-- Bolsas plásticas e ICBPER (docs/modulos/bolsas.md, entrega B2). Columnas nuevas con S/ 0.00 por
-- defecto: los documentos ya emitidos no cambian y siguen cuadrando (total = base + IGV + 0).
CREATE TABLE "erp"."icbper_tarifa" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"vigente_desde" date NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icbper_tarifa_vigente_desde_unique" UNIQUE("vigente_desde"),
	CONSTRAINT "icbper_tarifa_monto_positivo" CHECK ("erp"."icbper_tarifa"."monto" > 0)
);
--> statement-breakpoint
ALTER TABLE "erp"."comprobante" DROP CONSTRAINT "comprobante_montos_cuadran";--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" DROP CONSTRAINT "comprobante_linea_montos_cuadran";--> statement-breakpoint
ALTER TABLE "erp"."venta" DROP CONSTRAINT "venta_montos_cuadran";--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" DROP CONSTRAINT "venta_linea_montos_cuadran";--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD COLUMN "paga_icbper" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD COLUMN "impuesto_bolsas" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD COLUMN "impuesto_bolsas" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD COLUMN "impuesto_bolsas" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD COLUMN "impuesto_bolsas" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_icbper_valido" CHECK (NOT "erp"."producto"."paga_icbper" OR ("erp"."producto"."afectacion_igv" = '10' AND "erp"."producto"."unidad_medida" = 'NIU'
        AND NOT "erp"."producto"."publicado_web" AND NOT "erp"."producto"."controla_serie"));--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_impuesto_bolsas_valido" CHECK ("erp"."comprobante"."impuesto_bolsas" = 0 OR ("erp"."comprobante"."impuesto_bolsas" > 0 AND "erp"."comprobante"."tipo_documento" <> '07'));--> statement-breakpoint
ALTER TABLE "erp"."comprobante" ADD CONSTRAINT "comprobante_montos_cuadran" CHECK ("erp"."comprobante"."total" = "erp"."comprobante"."base_imponible" + "erp"."comprobante"."igv" + "erp"."comprobante"."impuesto_bolsas");--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD CONSTRAINT "comprobante_linea_impuesto_bolsas_no_negativo" CHECK ("erp"."comprobante_linea"."impuesto_bolsas" >= 0);--> statement-breakpoint
ALTER TABLE "erp"."comprobante_linea" ADD CONSTRAINT "comprobante_linea_montos_cuadran" CHECK ("erp"."comprobante_linea"."total" = "erp"."comprobante_linea"."base_imponible" + "erp"."comprobante_linea"."igv" + "erp"."comprobante_linea"."impuesto_bolsas");--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_impuesto_bolsas_no_negativo" CHECK ("erp"."venta"."impuesto_bolsas" >= 0);--> statement-breakpoint
ALTER TABLE "erp"."venta" ADD CONSTRAINT "venta_montos_cuadran" CHECK ("erp"."venta"."total" = "erp"."venta"."base_imponible" + "erp"."venta"."igv" + "erp"."venta"."impuesto_bolsas");--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_bolsa_sin_descuento" CHECK ("erp"."venta_linea"."impuesto_bolsas" = 0 OR ("erp"."venta_linea"."impuesto_bolsas" > 0 AND "erp"."venta_linea"."tipo" = 'producto'
        AND "erp"."venta_linea"."afectacion_igv" = '10' AND "erp"."venta_linea"."descuento" = 0 AND "erp"."venta_linea"."descuento_puntos" = 0));--> statement-breakpoint
ALTER TABLE "erp"."venta_linea" ADD CONSTRAINT "venta_linea_montos_cuadran" CHECK ("erp"."venta_linea"."total" = "erp"."venta_linea"."base_imponible" + "erp"."venta_linea"."igv" + "erp"."venta_linea"."impuesto_bolsas");
--> statement-breakpoint
-- S/ 0.50 por bolsa desde el 2023 (Ley 30884, art. 12). Una tarifa nueva se agrega con otra migración.
INSERT INTO "erp"."icbper_tarifa" ("vigente_desde", "monto") VALUES ('2023-01-01', 0.50);
--> statement-breakpoint
CREATE TRIGGER "icbper_tarifa_inmutable" BEFORE UPDATE OR DELETE ON "erp"."icbper_tarifa"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "icbper_tarifa_sin_truncate" BEFORE TRUNCATE ON "erp"."icbper_tarifa"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- La aplicación solo la lee (los privilegios por defecto de la 0015 dan INSERT y UPDATE).
REVOKE INSERT, UPDATE, DELETE ON "erp"."icbper_tarifa" FROM aspire_app;
--> statement-breakpoint
-- La API de la tienda lee la marca al calcular un cupón (una bolsa nunca participa).
GRANT SELECT ("paga_icbper") ON "erp"."producto" TO aspire_api;

-- Paso 8, entrega E2b (docs/modulos/facturacion.md, sección 8, punto 5): la pausa de la cola de
-- envío a SUNAT se guarda en la base (antes solo en memoria del worker) para que sobreviva a un
-- reinicio y el admin la vea y la reanude desde el ERP. Una sola fila; no se borra.
CREATE TABLE "erp"."cola_facturacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"unica" boolean DEFAULT true NOT NULL,
	"pausada" boolean NOT NULL,
	"motivo" text,
	"comprobante_id" uuid,
	"pausada_en" timestamp with time zone,
	"reanudada_en" timestamp with time zone,
	"reanudada_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cola_facturacion_unica_unique" UNIQUE("unica"),
	CONSTRAINT "cola_facturacion_una_fila" CHECK ("erp"."cola_facturacion"."unica"),
	CONSTRAINT "cola_facturacion_motivo_valido" CHECK ("erp"."cola_facturacion"."motivo" IS NULL OR motivo IN ('corregir', 'fuera_de_plazo', 'pausar_cola', 'intentos_agotados', 'correlativo_usado', 'baja_rechazada')),
	CONSTRAINT "cola_facturacion_pausa_completa" CHECK (NOT "erp"."cola_facturacion"."pausada" OR ("erp"."cola_facturacion"."motivo" IS NOT NULL AND "erp"."cola_facturacion"."pausada_en" IS NOT NULL)),
	CONSTRAINT "cola_facturacion_reanudada_con_usuario" CHECK (("erp"."cola_facturacion"."reanudada_en" IS NULL) = ("erp"."cola_facturacion"."reanudada_por" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."cola_facturacion" ADD CONSTRAINT "cola_facturacion_comprobante_id_comprobante_id_fk" FOREIGN KEY ("comprobante_id") REFERENCES "erp"."comprobante"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cola_facturacion" ADD CONSTRAINT "cola_facturacion_reanudada_por_usuario_id_fk" FOREIGN KEY ("reanudada_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cola_facturacion_comprobante" ON "erp"."cola_facturacion" USING btree ("comprobante_id");--> statement-breakpoint
CREATE INDEX "cola_facturacion_reanudada_por" ON "erp"."cola_facturacion" USING btree ("reanudada_por");
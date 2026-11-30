ALTER TABLE "erp"."empresa" ADD COLUMN "yape_numero" text;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "plin_numero" text;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD CONSTRAINT "empresa_cuentas_pago_formato" CHECK (("erp"."empresa"."yape_numero" IS NULL OR "erp"."empresa"."yape_numero" ~ '^9[0-9]{8}$')
        AND ("erp"."empresa"."plin_numero" IS NULL OR "erp"."empresa"."plin_numero" ~ '^9[0-9]{8}$'));
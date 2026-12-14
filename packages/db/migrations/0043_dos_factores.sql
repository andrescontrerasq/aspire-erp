CREATE TABLE "erp"."two_factor" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" uuid NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "erp"."usuario" ADD COLUMN "two_factor_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."two_factor" ADD CONSTRAINT "two_factor_user_id_usuario_id_fk" FOREIGN KEY ("user_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "two_factor_user_id_idx" ON "erp"."two_factor" USING btree ("user_id");--> statement-breakpoint
-- Doble factor (acceso.md, sección 13.3). aspire_app recibe SELECT, INSERT y UPDATE por los
-- privilegios por defecto (0015) y además DELETE: quitar el 2FA de alguien (celular perdido,
-- regla 13.2.7) borra su fila con el secreto cifrado, para que no quede uno viejo guardado; la
-- baja queda en la auditoría (la escribe core). aspire_api y aspire_analytics no leen nada de
-- esta tabla ni la columna nueva de `usuario` (no heredan los privilegios por defecto; ADR 0017):
-- el REVOKE lo deja escrito.
GRANT DELETE ON "erp"."two_factor" TO aspire_app;--> statement-breakpoint
REVOKE ALL ON "erp"."two_factor" FROM aspire_api, aspire_analytics;

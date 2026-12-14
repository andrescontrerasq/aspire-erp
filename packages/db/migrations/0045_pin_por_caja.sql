CREATE TABLE "erp"."pin_intento" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"aprobador_id" uuid NOT NULL,
	"caja_id" uuid,
	"intentos_fallidos" integer DEFAULT 0 NOT NULL,
	"bloqueado_hasta" timestamp with time zone,
	"bloqueado_en" timestamp with time zone,
	"bloqueo_solicitado_por" uuid,
	"local_id" uuid,
	"aviso_visto_en" timestamp with time zone,
	"aviso_visto_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pin_intento_aprobador_caja" UNIQUE NULLS NOT DISTINCT("aprobador_id","caja_id"),
	CONSTRAINT "pin_intento_intentos_no_negativos" CHECK ("erp"."pin_intento"."intentos_fallidos" >= 0),
	CONSTRAINT "pin_intento_bloqueo_completo" CHECK (("erp"."pin_intento"."bloqueado_en" IS NULL) = ("erp"."pin_intento"."bloqueo_solicitado_por" IS NULL)),
	CONSTRAINT "pin_intento_aviso_visto_completo" CHECK (("erp"."pin_intento"."aviso_visto_en" IS NULL) = ("erp"."pin_intento"."aviso_visto_por" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "erp"."pin_intento" ADD CONSTRAINT "pin_intento_aprobador_id_usuario_id_fk" FOREIGN KEY ("aprobador_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pin_intento" ADD CONSTRAINT "pin_intento_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pin_intento" ADD CONSTRAINT "pin_intento_bloqueo_solicitado_por_usuario_id_fk" FOREIGN KEY ("bloqueo_solicitado_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pin_intento" ADD CONSTRAINT "pin_intento_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."pin_intento" ADD CONSTRAINT "pin_intento_aviso_visto_por_usuario_id_fk" FOREIGN KEY ("aviso_visto_por") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pin_intento_caja" ON "erp"."pin_intento" USING btree ("caja_id");--> statement-breakpoint
CREATE INDEX "pin_intento_aviso_sin_ver" ON "erp"."pin_intento" USING btree ("bloqueado_en") WHERE "erp"."pin_intento"."bloqueado_en" IS NOT NULL AND "erp"."pin_intento"."aviso_visto_en" IS NULL;--> statement-breakpoint
-- Bloqueo del PIN por caja (pos.md, sección 7; ADR 0003; aprobado por Andrés el 2026-12-13).
-- aspire_app recibe SELECT, INSERT y UPDATE por los privilegios por defecto (0015); no borra filas
-- (definir o borrar el PIN reinicia los contadores con UPDATE). aspire_api y aspire_analytics no la
-- leen (no heredan los privilegios por defecto; ADR 0017): el REVOKE lo deja escrito.
-- Los contadores de `usuario` (pin_intentos_fallidos, pin_bloqueado_hasta) quedan sin uso y no se
-- copian: un bloqueo en curso al desplegar se pierde (dura 15 minutos como máximo). Se borran en
-- una migración aparte (destructiva; roadmap-maestro.md, fila de migraciones).
REVOKE ALL ON "erp"."pin_intento" FROM aspire_api, aspire_analytics;

-- Recojo en tienda para la web (docs/modulos/recojo-tienda.md, 2.5). Columna nueva y opcional: no
-- cambia datos existentes. `aspire_api` pasa a leer lo que publica `GET /v1/locales`.
ALTER TABLE "erp"."local" ADD COLUMN "horario_atencion" text;--> statement-breakpoint
ALTER TABLE "erp"."local" ADD CONSTRAINT "local_horario_solo_tienda" CHECK ("erp"."local"."horario_atencion" IS NULL
        OR ("erp"."local"."tipo" = 'tienda' AND length("erp"."local"."horario_atencion") BETWEEN 1 AND 200));
--> statement-breakpoint
GRANT SELECT ("codigo", "nombre", "direccion", "ubigeo", "activo", "horario_atencion")
  ON "erp"."local" TO aspire_api;

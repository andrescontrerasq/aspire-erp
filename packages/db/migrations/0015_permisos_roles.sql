-- Permisos de la app (ADR 0017). Corre como aspire_migrator, dueño de los esquemas.
-- Los roles, los esquemas pgboss/analytics/ml y la propiedad los deja `pnpm db:roles`.
-- Idempotente: se puede repetir sin efecto.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aspire_app') THEN
    RAISE EXCEPTION 'Falta el rol aspire_app: corre "pnpm db:roles" antes de migrar (ADR 0017).';
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA "erp", "auditoria" FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "erp", "auditoria" TO aspire_app;
--> statement-breakpoint
-- Base: la app lee, inserta y actualiza. Nada de DELETE, TRUNCATE, REFERENCES ni TRIGGER.
REVOKE ALL ON ALL TABLES IN SCHEMA "erp", "auditoria" FROM aspire_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "erp" TO aspire_app;
--> statement-breakpoint
GRANT USAGE ON ALL SEQUENCES IN SCHEMA "erp" TO aspire_app;
--> statement-breakpoint
-- Las tablas nuevas de erp heredan lo mismo; una tabla inmutable nueva hace su REVOKE en su migración.
ALTER DEFAULT PRIVILEGES FOR ROLE aspire_migrator IN SCHEMA "erp"
  GRANT SELECT, INSERT, UPDATE ON TABLES TO aspire_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE aspire_migrator IN SCHEMA "erp"
  GRANT USAGE ON SEQUENCES TO aspire_app;
--> statement-breakpoint
-- La auditoría solo se inserta y se lee.
GRANT SELECT, INSERT ON "auditoria"."registro" TO aspire_app;
--> statement-breakpoint
-- Tablas de solo inserción: sus triggers ya rechazan UPDATE y DELETE; aquí tampoco se otorga.
REVOKE UPDATE ON
  "erp"."movimiento_kardex", "erp"."venta_linea", "erp"."comprobante_linea",
  "erp"."devolucion_linea", "erp"."liberacion_compra", "erp"."toma_lectura"
FROM aspire_app;
--> statement-breakpoint
-- Tablas que cambian solo en columnas concretas (las mismas que permite su trigger).
REVOKE UPDATE ON "erp"."precio", "erp"."venta", "erp"."venta_pago", "erp"."comprobante" FROM aspire_app;
--> statement-breakpoint
GRANT UPDATE ("vigente_hasta") ON "erp"."precio" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado", "anulada_por", "anulada_en", "motivo_anulacion", "updated_at")
  ON "erp"."venta" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("reemplazado_en") ON "erp"."venta_pago" TO aspire_app;
--> statement-breakpoint
GRANT UPDATE ("estado_sunat", "codigo_respuesta", "descripcion_respuesta", "hash", "enlace_xml",
  "enlace_cdr", "enlace_pdf", "por_dar_de_baja", "updated_at")
  ON "erp"."comprobante" TO aspire_app;
--> statement-breakpoint
-- Lo único que se borra de verdad (lo hace core): sesiones y códigos de verificación de Better Auth,
-- asignaciones usuario-local, códigos de barras, líneas de una orden en borrador y la última
-- lectura de una toma de inventario.
GRANT DELETE ON
  "erp"."sesion", "erp"."verificacion", "erp"."usuario_local", "erp"."codigo_barras",
  "erp"."orden_compra_linea", "erp"."toma_lectura"
TO aspire_app;

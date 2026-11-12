-- El kardex nunca se edita ni se borra (docs/modelo-datos.md, sección 7; ADR 0005).
-- Una corrección es siempre un movimiento nuevo con su documento (ajuste, transferencia…).
CREATE TRIGGER "kardex_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."movimiento_kardex"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "kardex_sin_truncate"
  BEFORE TRUNCATE ON "erp"."movimiento_kardex"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Una lectura de una toma no se corrige: se borra la última propia (antes de cerrar la zona)
-- y se vuelve a escanear. Lo controla core; la base rechaza cualquier UPDATE.
CREATE TRIGGER "toma_lectura_sin_editar"
  BEFORE UPDATE ON "erp"."toma_lectura"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();

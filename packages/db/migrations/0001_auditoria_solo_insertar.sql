-- auditoria.registro solo admite INSERT: el registro de cambios no se corrige ni se borra.
-- Además de este trigger, en producción el usuario de la app solo tendrá permiso INSERT/SELECT.
CREATE FUNCTION "auditoria"."rechazar_cambios"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'auditoria.registro es de solo inserción (% rechazado)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "registro_solo_insertar"
  BEFORE UPDATE OR DELETE ON "auditoria"."registro"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "registro_sin_truncate"
  BEFORE TRUNCATE ON "auditoria"."registro"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();

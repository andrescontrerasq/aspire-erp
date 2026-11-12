-- Un precio nunca se edita ni se borra (docs/modulos/catalogo.md, sección 4).
-- Lo único permitido es cerrarlo una vez: vigente_hasta pasa de NULL a una fecha.
CREATE FUNCTION "erp"."precio_solo_cerrar"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.precio no se borra: se cierra con vigente_hasta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.vigente_hasta IS NOT NULL THEN
    RAISE EXCEPTION 'erp.precio ya cerrado: no se modifica'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.vigente_hasta IS NULL
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.lista_precio_id IS DISTINCT FROM OLD.lista_precio_id
     OR NEW.sku_id IS DISTINCT FROM OLD.sku_id
     OR NEW.cantidad_minima IS DISTINCT FROM OLD.cantidad_minima
     OR NEW.precio IS DISTINCT FROM OLD.precio
     OR NEW.vigente_desde IS DISTINCT FROM OLD.vigente_desde
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'erp.precio solo admite cerrarse (vigente_hasta); para cambiarlo se crea uno nuevo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "precio_solo_cerrar"
  BEFORE UPDATE OR DELETE ON "erp"."precio"
  FOR EACH ROW EXECUTE FUNCTION "erp"."precio_solo_cerrar"();
--> statement-breakpoint
CREATE TRIGGER "precio_sin_truncate"
  BEFORE TRUNCATE ON "erp"."precio"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();

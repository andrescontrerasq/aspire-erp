-- Los precios de venta son múltiplos de S/ 0.10 (docs/modulos/catalogo.md, punto 13; pos.md,
-- sección 14). Antes de agregar el CHECK se revisan los precios existentes: si alguno no lo
-- cumple, la migración se detiene con cuántos son, para corregirlos con precios nuevos
-- (un precio no se edita: se cierra y se crea otro).
DO $$
DECLARE
  incumplen integer;
BEGIN
  SELECT count(*) INTO incumplen FROM "erp"."precio" WHERE mod("precio", 0.10) <> 0;
  IF incumplen > 0 THEN
    RAISE EXCEPTION 'Hay % precio(s) que no son múltiplo de S/ 0.10. Ciérralos y créalos de nuevo antes de migrar.', incumplen;
  END IF;
END;
$$;
--> statement-breakpoint
ALTER TABLE "erp"."precio" ADD CONSTRAINT "precio_multiplo_010" CHECK (mod("erp"."precio"."precio", 0.10) = 0);
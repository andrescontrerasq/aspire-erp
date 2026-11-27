CREATE INDEX "kardex_almacen_sku_id" ON "erp"."movimiento_kardex" USING btree ("almacen_id","sku_id","id");--> statement-breakpoint
-- El stock solo cambia por movimientos de kardex (regla de oro 3). `existencia` es un resumen del
-- kardex, pero hasta ahora nada en la base impedía editarla a mano. Al confirmar la transacción, la
-- existencia de cada par almacén–SKU debe ser el saldo del último movimiento (el de mayor id,
-- uuidv7: se inserta con el candado del par tomado, a diferencia de `fecha`).
-- Antes de crear los triggers se comprueba que los datos actuales ya cuadran.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT almacen_id, sku_id FROM "erp"."movimiento_kardex"
      UNION
      SELECT almacen_id, sku_id FROM "erp"."existencia"
    ) p
    LEFT JOIN "erp"."existencia" e ON e.almacen_id = p.almacen_id AND e.sku_id = p.sku_id
    LEFT JOIN LATERAL (
      SELECT k.saldo_cantidad, k.saldo_costo_promedio
      FROM "erp"."movimiento_kardex" k
      WHERE k.almacen_id = p.almacen_id AND k.sku_id = p.sku_id
      ORDER BY k.id DESC LIMIT 1
    ) u ON true
    WHERE e.id IS NULL OR u.saldo_cantidad IS NULL
       OR e.cantidad <> u.saldo_cantidad OR e.costo_promedio <> u.saldo_costo_promedio
  ) THEN
    RAISE EXCEPTION 'Hay existencias que no cuadran con el kardex: corrígelas con un ajuste antes de migrar (ADR 0005)';
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "erp"."existencia_cuadra"(p_almacen_id uuid, p_sku_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  ultimo_cantidad integer;
  ultimo_costo numeric;
  hay_movimiento boolean;
  actual_cantidad integer;
  actual_costo numeric;
  hay_existencia boolean;
BEGIN
  SELECT saldo_cantidad, saldo_costo_promedio INTO ultimo_cantidad, ultimo_costo
    FROM "erp"."movimiento_kardex"
    WHERE almacen_id = p_almacen_id AND sku_id = p_sku_id
    ORDER BY id DESC LIMIT 1;
  hay_movimiento := FOUND;
  SELECT cantidad, costo_promedio INTO actual_cantidad, actual_costo
    FROM "erp"."existencia"
    WHERE almacen_id = p_almacen_id AND sku_id = p_sku_id;
  hay_existencia := FOUND;

  IF NOT hay_movimiento AND NOT hay_existencia THEN
    RETURN;
  END IF;
  IF hay_movimiento <> hay_existencia
     OR actual_cantidad <> ultimo_cantidad
     OR actual_costo <> ultimo_costo THEN
    RAISE EXCEPTION 'La existencia no cuadra con el último saldo del kardex (SKU %, almacén %)',
      p_sku_id, p_almacen_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'existencia_cuadra_con_kardex';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "erp"."existencia_cuadra_trigger"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "erp"."existencia_cuadra"(NEW.almacen_id, NEW.sku_id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Diferidos: core inserta el movimiento y después guarda el saldo en la misma transacción.
CREATE CONSTRAINT TRIGGER "existencia_cuadra_con_kardex"
  AFTER INSERT OR UPDATE ON "erp"."existencia"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "erp"."existencia_cuadra_trigger"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "kardex_cuadra_existencia"
  AFTER INSERT ON "erp"."movimiento_kardex"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "erp"."existencia_cuadra_trigger"();

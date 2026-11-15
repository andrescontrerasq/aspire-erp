-- Redes de seguridad del POS en la base (docs/modulos/pos.md, sección 14; modelo-datos.md,
-- sección 13). Las reglas las aplica core; estos triggers impiden que un error las rompa.

-- Las líneas de venta, de comprobante y de devolución nunca se editan ni se borran.
CREATE TRIGGER "venta_linea_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."venta_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "venta_linea_sin_truncate"
  BEFORE TRUNCATE ON "erp"."venta_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comprobante_linea_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."comprobante_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "comprobante_linea_sin_truncate"
  BEFORE TRUNCATE ON "erp"."comprobante_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "devolucion_linea_solo_insertar"
  BEFORE UPDATE OR DELETE ON "erp"."devolucion_linea"
  FOR EACH ROW EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
CREATE TRIGGER "devolucion_linea_sin_truncate"
  BEFORE TRUNCATE ON "erp"."devolucion_linea"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Un comprobante no se borra. Solo cambian sus columnas de estado ante SUNAT y la marca
-- por_dar_de_baja, que pasa de false a true una sola vez.
CREATE FUNCTION "erp"."comprobante_solo_estado"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.comprobante no se borra: se anula con nota de crédito o se da de baja'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['estado_sunat', 'codigo_respuesta', 'descripcion_respuesta', 'hash',
        'enlace_xml', 'enlace_cdr', 'enlace_pdf', 'por_dar_de_baja', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['estado_sunat', 'codigo_respuesta', 'descripcion_respuesta', 'hash',
        'enlace_xml', 'enlace_cdr', 'enlace_pdf', 'por_dar_de_baja', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.comprobante emitido: solo cambia su estado ante SUNAT'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.por_dar_de_baja AND NOT NEW.por_dar_de_baja THEN
    RAISE EXCEPTION 'erp.comprobante: la marca por_dar_de_baja no se retira'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "comprobante_solo_estado"
  BEFORE UPDATE OR DELETE ON "erp"."comprobante"
  FOR EACH ROW EXECUTE FUNCTION "erp"."comprobante_solo_estado"();
--> statement-breakpoint
CREATE TRIGGER "comprobante_sin_truncate"
  BEFORE TRUNCATE ON "erp"."comprobante"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Una venta no se borra. Lo único que cambia es anularla, una sola vez.
CREATE FUNCTION "erp"."venta_solo_anular"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.venta no se borra: se anula'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.estado <> 'completada' OR NEW.estado <> 'anulada'
     OR (to_jsonb(NEW) - ARRAY['estado', 'anulada_por', 'anulada_en', 'motivo_anulacion', 'updated_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['estado', 'anulada_por', 'anulada_en', 'motivo_anulacion', 'updated_at']) THEN
    RAISE EXCEPTION 'erp.venta solo admite anularse'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "venta_solo_anular"
  BEFORE UPDATE OR DELETE ON "erp"."venta"
  FOR EACH ROW EXECUTE FUNCTION "erp"."venta_solo_anular"();
--> statement-breakpoint
CREATE TRIGGER "venta_sin_truncate"
  BEFORE TRUNCATE ON "erp"."venta"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Un pago no se borra ni se edita. Corregir el medio marca reemplazado_en (una vez) y crea otro.
CREATE FUNCTION "erp"."venta_pago_solo_reemplazar"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'erp.venta_pago no se borra: se reemplaza'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.reemplazado_en IS NOT NULL OR NEW.reemplazado_en IS NULL
     OR (to_jsonb(NEW) - 'reemplazado_en') IS DISTINCT FROM (to_jsonb(OLD) - 'reemplazado_en') THEN
    RAISE EXCEPTION 'erp.venta_pago solo admite marcarse como reemplazado'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "venta_pago_solo_reemplazar"
  BEFORE UPDATE OR DELETE ON "erp"."venta_pago"
  FOR EACH ROW EXECUTE FUNCTION "erp"."venta_pago_solo_reemplazar"();
--> statement-breakpoint
CREATE TRIGGER "venta_pago_sin_truncate"
  BEFORE TRUNCATE ON "erp"."venta_pago"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditoria"."rechazar_cambios"();
--> statement-breakpoint
-- Pagar con una nota de crédito: debe ser una nota (07) vigente ante SUNAT y se usa entera.
CREATE FUNCTION "erp"."venta_pago_validar_nota"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  nota record;
BEGIN
  IF NEW.comprobante_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT tipo_documento, total, estado_sunat INTO nota
    FROM "erp"."comprobante" WHERE id = NEW.comprobante_id FOR SHARE;
  IF nota.tipo_documento <> '07' OR nota.estado_sunat IN ('rechazado', 'de_baja') THEN
    RAISE EXCEPTION 'El pago con nota de crédito necesita una nota de crédito vigente'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'venta_pago_nota_vigente';
  END IF;
  IF NEW.monto <> nota.total THEN
    RAISE EXCEPTION 'La nota de crédito se usa entera: el pago debe ser S/ %', nota.total
      USING ERRCODE = 'check_violation', CONSTRAINT = 'venta_pago_nota_entera';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "venta_pago_validar_nota"
  BEFORE INSERT ON "erp"."venta_pago"
  FOR EACH ROW EXECUTE FUNCTION "erp"."venta_pago_validar_nota"();
--> statement-breakpoint
-- Devolver: la línea es de la venta de la devolución, el costo es el de la venta y nunca más de
-- lo vendido menos lo ya devuelto. La línea de venta se bloquea para que dos devoluciones
-- simultáneas de la misma línea se esperen.
CREATE FUNCTION "erp"."devolucion_linea_validar"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  vendida record;
  venta_devolucion uuid;
  ya_devuelto integer;
BEGIN
  SELECT venta_id, cantidad, costo_unitario INTO vendida
    FROM "erp"."venta_linea" WHERE id = NEW.venta_linea_id FOR UPDATE;
  SELECT venta_id INTO venta_devolucion
    FROM "erp"."devolucion" WHERE id = NEW.devolucion_id;
  IF vendida.venta_id <> venta_devolucion THEN
    RAISE EXCEPTION 'La línea devuelta no es de la venta de la devolución'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'devolucion_linea_de_la_venta';
  END IF;
  IF NEW.costo_unitario <> vendida.costo_unitario THEN
    RAISE EXCEPTION 'La devolución reingresa al costo de la venta'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'devolucion_linea_costo_de_la_venta';
  END IF;
  SELECT coalesce(sum(cantidad), 0) INTO ya_devuelto
    FROM "erp"."devolucion_linea" WHERE venta_linea_id = NEW.venta_linea_id;
  IF ya_devuelto + NEW.cantidad > vendida.cantidad THEN
    RAISE EXCEPTION 'No se devuelve más de lo vendido: quedan % por devolver',
      vendida.cantidad - ya_devuelto
      USING ERRCODE = 'check_violation', CONSTRAINT = 'devolucion_linea_no_mas_de_lo_vendido';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "devolucion_linea_validar"
  BEFORE INSERT ON "erp"."devolucion_linea"
  FOR EACH ROW EXECUTE FUNCTION "erp"."devolucion_linea_validar"();

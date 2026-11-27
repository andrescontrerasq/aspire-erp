-- Un comprobante emitido solo cambia en sus columnas de estado ante SUNAT (0013). Faltaba que esos
-- cambios fueran coherentes: un reintento tardío podía pasar un comprobante de «aceptado» a
-- «pendiente» o reescribir el hash de un documento ya aceptado.
--   pendiente → enviado | aceptado | observado | rechazado
--   enviado   → pendiente (reintento) | aceptado | observado | rechazado
--   aceptado y observado → de_baja · rechazado y de_baja: terminales
-- Repetir el mismo estado se permite (actualizar el código y la descripción de la respuesta).
-- hash, enlace_xml y enlace_cdr se fijan una vez; enlace_pdf es una representación y puede cambiar.
-- El grafo depende del PSE/OSE que se elija (paso 8): ampliarlo es una migración nueva, aprobada.
CREATE OR REPLACE FUNCTION "erp"."comprobante_solo_estado"() RETURNS trigger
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
  IF NEW.estado_sunat <> OLD.estado_sunat AND NOT (
       (OLD.estado_sunat = 'pendiente'
          AND NEW.estado_sunat IN ('enviado', 'aceptado', 'observado', 'rechazado'))
    OR (OLD.estado_sunat = 'enviado'
          AND NEW.estado_sunat IN ('pendiente', 'aceptado', 'observado', 'rechazado'))
    OR (OLD.estado_sunat IN ('aceptado', 'observado') AND NEW.estado_sunat = 'de_baja')
  ) THEN
    RAISE EXCEPTION 'erp.comprobante: de % a % no es un cambio de estado válido',
      OLD.estado_sunat, NEW.estado_sunat
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (OLD.hash IS NOT NULL AND NEW.hash IS DISTINCT FROM OLD.hash)
     OR (OLD.enlace_xml IS NOT NULL AND NEW.enlace_xml IS DISTINCT FROM OLD.enlace_xml)
     OR (OLD.enlace_cdr IS NOT NULL AND NEW.enlace_cdr IS DISTINCT FROM OLD.enlace_cdr) THEN
    RAISE EXCEPTION 'erp.comprobante: el hash y los enlaces del XML y del CDR no se cambian una vez fijados'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

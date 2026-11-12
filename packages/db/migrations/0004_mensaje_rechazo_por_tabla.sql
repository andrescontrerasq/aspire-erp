-- La función de rechazo la usan varias tablas (auditoría, precios): el mensaje nombra la tabla real.
CREATE OR REPLACE FUNCTION "auditoria"."rechazar_cambios"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%.% no admite % (registro protegido)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

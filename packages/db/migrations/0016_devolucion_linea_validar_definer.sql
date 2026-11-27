-- El trigger de las líneas de devolución bloquea la línea de venta (SELECT … FOR UPDATE) para que dos
-- devoluciones simultáneas se esperen. FOR UPDATE exige permiso UPDATE sobre la tabla, y aspire_app
-- no lo tiene en venta_linea (es de solo inserción, ADR 0017). La función pasa a correr con los
-- permisos de su dueño (aspire_migrator), con el search_path fijo: la app sigue sin poder modificar
-- las líneas de venta y el bloqueo sigue siendo el mismo.
ALTER FUNCTION "erp"."devolucion_linea_validar"() SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

# 0010. Bloqueo del stock y pruebas de integración locales

**Estado:** Aceptada (2026-11-12) · **Módulos:** inventario (y compras y POS, que mueven stock)

## Contexto

Todo cambio de stock pasa por el servicio de kardex de `core` (`servicio-kardex.ts`), que lee el saldo, aplica el costo promedio y guarda movimiento y saldo en la misma transacción. Si dos transacciones leen el mismo saldo a la vez, se vende dos veces la última unidad o se pierde un ingreso. El modelo de datos (sección 13) pedía `SELECT … FOR UPDATE` sobre `existencia`, pero eso no bloquea nada cuando el SKU aún no tiene fila en ese almacén: dos primeros ingresos simultáneos chocarían con el índice único al insertar.

Además, estas reglas solo se pueden probar contra PostgreSQL real, y la CI todavía no tiene base de datos.

## Decisión

- **Antes de leer el saldo**, el servicio toma un **candado consultivo de transacción** (`pg_advisory_xact_lock(hashtextextended('<sku>|<almacén>', 0))`) por cada par (almacén, SKU) del documento, y luego hace `FOR UPDATE` sobre las filas que existen. El candado se suelta solo al terminar la transacción.
- Los pares se bloquean **siempre en el mismo orden** (por SKU y luego almacén, `ordenDeBloqueo`), para que dos documentos con los mismos SKUs no se bloqueen cruzados.
- La red de seguridad sigue en la base: `CHECK (cantidad >= 0)` en `existencia`, kardex de solo inserción (migración 0007) y la aprobación de un ajuste por otra persona (`ajuste_aprobador_distinto`).
- **Pruebas de integración** en archivos `*.integracion.test.ts`, contra el PostgreSQL local: `pnpm test:integracion` (requiere `db:migrate`, `db:seed:demo` y `db:seed:usuarios`). `pnpm test` las excluye para que la CI siga verde sin base. Se corren antes de dar por terminada una entrega que toque stock, igual que las e2e.

## Alternativas descartadas

- **Solo `FOR UPDATE`:** no cubre el primer movimiento de un SKU en un almacén.
- **Crear la fila de `existencia` en cero al crear el SKU:** una fila por SKU y almacén aunque nunca tenga stock, y se pierde la señal «este SKU ya tuvo movimientos aquí» que usa el inventario inicial.
- **Aislamiento `SERIALIZABLE`:** obliga a reintentar transacciones en toda la app; el bloqueo explícito es más simple de razonar y de probar.
- **Saltar las pruebas si no hay `DATABASE_URL`:** pasarían en verde sin probar nada.

## Consecuencias

- Toda función que mueva stock llama a `bloquearExistencias` y luego a `registrarMovimientos` dentro de la misma transacción; nunca escribe `existencia` ni `movimiento_kardex` directo.
- Dos colisiones del hash solo hacen esperar a una transacción que no hacía falta; nunca rompen datos.
- Cuando la CI tenga PostgreSQL (pendiente técnico), `pnpm test:integracion` se agrega al flujo.

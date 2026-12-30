# 0005. Inmutabilidad y reglas críticas también en la base

**Estado:** Aceptada (2026-11-11) · **Módulos:** acceso, catálogo (y los que vengan)

## Contexto

Hay datos que nunca deben cambiar (auditoría, precios pasados y, más adelante, kardex, líneas de venta y comprobantes emitidos) y reglas que, si fallan una vez, dañan la contabilidad. `core` las hace cumplir, pero un error de código, un script o un acceso directo a la base podría saltárselas.

## Decisión

La regla vive en `core` **y** la base la hace cumplir como red de seguridad:

- **Triggers de solo inserción:** `auditoria.registro` rechaza `UPDATE`, `DELETE` y `TRUNCATE` (migración 0001). `erp.precio` solo permite **cerrarse una vez** (`vigente_hasta` de NULL a una fecha) y rechaza cualquier otro cambio o borrado (0003). La función de rechazo compartida nombra la tabla real (0004).
- **CHECK** para formatos y rangos: RUC, ubigeo, series SUNAT por tipo, códigos de barras, precio > 0, una sola fila de empresa.
- **Índices únicos parciales:** un solo almacén de tránsito, una sola lista base, un solo código principal por SKU, un solo precio vigente por lista, SKU y escala. **`NULLS NOT DISTINCT`** en la combinación producto–talla–color.
- Kardex, líneas de venta y comprobantes emitidos seguirán el mismo patrón cuando se construyan.

## Alternativas descartadas

- **Solo validar en `core`:** un único punto de falla.
- **Soft delete con columna `borrado`:** permite "borrar" historia; se prefiere desactivar (`activo`) o cerrar (`vigente_hasta`).

## Consecuencias

- Un cambio de precio siempre es "cerrar el vigente + insertar uno nuevo" en la misma transacción (`guardarEscalasEn`).
- Las pruebas e2e no pueden borrar lo que crean: los datos `E2E…` se acumulan en la base local (`pnpm db:reset` la vacía).
- Toda migración nueva de un módulo con datos inmutables agrega su trigger.

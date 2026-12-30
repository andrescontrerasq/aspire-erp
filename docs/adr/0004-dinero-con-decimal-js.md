# 0004. Dinero con `decimal.js` detrás de `core/dinero`

**Estado:** Aceptada (2026-11-12) · **Módulo:** catálogo (y todo lo que maneje montos)

## Contexto

Regla de oro 2: dinero nunca en `float`. PostgreSQL guarda `numeric(14,2)` para montos y `numeric(14,6)` para costos, y Drizzle los devuelve como **texto**. SUNAT redondea _half up_.

## Decisión

- Librería **`decimal.js`**, configurada aparte con `Decimal.clone({ precision: 40, rounding: ROUND_HALF_UP })` para no tocar la configuración global.
- Todo pasa por **`packages/core/src/dinero`**: `monto`, `aTexto`, `redondear`, `sumar`, `restar`, `multiplicar`, `dividir`, `comparar`, `menor`, `esCero`, `piso`, `absoluto`. El resto del código no importa `decimal.js`.
- `monto()` **solo acepta texto** (`"59.90"`) o un `Monto`; rechaza coma decimal, exponentes y espacios. Así un `number` no puede convertirse en dinero.
- El dinero viaja entre la base, `core` y las pantallas como texto. Las pantallas aceptan `59,90` y lo convierten a `59.90` antes de llamar a `core`.
- Lint prohíbe `parseFloat` y `Number.parseFloat`.

## Alternativas descartadas

- **big.js:** más liviana, pero necesita un paquete aparte de tipos.
- **dinero.js:** pensada para céntimos enteros; complica los costos de 6 decimales.
- **decimal.js-light:** sin cambios desde 2022.

## Consecuencias

- Si falta una operación (por ejemplo, prorrateo), se agrega a `core/dinero` con su prueba; no se usa `decimal.js` directo.
- Cálculos de IGV, escalas, descuentos, kardex, costo promedio, arqueo y asientos siguen TDD (`.claude/rules/pruebas.md`).

# 0016. La contabilidad se calcula desde los documentos

**Estado:** Propuesta (2026-11-26) · **Módulos:** facturación (paso 8) y, en Fase 2, contabilidad y finanzas

## Contexto
La V1 emite comprobantes (paso 8), pero el módulo contable (asientos según el plan contable, libros y estados financieros) y el de finanzas (cuentas por cobrar y por pagar, conciliación, flujo) llegan en la Fase 2. El régimen tributario y el plan de cuentas que quiera el contador todavía no están confirmados. La regla de `datos.md` dice que, cuando exista el módulo contable, el asiento se crea en la misma transacción que la operación. Falta decidir qué pasa con los documentos emitidos antes de que exista, y qué hay que guardar desde ya para que esos asientos se puedan calcular.

## Decisión
- **Ningún asiento se digita a partir de una operación.** El asiento de una venta, una devolución, una compra, una factura de proveedor, un ajuste, una transferencia o un movimiento de caja lo calcula una **función pura de `core`**: (documento, plan de cuentas vigente) → asiento. Se prueba con TDD. Los únicos asientos digitados serán los ajustes del contador, con su propio tipo y su auditoría.
- **Cuando exista el módulo contable**, el asiento se crea en la misma transacción que el documento (`datos.md`). Los documentos anteriores se pasan a asientos **una sola vez**, con la misma función, mediante una migración de datos aprobada aparte.
- Por eso, **desde la V1 cada hecho económico queda en un documento que no cambia**, con:
  - Fecha en Lima; el periodo es su mes.
  - Local, que hace de centro de costo.
  - Montos separados (base, IGV, total, afectación) y costo cuando corresponde.
  - Adónde entró o de dónde salió el dinero (cuenta financiera).
  Lo que falta para cumplirlo está en `docs/modulos/facturacion.md`, sección 11.
- La relación entre cada tipo de documento y sus cuentas contables es **configuración** (tabla con vigencia), no código. Si el contador cambia una cuenta, cambian los asientos nuevos y no se reescriben los anteriores.

## Alternativas descartadas
- **Construir la contabilidad ahora, antes del piloto:** retrasa el paso que hace legal la venta y obliga a fijar un plan de cuentas antes de que el contador lo apruebe.
- **Que el contador lleve todo en su propio sistema y el ERP solo exporte:** se pierde la conexión entre el asiento y la venta, el SKU y la tienda, que es la base de los reportes y la estrategia (`negocio.md`, principio rector).
- **Asientos digitados por el contador a partir de reportes del ERP:** doble digitación, errores y ningún vínculo con el documento de origen.

## Consecuencias
- Cada módulo nuevo que mueva dinero o stock tiene que responder en su spec: «¿qué documento deja y cómo sale su asiento?».
- Un documento sin local o sin cuenta financiera es un error de diseño, aunque hoy nadie lo use.
- La migración inicial a asientos de la Fase 2 se puede probar contra una copia de la base antes de aplicarla.
- Mientras no haya módulo contable, el contador trabaja con las exportaciones de «Comprobantes» y «Facturas de proveedor».

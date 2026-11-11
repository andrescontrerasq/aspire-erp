# Reglas de datos

## Dinero e impuestos
- Montos en `numeric(14,2)`; en código, aritmética decimal. Nunca `float` ni `number` para dinero.
- Costos y valores unitarios (costo promedio, valor unitario sin IGV) en `numeric(14,6)`; los totales se redondean a 2 decimales.
- IGV 18% (Régimen General). Cada línea de venta y de compra guarda `base_imponible`, `igv` y `total` por separado, más el tipo de afectación del IGV.
- Cada línea de venta guarda también el costo unitario del SKU en ese momento. Sin ese dato no se puede reconstruir el margen ni la contabilidad.

## Catálogo y precios
- `producto` (padre) → `sku` (variante por talla y color). Stock, precio y códigos de barras van por SKU.
- Un SKU puede tener varios códigos de barras (EAN de fábrica e interno).
- Precio = lista base + escalas por volumen + listas por cliente.
- Descuento manual con tope por rol; por encima requiere aprobación de la encargada. Queda registrado quién lo dio y el motivo.
- Venta bajo costo bloqueada, salvo aprobación de `admin`.

## Inventario
- El stock es la suma de los movimientos de kardex (ingreso, salida, transferencia, ajuste). No existe un saldo editable.
- Valorización por costo promedio ponderado, por SKU y almacén.
- Transferencia entre tiendas: enviado → en tránsito → recibido, con guía de remisión. Las diferencias se registran como ajuste, no se corrigen a mano.

## Documentos y contabilidad
- Comprobantes y guías emitidos son inmutables. Se anulan con nota de crédito o comunicación de baja.
- Series y correlativos por tienda y punto de emisión; el correlativo se asigna dentro de la transacción de la venta.
- Los asientos contables (partida doble, plan PCGE) se generan a partir de los documentos. Cuando el módulo contable exista, el asiento se crea en la misma transacción que la operación.

## Convenciones de tablas
- Claves primarias UUID.
- Fechas en `timestamptz` (UTC); se muestran en America/Lima.
- `created_at`, `updated_at` y `created_by` en tablas operativas.
- Registro de auditoría en precios, stock, caja, descuentos y usuarios.

## Migraciones
- Nunca editar una migración ya aplicada; siempre crear una nueva.
- Un cambio destructivo (borrar o renombrar columna, cambiar tipo) necesita un plan de migración de datos aprobado antes de escribirse.
- Datos de prueba solo por seeds. Nunca datos de producción en desarrollo.

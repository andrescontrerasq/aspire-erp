# Hoja de ruta

Capacidad: ~16 horas por semana (fines de semana). Avance módulo por módulo: cada uno se termina y se puede usar antes de empezar el siguiente.

## V1 — Piloto en 1 tienda (mes 1–3)
Objetivo: vender formalmente en una tienda, con comprobantes electrónicos y datos limpios.

Orden de construcción:
1. Esqueleto del monorepo y entorno local.
2. Modelo de datos de la V1 (revisado antes de programar).
3. Autenticación, usuarios, roles y tiendas.
4. Catálogo: productos, SKUs por talla y color, códigos de barras, listas de precio y escalas.
5. Inventario y kardex: ingresos, ajustes, conteos, transferencias con guía.
6. Compras locales: orden de compra, recepción, factura del proveedor con IGV.
7. POS y caja por turno: venta, descuentos con tope, arqueo por medio de pago, devoluciones con nota de crédito.
8. Facturación SUNAT vía PSE/OSE, con cola de reintento (primero en modo de pruebas del proveedor).
8b. Catálogo web con botón de WhatsApp (`apps/shop`, `docs/modulos/tienda-web.md`), con fotos de producto. Adelantado de Fase 2 por decisión de Andrés (2026-11-26), después de la facturación: sin carrito, pagos ni cuentas de cliente. Se publica con el despliegue del paso 10.
9. Dashboard básico de ventas, margen y stock; registro de auditoría; backups.
10. Despliegue en el VPS y piloto.

Requisito de datos desde el día 1, aunque el módulo contable llegue después: cada línea guarda base imponible, IGV, total y costo; los documentos son inmutables.

## Mes 4 — Ajustes y segunda tienda
- Corregir lo que salga del piloto.
- Activar la segunda tienda.

## Fase 2 (mes 4–6)
- Asientos contables automáticos (PCGE) y exportación al contador.
- Pedidos de personalización con adelanto (sublimado).
- Ficha de trabajador y asistencia por turno.
- 2FA para `admin` y `contador`.
- ~~Catálogo web con botón de WhatsApp~~ (adelantado a la V1 como paso 8b, 2026-11-26) → tienda virtual completa con pago y despacho (mes 5–6).
- Importaciones con costeo.
- Cuentas por cobrar y por pagar; conciliación bancaria y de pagos.
- Libros electrónicos, cierres mensuales y estados financieros.
- Stock mínimo y alertas de reposición.
- Número de serie y garantía.
- Reportes por SKU: rotación, ABC, margen por talla y color.
- Historial de clientes y segmentación.
- Comisiones de vendedoras.

## Fase 3 (mes 7 en adelante)
- Forecast de demanda por SKU y tienda; reposición sugerida.
- Precios dinámicos y asistente de IA sobre los datos.
- Fidelización y campañas.
- Planilla completa.
- App y datos de wearables.

## Riesgo principal
El alcance de la V1 es ajustado para 3 meses. Si no llega, se recorta alcance; no se mueve la regla de que el piloto opera con comprobantes válidos.

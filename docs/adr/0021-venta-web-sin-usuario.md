# 0021. La venta web se registra sin usuario

**Estado:** Propuesta (2026-12-12, entrega 5.1b; la revisa Andrés en el PR de la migración 0040) · **Módulos:** db, ventas, inventario, facturación, tienda

## Contexto
Hasta la ola 4 toda venta la registraba una persona: en caja, quien cobra (`venta.created_by`) y quien atendió (`venta.vendedora_id`); en el chat, quien confirmó el pago y quien atendió el pedido. Por eso `venta.vendedora_id`, `venta.created_by`, `venta_pago.created_by`, `comprobante.created_by` y `movimiento_kardex.created_by` eran `NOT NULL`.

El pago web (`docs/modulos/pago-web.md`, reglas 4 y P2) lo confirma el worker cuando la pasarela avisa con su firma: **no hay persona** que cobre ni que atienda. La spec no dice qué usuario va en esas columnas.

## Decisión
Esas cinco columnas admiten nulo **solo donde la operación no tiene persona**, y un `CHECK` lo limita (migración 0040):
- `venta`: `vendedora_id` y `created_by` son nulos **si y solo si** `canal = 'web'` (`venta_usuarios_segun_canal`).
- `venta_pago.created_by`: nulo solo con `medio_pago = 'pasarela'`.
- `comprobante.created_by`: nulo solo en el comprobante de una venta (boleta o factura); una nota de crédito siempre tiene quién la emitió.
- `movimiento_kardex.created_by`: nulo solo en la salida de una venta.

Es la convención que ya usa el ERP para lo automático: `cupon_uso.created_by` (el uso del pedido web), `envio_sunat.created_by`, `auditoria.registro.usuario_id` (la pausa de la cola) y `pedido_web.cancelado_por` («nulo si fue automático», pago-web.md sección 7). La auditoría de la venta web va con `usuario_id` nulo.

Los reportes que agrupan por vendedora muestran la venta web como **«Tienda web»** (`left join` y `coalesce`), así no desaparece del margen ni de las devoluciones.

## Alternativas descartadas
- **Un usuario «sistema» o «Tienda web»** en `erp.usuario`: llenaría las columnas sin tocar el esquema, pero sería una cuenta que se lista en Usuarios, que un admin podría reactivar y darle clave, y que ocupa un rol de persona (ADR 0016). Una cuenta sin persona detrás es justo lo que la regla «los roles siguen a las personas» evita.
- **Quitar el `NOT NULL` sin `CHECK`:** dejaría pasar una venta de caja sin quién la cobró por un error de código.

## Consecuencias
- La cancelación automática del recojo (5.2a: nota de crédito, reingreso al kardex y devolución sin persona) necesitará lo mismo en `devolucion.created_by`, `comprobante.created_by` de la nota y `movimiento_kardex.created_by` del reingreso. **No se hizo en la 0040**: se decide con esa entrega (o la hace el admin en la tarea, con su usuario).
- Las lecturas de caja (`servicio-anulacion`, `servicio-ventas-turno`) siguen exigiendo quién cobró: una venta web nunca está en un turno.

# 0021. La venta web se registra sin usuario

**Estado:** Aceptada (Andrés, 2026-12-12; eligió «Nadie (ADR 0021)» en el PR de la migración 0040, entrega 5.1b), extendida ese día a la cancelación automática del recojo · **Módulos:** db, ventas, inventario, facturación, tienda

## Contexto

Hasta la ola 4 toda venta la registraba una persona: en caja, quien cobra (`venta.created_by`) y quien atendió (`venta.vendedora_id`); en el chat, quien confirmó el pago y quien atendió el pedido. Por eso `venta.vendedora_id`, `venta.created_by`, `venta_pago.created_by`, `comprobante.created_by` y `movimiento_kardex.created_by` eran `NOT NULL`.

El pago web (`docs/modulos/pago-web.md`, reglas 4 y P2) lo confirma el worker cuando la pasarela avisa con su firma: **no hay persona** que cobre ni que atienda. La spec no dice qué usuario va en esas columnas.

Lo mismo pasa con la cancelación automática del recojo (DW-06): el día 7 la tarea del worker cancela el pedido que no se recogió, con su devolución, su nota de crédito y el reingreso al kardex. `devolucion.created_by` también era `NOT NULL`.

## Decisión

Esas cinco columnas admiten nulo **solo donde la operación no tiene persona**, y un `CHECK` lo limita (migración 0040):

- `venta`: `vendedora_id` y `created_by` son nulos **si y solo si** `canal = 'web'` (`venta_usuarios_segun_canal`).
- `venta_pago.created_by`: nulo solo con `medio_pago = 'pasarela'`.
- `comprobante.created_by`: nulo solo en el comprobante de una venta (boleta o factura); una nota de crédito siempre tiene quién la emitió.
- `movimiento_kardex.created_by`: nulo solo en la salida de una venta.

**Extensión a la cancelación automática del recojo** (aceptada con la ADR, misma migración 0040). La marca es un **motivo propio de la devolución, `recojo_vencido`**, que solo usa el worker; es más estricta que mirar el canal, porque una cancelación manual de un pedido web (DW-08, `cancelado_erp`) es motivo `cancelacion` y siempre lleva quién la hizo:

- `devolucion.created_by` es nulo **si y solo si** `motivo = 'recojo_vencido'` (`CHECK devolucion_creado_por_segun_motivo`). El recojo vencido se devuelve entero por la pasarela y sin caja (`CHECK devolucion_recojo_vencido_por_pasarela`; `reembolso_numero_operacion` es la transacción del cobro y la de la devolución queda en `pago_pasarela`).
- El trigger `devolucion_validar` exige que la venta de un `recojo_vencido` (y de todo reembolso por la `pasarela`, medio que también acepta la cancelación manual web) sea `canal = 'web'`; también la devolución en tienda de una venta web (DW-11, P15), que puede reembolsarse por la pasarela aunque el motivo sea un cambio, siempre con su usuario y nunca desde un turno (`CHECK devolucion_pasarela_sin_turno`, 2026-12-12). La devolución ya no se edita: `aspire_app` pierde `UPDATE` sobre `devolucion` (ningún servicio la actualizaba), así el motivo y quién la registró, de los que dependen la nota y el reingreso, no cambian después.
- `comprobante.created_by` de una nota de crédito: el `CHECK comprobante_creado_por` admite nulo con `devolucion_id`, y el trigger `comprobante_validar_creado_por` exige que sea nulo **si y solo si** su devolución es `recojo_vencido`.
- `movimiento_kardex.created_by` del reingreso: el `CHECK kardex_creado_por` admite nulo con `devolucion_linea_id`, y el trigger `kardex_validar_creado_por` exige lo mismo que la nota. El kardex y el comprobante no se editan (0007, 0013), así que basta con validar al insertar.

Es la convención que ya usa el ERP para lo automático: `cupon_uso.created_by` (el uso del pedido web), `envio_sunat.created_by`, `auditoria.registro.usuario_id` (la pausa de la cola) y `pedido_web.cancelado_por` («nulo si fue automático», pago-web.md sección 7). La auditoría de la venta web va con `usuario_id` nulo.

Los reportes que agrupan por vendedora muestran la venta web como **«Tienda web»** (`left join` y `coalesce`), así no desaparece del margen ni de las devoluciones.

## Alternativas descartadas

- **Un usuario «sistema» o «Tienda web»** en `erp.usuario`: llenaría las columnas sin tocar el esquema, pero sería una cuenta que se lista en Usuarios, que un admin podría reactivar y darle clave, y que ocupa un rol de persona (ADR 0016). Una cuenta sin persona detrás es justo lo que la regla «los roles siguen a las personas» evita.
- **Quitar el `NOT NULL` sin `CHECK`:** dejaría pasar una venta de caja sin quién la cobró por un error de código.

## Consecuencias

- La cancelación automática del recojo (5.2a) registra la devolución `recojo_vencido`, su nota y el reingreso con `created_by` nulo; la base ya lo permite y `pago-web.integracion.test.ts` lo fija (y que una devolución, nota o reingreso de caja sin usuario se rechaza). La auditoría de esa cancelación va con `usuario_id` nulo y `pedido_web.cancelado_por` nulo.
- Los reportes de devoluciones muestran el motivo `recojo_vencido` como «Recojo vencido» (5.2b).
- Las lecturas de caja (`servicio-anulacion`, `servicio-ventas-turno`) siguen exigiendo quién cobró: una venta web nunca está en un turno.

# Contrato ERP ↔ tienda (`esquema`)

Regla: mientras la tienda **no esté publicada**, los cambios se hacen sobre `esquema: 1`.
**Desde la publicación, un cambio incompatible (campo nuevo obligatorio, campo quitado o con
otro significado) sube el número de `esquema`** y la tienda acepta los dos durante la transición.

## 2026-12-29 · `esquema: 1` (sin publicar)
- Evento nuevo `pedido_anonimizado` (`clientes.md` 14.8, C30): `entidad_id` es el `pedido_tienda_id` y `datos` solo lleva `anonimizado_en`. La tienda borra de su copia del pedido el nombre, documento, correo, teléfono y dirección, sin tocar la cuenta. El ERP lo guarda desde la migración 0064 y lo retiene hasta que se encienda `TIENDA_ACEPTA_PEDIDO_ANONIMIZADO=si`: **`Aspire-Shop` se publica primero** (`pnpm contrato:sincronizar`), porque su copia anterior rechaza el tipo nuevo.
- Cobro «a revisar» (`pago-web.md`, sección 12): `respuestaEstadoPedido.pago` (`{ estado: procesando | en_revision | devuelto | atendido }`, opcional) y el error `pago_recibido` (`409` al pedir otro formulario con un cobro aprobado sin devolver). El ERP los envía desde la migración 0062. **`Aspire-Shop` se publica primero** (`pnpm contrato:sincronizar`): su copia estricta rechaza el campo y el error nuevos hasta sincronizar.

## 2026-12-27 · `esquema: 1` (sin publicar)
- Recojo en tienda (`recojo-tienda.md`): `respuestaLocales` (`GET /v1/locales` → `{ locales: [{ id, nombre, direccion, ubigeo, horario }] }`, solo tiendas activas, `horario` texto o `null`) y `respuestaDisponibilidad.recojo` (`[{ local_id, disponible }]`, un sí o no por tienda activa para el carrito completo). `POST /v1/pedidos` responde `422` a un recojo en una tienda desactivada. **Avisar en `Aspire-Shop`** (`pnpm contrato:sincronizar`): su copia estricta rechaza el campo nuevo hasta sincronizar.

## 2026-12-14 · `esquema: 1` (sin publicar)
- «Mis compras» (`mis-compras.md`, W8): `solicitudVerificacion` y `respuestaVerificacion` (`POST /v1/clientes/verificacion`: `{ cliente_web_id, tipo_documento, numero_documento }` → `{ enviado: true, correo: "a**@x.pe" }` o `{ enviado: false }`, igual exista o no la ficha), `solicitudConfirmarVerificacion` y `respuestaConfirmarVerificacion` (`POST /v1/clientes/verificacion/confirmar`: `{ cliente_web_id, codigo }` → `{ vinculado: true }`), `respuestaComprasCliente` (`GET /v1/clientes/{cliente_web_id}/compras?cursor=`: 20 por página, `404` sin vínculo) y `respuestaDesvinculo` (`DELETE /v1/clientes/{cliente_web_id}/vinculo`). Error nuevo de `errorApi`: `codigo_invalido` con `detalle.motivo` (`incorrecto`, `agotado`, `vencido`, `usado`, `sin_codigo`). Pasarse de 3 códigos por documento por hora o 10 por cuenta por día responde `429` `limite_excedido`. **Avisar en `Aspire-Shop`** (`pnpm contrato:sincronizar`).

## 2026-12-12 · `esquema: 1` (sin publicar)
- Sin cambio de esquema (migración 0041): `GET /v1/pedidos/{id}` ya envía `despacho: { courier, guia }` cuando el pedido salió a domicilio, y `POST /v1/pedidos/{id}/pago` funciona contra la base.
- Pago del pedido web (`pago-web.md`, sección 8): `respuestaFormularioPago` (`POST /v1/pedidos/{id}/pago`, sin cuerpo: `{ form_token, llave_publica, monto }`), `solicitudConfirmarPago` y `respuestaConfirmarPago` (`POST /v1/pedidos/{id}/pago/confirmar`: los campos `kr-*` del navegador tal cual → `{ estado: procesando | pagado | rechazado }`) y `respuestaEstadoPedido` (`GET /v1/pedidos/{id}` → `{ numero, estado, comprobante?, despacho? }`). Errores nuevos de `errorApi`: `pedido_vencido`, `pedido_cancelado` y `firma_invalida`; `pedido_pagado` también responde al formulario de un pedido pagado. **Avisar en `Aspire-Shop`** (`pnpm contrato:sincronizar`).

## 2026-12-11 · `esquema: 1` (sin publicar)
- `producto.en_liquidacion` (booleano): la casilla «En liquidación» del producto (`cupones.md` P1). Un cupón nunca aplica a un producto en liquidación; la tienda lo usa para excluirlo del cupón. El ERP la envía siempre y reemite el producto publicado al marcarla o desmarcarla. Un evento sin el campo (guardado antes del cambio) vale `false`. **Avisar en `Aspire-Shop`** (`pnpm contrato:sincronizar`).

## 2026-12-10 · `esquema: 1` (sin publicar)
- `producto.fotos_principales[].color_id` admite `null`: es la foto del producto sin color (un balón; `catalogo.md` 13.9, punto 1). La tienda descarga cada foto con `GET /v1/fotos/{id}` y la vuelve a pedir solo si cambia su `hash`. **Avisar en `Aspire-Shop`** (`pnpm contrato:sincronizar`).

## 2026-11-29 · `esquema: 1` (sin publicar)
- `errorApi`: códigos de la frontera (`sku_no_disponible`, `no_autorizado`, `limite_excedido`, `solicitud_invalida`, `cuerpo_muy_grande`, `tiempo_agotado`, `no_encontrado`, `error_interno`), solo con `mensaje` (W1c3).
- `producto`: `deportes` (`[{ id, nombre }]`), `publico` (`hombre | mujer | nino | nina | unisex`) y `publicado_desde` (fecha y hora o `null`).
- `precio`: `precio_anterior` (monto con 2 decimales o `null`), calculado por el ERP del historial de precios.

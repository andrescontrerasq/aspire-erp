# Módulo: pago, comprobante y despacho del pedido web (entregas 5.1 y 5.2)

**Estado:** **aprobada por Andrés el 2026-12-12** (casos de la sección 5 y propuestas P1 a P17 tal cual). La sección 12 (cobro a revisar) la **aprobó Andrés el 2026-12-29**.
**Roadmap:** `roadmap-maestro.md`, sección 6.5, entregas 5.1 y 5.2. **Terminado cuando:** un pedido web se paga (primero con el simulador; luego en el modo de pruebas de Izipay, carril local), emite su boleta o factura con la serie de la tienda web, entra al despacho del almacén que lo reservó y un recojo no retirado se cancela solo al día 7 con nota de crédito y devolución por la pasarela.
**Relacionadas:** `tienda.md` (5.5 pago, 6 cliente, 10.3 y 10.4 entrega, 11b permisos), `pedido-web.md` (crear, cancelar, PW2), `pedidos-mensaje.md` (secciones 7, 9 y 14: pago tardío, venta del local virtual, cancelar pagado), `facturacion.md` (cola del comprobante), `correo.md` (5.3, los correos que salen de aquí).

## 1. Qué hace y qué decisión ayuda a tomar

La clienta paga con tarjeta (o con lo que ofrezca Izipay) en la tienda web. **El ERP no cree en el pago porque la tienda lo diga** (`tienda.md` 5.5): lo verifica con la firma de la pasarela. Con el pago verificado, en una sola transacción nacen la venta del canal `web`, su comprobante `pendiente`, la salida de kardex y la ficha del cliente (PW2). Después el pedido entra al despacho del almacén que lo reservó, o espera su recojo 7 días.

**Decisión que ayuda a tomar (ADR 0018):** cuánto se vende por la web y cuánto se pierde en el camino (pagos rechazados, pagos tardíos sin stock, recojos no retirados, devoluciones por la pasarela); qué almacén despacha más pedidos web y cuánto tarda en despacharlos; y la conciliación del abono de Izipay contra las ventas web.

## 2. Lo que se reutiliza (leído en `main`, 2026-12-12)

| Función o tabla                                                             | Cómo se usa                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirmarPago` y `reabrirYConfirmar` (`core/pedidos/servicio-pagos.ts`)    | Patrón de la venta sin turno del local virtual: venta, comprobante `pendiente`, pago, kardex y reserva consumida en una transacción, con el orden de candados pedido → cupón → existencias → serie. Se escribe `confirmarPagoWeb` calcado, sin persona que confirme. |
| `cancelarPedidoPagado` (`core/pedidos/servicio-cancelar-pagado.ts`)         | Nota de crédito motivo 01, stock de vuelta al costo de la venta. Para la web, el reembolso lo hace la pasarela (no se anota a mano).                                                                                                                                 |
| `despacharPedido` y `entregarRecojo` (`core/pedidos/servicio-despacho.ts`)  | Courier o motorizado y guía obligatorios; sin mover kardex (la salida fue al pagar).                                                                                                                                                                                 |
| `consumirUsoDePedido` (`core/cupones`)                                      | El uso `reservado` pasa a `consumido` con la venta.                                                                                                                                                                                                                  |
| `crearPedidoWeb`, `vencerPedidosWeb` (`core/tienda/servicio-pedido-web.ts`) | El pedido ya trae montos, líneas con IGV, almacén y reserva.                                                                                                                                                                                                         |
| Cola del comprobante (`apps/worker/src/facturacion.ts`)                     | El comprobante web se envía igual que el de caja y el del chat.                                                                                                                                                                                                      |
| `packages/sunat` (interfaz con simulador)                                   | Mismo patrón para `packages/pasarela`.                                                                                                                                                                                                                               |
| Aviso en el encabezado (`apps/erp/src/app/(erp)/avisos-tienda.tsx`)         | Avisos nuevos: pedidos web por despachar, pago a revisar, devolución fallida.                                                                                                                                                                                        |

## 3. Cómo fluye el pago (propuesta P1 a P3)

1. La clienta confirma el carrito; la tienda crea el pedido (`POST /v1/pedidos`, ya existe) y recibe `PW-000001` con su total.
2. La tienda pide el formulario de pago: **`POST /v1/pedidos/{id}/pago`**. El ERP pide a la pasarela un formulario **por el total que guardó el pedido** (nunca un monto que mande la tienda), con la orden `PW-000001`, y devuelve a la tienda lo que necesita para mostrarlo (en Izipay: el `formToken` y la llave pública). Las llaves privadas de Izipay viven solo en el ERP.
3. La clienta paga en el formulario incrustado. Izipay avisa al ERP con su **aviso de pago firmado** (IPN) a una ruta pública de `apps/api`: **`POST /v1/pasarela/aviso`**. Como respaldo, la tienda reenvía la respuesta firmada que recibió el navegador a **`POST /v1/pedidos/{id}/pago/confirmar`**; las dos llegan al mismo lugar y no duplican.
4. `apps/api` **verifica la firma** y guarda el aviso en `pago_pasarela` (sin datos personales). No crea la venta: el rol `aspire_api` no tiene permisos sobre ventas, kardex ni clientes, y no debe tenerlos.
5. El **worker** procesa el aviso en segundos con el rol de la app: confirma el pago (sección 4), lo rechaza o lo devuelve.
6. La tienda consulta **`GET /v1/pedidos/{id}`** (estado y número de comprobante, sin datos personales) para mostrar «Pago confirmado».

**Lo que dice Izipay** (formulario incrustado, API REST V4; guía que pasó Andrés el 2026-12-12, `secure.micuentaweb.pe/doc/es-PE/rest/V4.0/javascript/guide/presentation.html`, y su ejemplo oficial `github.com/izipay-pe/Embedded-PaymentForm-NodeJS`):

| Tema                  | Izipay                                                                                                                                                                                                       | Nuestra decisión                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credenciales          | Del Back Office Vendedor: usuario (identificador de la tienda), contraseña de prueba o producción, llave pública y clave HMAC-SHA-256                                                                        | `IZIPAY_USUARIO`, `IZIPAY_CLAVE`, `IZIPAY_LLAVE_PUBLICA`, `IZIPAY_CLAVE_HMAC` solo en el `.env` del ERP. A la tienda solo le llega la llave pública (es pública por diseño)  |
| Crear el formulario   | `POST https://api.micuentaweb.pe/api-payment/V4/Charge/CreatePayment` con `Authorization: Basic usuario:contraseña`; cuerpo `amount` (en céntimos), `currency`, `orderId`, `customer`                        | Lo llama el ERP (P3) con el total del pedido convertido a céntimos **sin `float`** (S/ 289.80 → 28980) y `orderId = PW-000001`. Devuelve el `formToken`                      |
| Mostrar el formulario | Script `kr-payment-form.min.js` con `kr-public-key` y un `div.kr-embedded` con `kr-form-token`                                                                                                               | Lo hace la tienda (Aspire-Shop) con lo que le da el ERP                                                                                                                      |
| Retorno del navegador | `POST` a `kr-post-url-success` con `kr-answer` (JSON) y `kr-hash` = HMAC-SHA-256 de `kr-answer` **con la clave HMAC**                                                                                        | La tienda lo recibe y lo reenvía tal cual al ERP (`/pago/confirmar`); el ERP verifica                                                                                        |
| IPN                   | `POST` de servidor a servidor con `kr-answer` y `kr-hash` = HMAC-SHA-256 de `kr-answer` **con la contraseña**; la URL se configura en el Back Office («URL de notificación al final del pago»); espera `200` | Llega a `POST /v1/pasarela/aviso` (P1). Comparación de firma en tiempo constante                                                                                             |
| Resultado             | `orderStatus` `PAID` o `UNPAID`; `orderDetails.orderId`; `transactions[0].uuid`, `amount`, `currency`                                                                                                        | `transaccion_id` = `uuid`; el pedido se busca por `orderId`; `PAID` = aprobado, `UNPAID` = rechazado                                                                         |
| Pruebas               | Tarjetas de prueba y barra de depuración en modo prueba                                                                                                                                                      | Carril local (5.1d)                                                                                                                                                          |
| Devolución            | No viene en el ejemplo                                                                                                                                                                                       | **Se confirma con las credenciales de prueba** (la API V4 tiene una operación de anulación o reembolso por `uuid`). Si no admite devolución parcial, aplica la salida de P15 |

Por eso el código vive detrás de una interfaz:

```
interface Pasarela {
  crearFormulario(orden, montoCentimos, moneda, correo): { formToken, llavePublica }
  verificarAviso(campos, origen: "ipn" | "navegador"): AvisoVerificado | FirmaInvalida
  devolver(transaccionId, montoCentimos): DevolucionPedida | ErrorPasarela
}
```

Con dos implementaciones: **simulador** (pruebas, desarrollo y la CI; firma con llaves de prueba con el mismo esquema que Izipay) e **Izipay** (carril local con las credenciales de prueba; producción). Variables: `PASARELA=simulador|izipay` y las cuatro de Izipay de la tabla (nunca en logs). Ninguna dependencia nueva: `fetch` y `node:crypto`.

## 4. Reglas

1. **Firma primero.** Un aviso sin firma válida no se guarda ni se procesa: `401` y un registro con la ruta y la hora, sin el cuerpo.
2. **Idempotencia por transacción.** `pago_pasarela` tiene un único (`proveedor`, `transaccion_id`, `tipo`) (desde la 0041, único de los cobros por (`proveedor`, `transaccion_id`); ver sección 11). El mismo aviso dos veces (IPN y respaldo del navegador, o un reintento de Izipay) responde `200` y no hace nada más.
3. **Monto y moneda exactos.** El aviso aprobado se compara con el total del pedido en céntimos (S/ 289.80 = 28980) y moneda `PEN`. Si difiere, **no se confirma ni se devuelve solo**: queda como «pago a revisar» con aviso al `admin` (P5).
4. **Aprobado con la reserva vigente** → `confirmarPagoWeb`: ficha del cliente (regla 7), venta `canal = 'web'` en el local «Tienda web» (P9), una línea por SKU con el costo promedio del almacén de salida, la línea de envío si el envío es mayor que 0 (P11), un pago con medio `pasarela` (P8) y el número de transacción, salida de kardex del almacén del pedido, reserva `consumida`, uso del cupón `consumido`, comprobante `pendiente` (boleta B004 o factura F004), pedido `pagado` con `venta_id` y `pagado_en`. Encola el correo de confirmación (`correo.md`).
5. **Rechazado** → se guarda; el pedido **sigue en `esperando_pago`** hasta que venza: la clienta puede reintentar con otra tarjeta (P4). Si desiste, la tienda lo cancela con `pago_rechazado` (ya existe).
6. **Aprobado con el pedido `vencido` o `cancelado` por abandono** (pago tardío, `tienda.md` punto 9): igual que el chat. Se intenta reservar el mismo stock en el mismo almacén; si alcanza, se confirma (regla 4) y el cupón se respeta aunque ya no tenga usos libres (P7). Si no alcanza, **se devuelve todo por la pasarela** y el pedido queda `cancelado` con motivo `pago_tardio_sin_stock`, sin venta ni comprobante. **Si los datos del pedido ya se borraron** (`clientes.md` 14.8, C21), no se confirma ni se devuelve solo: queda «a revisar», sin correo.
7. **Ficha del cliente al pagar** (PW2 y `tienda.md` 6). Se busca por tipo y número de documento. Si no existe, se crea con el nombre, correo, teléfono, dirección y ubigeo (solo despacho), `canal_origen = 'web'` y `cliente_web_id`. Si existe, **se actualizan solo el teléfono, el correo y la dirección** cuando cambian, con una fila de historial por campo (`origen = 'web'`, el pedido, sin usuario); el nombre, la lista de precios y los consentimientos de marketing no cambian (P10).
8. **Pago doble.** Si llega un segundo cobro aprobado para un pedido ya `pagado` (otra transacción), se **devuelve completo por la pasarela** y se avisa al `admin` (P6).
9. **Devolución por la pasarela.** Se pide en la misma transacción que la nota de crédito o la cancelación, como fila `pago_pasarela` `tipo = 'devolucion'` en `pendiente`; el worker la manda a la pasarela con reintentos. Si falla tres veces, queda `fallida` con aviso al `admin`, que la hace a mano desde el panel de Izipay y la marca hecha con su número (P14). La nota de crédito nunca se borra.
10. **Nada sale.** Ni la API ni los logs guardan número de tarjeta, CVV, nombre del titular ni correo. De la tarjeta solo se guarda la marca y los 4 últimos dígitos (P8). Ninguna respuesta a la tienda trae costos ni almacén.

## 5. Casos de prueba

Datos de `pedido-web.md` sección 4 (SKU A, B, C, cupones y envío). Horas en Lima. **(int)** = integración; **(API)** = prueba de la ruta; el resto, funciones puras.

### 5.1 Pago

| N.º   | Caso                                                                                                                              | Resultado                                                                                                                                                                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PG-01 | `POST /v1/pedidos/PW-000001/pago` (PW-01, total 289.80) **(API)**                                                                 | La pasarela recibe 28980 céntimos, `PEN`, orden `PW-000001`; la tienda recibe `formToken` y llave pública. Si la tienda manda un monto, se ignora                                                                                          |
| PG-02 | Pedir el formulario de un pedido `vencido`, `cancelado` o `pagado` **(API)**                                                      | `409 pedido_vencido`, `409 pedido_cancelado`, `409 pedido_pagado`                                                                                                                                                                          |
| PG-03 | Aviso aprobado de 28980 `PEN` con firma válida, reserva vigente **(int)**                                                         | Pedido `pagado`; venta `web` en «Tienda web» con boleta B004-00000001 `pendiente`; pago `pasarela` 289.80 con la transacción; salida de kardex de 1 A y 1 B del almacén del pedido; reservas `consumidas`; correo de confirmación encolado |
| PG-04 | El mismo aviso otra vez, y luego el respaldo del navegador con la misma transacción **(int)**                                     | `200` las dos veces; una sola venta, un solo pago, un solo correo                                                                                                                                                                          |
| PG-05 | Aviso con un byte cambiado en el cuerpo, o con la firma de otra llave                                                             | `401`; nada guardado; el registro no contiene el cuerpo                                                                                                                                                                                    |
| PG-06 | Aviso rechazado (tarjeta sin fondos) **(int)**                                                                                    | `pago_pasarela` `rechazado`; el pedido sigue `esperando_pago` con su reserva; un segundo intento aprobado dentro de los 30 min lo paga                                                                                                     |
| PG-07 | Aviso aprobado de 28970 céntimos, o de 28980 en `USD`                                                                             | No se confirma ni se devuelve; queda «pago a revisar» y aviso al `admin`                                                                                                                                                                   |
| PG-08 | Reserva vencida a las 10:30:00; aviso aprobado a las 10:30:05; el stock sigue libre **(int)**                                     | Se reserva de nuevo en el mismo almacén y se confirma (PG-03)                                                                                                                                                                              |
| PG-09 | Igual, pero otra clienta compró el último A a las 10:30:02 **(int)**                                                              | Devolución de 28980 pedida a la pasarela; pedido `cancelado` con `pago_tardio_sin_stock`; sin venta ni comprobante; correo «No pudimos completar tu pedido»                                                                                |
| PG-10 | PW-05 (VERANO10) pagado tarde, cuando VERANO10 ya no tiene usos libres                                                            | Se confirma con el descuento que pagó (189.91); el uso se consume igual (P7)                                                                                                                                                               |
| PG-11 | Pedido cancelado por la tienda con `abandono` y un aviso aprobado después                                                         | Igual que PG-08 o PG-09                                                                                                                                                                                                                    |
| PG-12 | Segundo aviso aprobado, de otra transacción, para un pedido ya `pagado` **(int)**                                                 | Devolución completa de la segunda transacción; aviso al `admin`; la venta no cambia                                                                                                                                                        |
| PG-13 | Aviso aprobado y la tarea que vence reservas, a la vez **(int)**                                                                  | Termina en uno de los dos caminos válidos (pagado, o vencido y luego PG-08/PG-09); nunca venta sin reserva ni reserva sin pedido                                                                                                           |
| PG-14 | Aviso con el correo y el nombre del titular **(int)**                                                                             | `pago_pasarela` no los guarda; el registro del worker y de la API no los contiene                                                                                                                                                          |
| PG-16 | Aviso aprobado para un pedido `cancelado` por `cancelado_erp`, `recojo_vencido` o `pago_tardio_sin_stock` (ya cobrado y devuelto) | No se mueve dinero: queda «pago a revisar» con aviso al `admin`, que decide si lo devuelve (P18)                                                                                                                                           |
| PG-15 | `GET /v1/pedidos/PW-000001` tras PG-03 **(API)**                                                                                  | `{ estado: "pagado", comprobante: "B004-00000001" }`; sin cliente, costos ni almacén                                                                                                                                                       |

### 5.2 Comprobante y ficha

| N.º   | Caso                                                             | Resultado                                                                                                                                                       |
| ----- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CW-01 | PW-01 pagado (DNI, envío gratis por monto)                       | Boleta B004: A base 169.41 + IGV 30.49 = 199.90; B base 76.19 + IGV 13.71 = 89.90; **sin línea de envío** (envío 0.00); gravada 245.60, IGV 44.20, total 289.80 |
| CW-02 | PW-05 pagado (VERANO10, envío 10.00)                             | A con descuento 19.99: base 152.47 + IGV 27.44 = 179.91; línea de envío (servicio) base 8.47 + IGV 1.53 = 10.00; gravada 160.94, IGV 28.97, total 189.91        |
| CW-03 | PW-07 (ENVIOGRATIS) pagado                                       | Sin línea de envío (`cupones.md` P24); total 89.90                                                                                                              |
| CW-04 | Pedido con factura y RUC válido                                  | Factura F004 a nombre de la razón social del pedido                                                                                                             |
| CW-05 | Cada línea de la venta                                           | Guarda el costo promedio del almacén de salida al momento del pago                                                                                              |
| CW-06 | DNI sin ficha **(int)**                                          | Ficha nueva con canal `web`, `cliente_web_id`, correo, teléfono y la dirección del despacho; sin historial                                                      |
| CW-07 | DNI con ficha de caja, otro teléfono y el mismo correo **(int)** | Cambia solo el teléfono; una fila de historial (anterior, nuevo, `web`, el pedido, sin usuario); auditoría; el nombre no cambia aunque llegue escrito distinto  |
| CW-08 | DNI con ficha, todo igual **(int)**                              | Sin historial ni auditoría                                                                                                                                      |
| CW-09 | Recojo en tienda                                                 | La dirección de la ficha no cambia (el recojo no trae dirección)                                                                                                |
| CW-10 | No hay local «Tienda web» activo con serie                       | El pago no se confirma: queda «pago a revisar» con aviso (no se pierde el cobro)                                                                                |

### 5.3 Despacho y recojo

| N.º   | Caso                                                                                     | Resultado                                                                                                                                                                                                                                          |
| ----- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DW-01 | Pedido pagado que sale del central                                                       | Aviso «1 pedido web por despachar» a `operaciones`; operaciones lo despacha con courier o motorizado y guía; estado `despachado`; correo de despacho                                                                                               |
| DW-02 | Pedido pagado que sale de TDA1 **(int)**                                                 | Aviso a la encargada y vendedoras de TDA1; la vendedora de TDA1 lo despacha (`pedidos.despachar_tienda`); la encargada de TDA2 y `operaciones` reciben «no autorizado»                                                                             |
| DW-03 | Hoja de despacho del pedido web                                                          | La misma hoja A4 del chat, con número `PW-`, comprobante, dirección y ubigeo; sin costos                                                                                                                                                           |
| DW-04 | Recojo en TDA2 pagado el lunes 14/12 a las 15:00                                         | Correo «Tu pedido está listo para recoger»; aviso a TDA2; la encargada o vendedora de TDA2 lo entrega (estado `despachado`, como el chat)                                                                                                          |
| DW-05 | Ese recojo sin retirar                                                                   | Recordatorio por correo el **sábado 19/12 a las 10:00** (día 5)                                                                                                                                                                                    |
| DW-06 | Sigue sin retirar **(int)**                                                              | El **lunes 21/12 a las 22:00** (día 7) la tarea del worker lo cancela: nota de crédito motivo 01 por el total, stock de vuelta al almacén de TDA2 al costo de la venta, devolución por la pasarela, motivo `recojo_vencido`, correo de cancelación |
| DW-07 | Entregado el lunes 21/12 a las 21:59                                                     | No se cancela                                                                                                                                                                                                                                      |
| DW-08 | `admin` o `gerente` cancela un pedido web pagado que no salió, con motivo **(int)**      | Nota de crédito 01, stock de vuelta, devolución por la pasarela pedida, motivo `cancelado_erp`; la encargada recibe «no autorizado»                                                                                                                |
| DW-09 | La pasarela falla al devolver tres veces                                                 | Devolución `fallida`, aviso al `admin`; el admin la marca hecha a mano con su número; la nota de crédito no cambia                                                                                                                                 |
| DW-10 | Un pedido `despachado`                                                                   | No se cancela por aquí: se devuelve en tienda (DW-11)                                                                                                                                                                                              |
| DW-11 | Devolución en TDA1 de 1 B de un pedido web despachado (como la B2d-2 del chat) **(int)** | Nota de crédito 07 por 89.90, stock a TDA1; reembolso **por la pasarela** a la tarjeta (devolución parcial de 8990 céntimos) o como saldo de nota, a elección de la clienta (P15)                                                                  |
| DW-12 | `contador` y `compras` abren el despacho                                                 | «No autorizado» en el servidor                                                                                                                                                                                                                     |

## 6. Permisos (**revisión manual**)

- **Nuevo `pedidos.despachar_tienda`** (`tienda.md` 11b, ya aprobado): `admin` (todos), `encargada` (L), `vendedora` (L). Solo pedidos web que salen del almacén de su tienda.
- `pedidos.despachar` (central): `admin`, `operaciones`, sin cambio. `pedidos.entregar_recojo`: sin cambio.
- `pedidos.cancelar_pagado` vale también para el pedido web (`admin`, `gerente`; P13).
- «Pago a revisar» y «devolución fallida»: los ve y resuelve el `admin` (acción nueva `pagos_web.resolver`, solo `admin`).
- La pasarela y la tienda no tienen usuario: el aviso entra por la firma; el formulario y el estado, por el token de servicio.

## 7. Migración 0040 (borrador; **revisión manual**)

Una sola migración para la ola 5, genérica para cualquier pasarela (P16):

- **`local.canal_virtual`** (`chat` | `web`, nulo en tiendas y almacenes; obligatorio si `tipo = 'virtual'`; único entre locales activos). El local `VIRTUAL` existente queda `chat`. El seed demo crea «Tienda web» (`WEB`, establecimiento 0004, series B004, F004 y sus notas 07). En producción se registra con el contador.
- **`venta.canal`** admite `web` (sin turno ni caja, como el chat).
- **`venta_pago.medio_pago`** admite `pasarela` (con número de operación = transacción; no entra al arqueo).
- **`pago_pasarela`:** `id`, `proveedor` (`simulador` | `izipay`), `pedido_web_id`, `tipo` (`cobro` | `devolucion`), `transaccion_id`, `estado` (`aprobado` | `rechazado` | `pendiente` | `enviada` | `fallida` | `hecha_a_mano`), `monto` (`numeric(14,2)`), `moneda`, `marca_tarjeta`, `ultimos_digitos` (4), `resultado` (`pagado` | `repetido` | `tardio_sin_stock` | `a_revisar` | `doble` | `rechazado`), `recibido_en`, `procesado_en`, `intentos`, `ultimo_error` (sin datos personales), `resuelto_por`, `created_at`, `updated_at`. Único (`proveedor`, `transaccion_id`, `tipo`). La 0041 cambia el único y agrega `devolucion_id`, `resuelto_en` y `motivo_resolucion` (sección 11, 2026-12-12).
- **`pedido_web`:** `pagado_en`, `courier`, `guia_courier`, `despachado_por`, `despachado_en`, `recordatorio_recojo_en`, `cancelado_por` (usuario; nulo si fue automático), `devolucion_id`; motivos de cancelación nuevos `pago_tardio_sin_stock`, `recojo_vencido`, `cancelado_erp`; checks como los del chat (despachado con quién y cuándo).
- **`cliente.cliente_web_id`** (`tienda.md` 6) y **`cliente_contacto_historial.pedido_web_id`**.
- **`correo`** (ver `correo.md` sección 6).
- **Permisos de `aspire_api`:** `INSERT` por columna y `SELECT` de `id`, `estado` y `resultado` en `pago_pasarela`; `SELECT` de `estado` y `venta_id` en `pedido_web` y del número del comprobante. Nada sobre `venta`, kardex, `cliente` ni `correo`. `rol-api.integracion.test.ts` fija la lista.

## 8. Contrato con la tienda (`packages/contratos`; **revisión manual**; Aspire-Shop corre `pnpm contrato:sincronizar`)

1. `POST /v1/pedidos/{id}/pago` → `{ form_token, llave_publica, monto: "289.80" }`.
2. `POST /v1/pedidos/{id}/pago/confirmar` con la respuesta firmada del navegador → `{ estado }`.
3. `GET /v1/pedidos/{id}` → `{ numero, estado, comprobante?, despacho?: { courier, guia } }`.
4. Errores nuevos: `pedido_vencido`, `pedido_cancelado`, `firma_invalida`.
5. `POST /v1/pasarela/aviso` no es de la tienda: es la única ruta de `apps/api` abierta a internet (Caddy la publica sola; el resto sigue solo para la red de la tienda). Límite de solicitudes propio.

## 9. Propuestas para Andrés (se responden en «Revisión»)

1. **P1. El aviso de pago de Izipay llega directo al ERP** (ruta pública de `apps/api`, solo esa), y la tienda reenvía la respuesta del navegador como respaldo. **Propuesta: sí.** Así el ERP verifica la firma él mismo y no depende de que la tienda esté arriba.
2. **P2. La API solo guarda el aviso verificado; el worker crea la venta.** **Propuesta: sí.** El rol de la API sigue sin tocar ventas, kardex ni clientes (Ley 29733). La clienta ve «Procesando pago» unos segundos.
3. **P3. El formulario de pago lo pide el ERP por el total del pedido.** **Propuesta: sí.** La tienda nunca decide el monto ni tiene las llaves privadas de Izipay.
4. **P4. Un pago rechazado no cancela el pedido**: la clienta reintenta dentro de los 30 min. **Propuesta: sí.**
5. **P5. Pago con monto o moneda distinta: no se confirma ni se devuelve solo**; lo revisa el `admin`. **Propuesta: sí** (no debería pasar nunca; si pasa, que lo mire una persona antes de mover dinero).
6. **P6. Pago doble: el segundo se devuelve solo** y se avisa. **Propuesta: sí.**
7. **P7. Pago tardío con cupón agotado: se respeta el cupón.** Ejemplo: VERANO10 tenía 1 uso; la clienta pagó 189.91 a las 10:30:05, pero a las 10:30:02 otra persona usó el último. **Propuesta: se confirma con el descuento que pagó** y el cupón queda con un uso de más (se ve en sus usos). La otra opción es devolverle todo, que se siente peor por S/ 19.99.
8. **P8. Medio de pago `pasarela`** en la venta, fuera del arqueo de caja, y de la tarjeta **solo la marca y los 4 últimos dígitos** (para atender a la clienta y conciliar con Izipay). **Propuesta: sí.**
9. **P9. Local virtual «Tienda web»** con su serie B004 y F004, distinguido del de chat con la columna `canal_virtual`. **Propuesta: sí** (es lo aprobado en el punto 28; la columna evita que el código confunda los dos locales virtuales).
10. **P10. Qué cambia la web en una ficha que ya existe:** teléfono, correo y dirección (solo si es despacho), con historial. **El nombre no** (cualquiera puede escribir un DNI ajeno con otro nombre), ni la lista de precios ni los consentimientos de marketing. **Propuesta: sí.**
11. **P11. Línea de envío solo si el envío es mayor que 0** (gratis por monto, por cupón o recojo: sin línea). **Propuesta: sí**, igual que P24 de cupones.
12. **P12. Plazos del recojo:** recordatorio el **día 5 a las 10:00** y cancelación automática el **día 7 a las 22:00** (después del cierre de las tiendas), contando días calendario desde el pago. Ejemplo: pagado el lunes 14 → recordatorio el sábado 19 a las 10:00 → se cancela el lunes 21 a las 22:00. **Propuesta: sí**, automático por el worker, sin que nadie lo apruebe.
13. **P13. Cancelar un pedido web pagado que no salió:** `admin` y `gerente`, como el chat, con la devolución por la pasarela automática. **Propuesta: sí.**
14. **P14. Si la pasarela no devuelve tras 3 intentos**, el `admin` la hace en el panel de Izipay y la marca hecha con su número. **Propuesta: sí.**
15. **P15. Devolución en tienda de algo comprado en la web:** la clienta elige **reembolso a su tarjeta por la pasarela** o **saldo de nota** (como en caja). **Propuesta: sí.** Si Izipay no permite devoluciones parciales, se usa el saldo de nota o efectivo, y se vuelve a preguntar.
16. **P16. Una sola migración (0040) genérica**, sin columnas propias de Izipay; lo propio de Izipay va en su adaptador. **Propuesta: sí.** La fila de migraciones no corre (la ola 6 sigue con 0041 y 0042).
17. **P17. Qué datos de la clienta van a Izipay:** solo el **correo** (Izipay lo usa para su constancia y antifraude), no el documento, el teléfono ni la dirección. **Propuesta: sí** (Ley 29733: lo mínimo). Si Izipay exige más para 3-D Secure, se vuelve a preguntar.

## 10. Entregas

| Entrega | Qué                                                                                                                                                                                | Modelo                 | Migración    |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------ |
| 5.0     | Esta spec y `correo.md`                                                                                                                                                            | Opus                   | —            |
| 5.1a    | Reglas puras con TDD: céntimos, verificación de firma del simulador, qué hacer con cada aviso (sección 5.1), plazos del recojo; `packages/pasarela` con la interfaz y el simulador | Opus                   | —            |
| 5.1b    | Migración 0040, `confirmarPagoWeb` (venta, comprobante, ficha), pago tardío, pago doble, devoluciones y tarea del worker; seed «Tienda web»                                        | Opus                   | 0040         |
| 5.1c    | Rutas `/pago`, `/pago/confirmar`, `/pasarela/aviso` y `GET /v1/pedidos/{id}`; contrato                                                                                             | Opus                   | —            |
| 5.2a    | Despacho desde tienda (`pedidos.despachar_tienda`), recojo día 5 y 7, cancelar pagado web, devolución en tienda por la pasarela                                                    | Opus                   | —            |
| 5.2b    | Pantallas: acciones del detalle del pedido web, avisos, hoja de despacho, «Pagos web» para conciliar                                                                               | Sonnet (revisión Opus) | —            |
| 5.3     | Correo (`correo.md`)                                                                                                                                                               | Sonnet (revisión Opus) | (en la 0040) |
| 5.1d    | Adaptador Izipay con las credenciales de prueba (carril local)                                                                                                                     | Opus                   | —            |

Orden: 5.1a y 5.3 (paquete y plantillas) en paralelo → 5.1b (única migración) → 5.1c y 5.2a en paralelo → 5.2b. La 5.1d espera la documentación y las credenciales.

## 11. Revisión

- 2026-12-12: borrador con casos PG-01 a PG-15, CW-01 a CW-10, DW-01 a DW-12 y propuestas P1 a P17, para aprobar.
- 2026-12-12: Andrés pasa la guía del formulario incrustado de Izipay (REST V4). Sección 3 ajustada a ella (llaves, `CreatePayment`, firma del IPN con la contraseña y del navegador con la clave HMAC) y propuesta P17. Se usa «Izipay online» (formulario incrustado) en la web; el link de pago queda como posible extra para el chat.
- 2026-12-12: **Andrés aprueba** los casos y las propuestas P1 a P17 tal cual.
- 2026-12-12 (entrega 5.1a): **Andrés decide** el caso PG-16 (P18): un cobro aprobado que llega para un pedido ya cancelado y devuelto **no se devuelve solo**; queda «pago a revisar» para el `admin`.
- 2026-12-12: Andrés acepta la ADR 0021 (venta web sin usuario), extendida a la cancelación automática del recojo.
- 2026-12-12 (migración 0040, base de DW-11 y P15): una devolución en tienda de una venta web, con su usuario, admite el reembolso por la `pasarela` aunque el motivo sea un cambio (la clienta elige pasarela o saldo de nota); el monto es el total devuelto (89.90 en DW-11, devolución parcial de 8990 céntimos del cobro) y `reembolso_numero_operacion` es la transacción del cobro. La pasarela nunca sale de un turno (`CHECK devolucion_pasarela_sin_turno`), así que el cierre y el arqueo no la cuentan; en una venta que no es web sigue rechazada (trigger `devolucion_validar`). El servicio y la pantalla quedan para la 5.2a y la 5.2b.
- 2026-12-12 (entrega 5.1c, rutas de la API; decidido al implementar):
  - **`POST /v1/pedidos/{id}/pago` no lleva cuerpo**: lo que mande la tienda no se lee (PG-01). Responde `{ form_token, llave_publica, monto }` con el total guardado. Un pedido `esperando_pago` cuya reserva ya llegó a `vence_en` responde `409 pedido_vencido` aunque la tarea aún no lo haya marcado (mismo límite exacto que cancelar); `despachado` responde `pedido_pagado`. Si la pasarela no responde: `502 error_interno` y el registro lleva solo el código del error. Límite: 20 por minuto y token.
  - **Pendiente de permisos (para decidir, sin migración en esta entrega):** la 0040 no le da a `aspire_api` `SELECT` de `pedido_web.total` ni de `pedido_web.correo`, así que el formulario **aún no funciona contra la base** (responde 500 «permiso denegado»; el estado, PG-02, sí). Opciones: (a) una función `SECURITY DEFINER` estrecha, p. ej. `erp.pedido_web_para_pago(numero)` que devuelva solo `estado`, `vence_en`, `total` y `correo` de un pedido `esperando_pago` vigente, con `EXECUTE` solo para `aspire_api` (no abre la tabla; recomendada); (b) `GRANT SELECT (total, correo)` por columna (más simple, pero la API podría leer el correo de cualquier pedido); (c) que la tienda mande el correo en el cuerpo (la tienda ya lo tiene) y dar solo `SELECT (total)`. Cualquiera necesita una migración nueva (la fila de migraciones: la ola 6 usa 0041 y 0042) y actualizar `rol-api.integracion.test.ts`.
  - **`despacho` de `GET /v1/pedidos/{id}`** está en el contrato pero no se envía: `aspire_api` tampoco lee `courier` ni `guia_courier`. Se resuelve junto con lo anterior (o en la 5.2a).
  - **`POST /v1/pedidos/{id}/pago/confirmar`** recibe los campos `kr-*` del navegador en JSON (esquema estricto: un campo de más, como un monto, es 422). Firma inválida → `422 firma_invalida`; una respuesta firmada de otro pedido → `422 solicitud_invalida`; en ambos casos no se guarda nada. Responde `{ estado }`: `pagado` si el pedido ya está pagado o despachado, `procesando` si el aviso fue aprobado (lo confirma el worker en segundos), `rechazado` si no. Límite: 30 por minuto y token.
  - **`POST /v1/pasarela/aviso`** (sin token) acepta `x-www-form-urlencoded` y JSON; solo lee `kr-answer`, `kr-hash`, `kr-hash-algorithm`, `kr-hash-key` y `kr-answer-type`. Firma inválida → `401 firma_invalida`. Guardado o repetido → `200 { estado: "recibido" }`. Un aviso firmado de un pedido que no existe → `404` (nada se guarda; la pasarela lo marca fallido en su panel y avisa). Un aviso firmado que no se puede leer → `422` y el registro dice solo `AvisoIlegible`. Cuerpo máximo 64 KB (también en `/confirmar`). Límite: 60 por minuto **por IP de origen**, la última de `X-Forwarded-For` (la que pone Caddy). El registro de toda solicitud lleva solo id, método, ruta, estado, duración y token: nunca el cuerpo (PG-05, PG-14).
  - La ruta del aviso se registra **antes** de `/v1` en Hono para que el token de servicio no la alcance; una prueba lo fija.
  - **`GET /v1/pedidos/{id}`** responde `{ numero, estado, comprobante? }` con el comprobante como `B004-00000001` (serie y 8 dígitos). Límite: 120 por minuto y token (la tienda consulta mientras muestra «Procesando pago»).
  - `apps/api` lee la pasarela de `PASARELA` como el worker (simulador por defecto) y falla al arrancar si su configuración no sirve.
  - Despliegue: Caddy publica solo `/v1/pasarela/aviso`; `Aspire-Shop` corre `pnpm contrato:sincronizar` (`roadmap-tienda.md`, Despliegue).
- 2026-12-12: **Andrés aprueba (al fusionar el PR 186):** si la venta no se puede armar al confirmar el pago (cliente desactivado, factura inválida, línea bajo costo sin aprobación, líneas que no cuadran), el cobro queda «a revisar» para el admin sin venta ni devolución; el correo de recojo usa por ahora un horario genérico y avisa que la devolución por la pasarela tarda hasta 15 días.
- 2026-12-12 (entrega 5.2a, **agregado al implementar**; `core/tienda/servicio-despacho-web.ts`, `servicio-avisos-web.ts` y la devolución del POS):
  - **Quién despacha (DW-01, DW-02):** si el almacén de salida es de una tienda se pide `pedidos.despachar_tienda` con el local de ese almacén; si es del central, `pedidos.despachar`. Así `operaciones` no despacha lo de una tienda ni la encargada lo del central. El recojo pide `pedidos.entregar_recojo` con el local de recojo. Despachar o entregar no mueve el kardex.
  - **Correo de despacho:** lleva courier, guía y el plazo de la zona del ubigeo según el tarifario del día del despacho; si la zona ya no tiene tarifa, dice «El plazo de tu zona de envío» (no se inventa un plazo).
  - **Recojo (P12):** una tarea del worker cada minuto (`pedidos_web_recojos`) primero cancela los vencidos (día 7, 22:00) y después manda el recordatorio (día 5, 10:00; una sola vez con `recordatorio_recojo_en`; no sale si ya se entregó ni si ya venció). Si la clienta llega después de las 22:00 y la tarea aún no corrió, la tienda todavía puede entregarlo (el pedido sigue `pagado`).
  - **Cancelación (DW-06, DW-08):** nota de crédito 01 con la serie 07 del local «Tienda web» (como el chat con su local virtual); el envío se devuelve entero porque el pedido no salió; el uso del cupón no vuelve (`cupones.md`, P14: una devolución no devuelve el uso). La devolución por la pasarela es la transacción del cobro, por el total. El motivo escrito de la cancelación manual queda en la auditoría (el pedido guarda `cancelado_erp`).
  - **DW-11 y P15:** en la caja, una venta web se reembolsa por la `pasarela` (también en un cambio) o queda como saldo de nota; nunca en efectivo, Yape ni otro medio (`MEDIO_REEMBOLSO_INVALIDO`). El número de operación es la transacción del cobro (lo pone el servidor) y la fila `pago_pasarela` de devolución nace `pendiente` por lo devuelto (89.90 → 8990 céntimos). El saldo de nota de una venta web vale en cualquier tienda, como el del chat. **Pendiente de decidir:** `pago_pasarela` admite una sola devolución por transacción (único `proveedor`, `transaccion_id`, `tipo`, migración 0040), así que una **segunda** devolución por la pasarela de la misma venta se rechaza con `REEMBOLSO_PASARELA_REPETIDO` y queda como saldo de nota. Permitir varias pide una migración (por ejemplo, un id propio de la devolución en el único).
  - **Avisos (lectura para la 5.2b):** «pedidos web por despachar» por almacén de salida o local de recojo, solo lo que cada quien puede atender; «pago a revisar» cuenta los cobros `a_revisar` que aún no tienen una devolución pedida, y «devolución fallida» las `fallida`; los dos solo para `pagos_web.resolver`. **Pendiente para la 5.2b:** un cobro «a revisar» que el admin decide **no** devolver no tiene cómo marcarse resuelto (el `CHECK` de la 0040 no admite `resuelto_por` en un cobro).
  - Se retira `estadoRecojo` de `core/envios` (vencía a las 00:00 del día 8; `envios.md` 4.6 queda reemplazada por P12).
- 2026-12-12: **Andrés aprueba la 0041 con los tres ajustes** (migración `0041_ajustes_pago_web.sql`; la fila de migraciones corre una posición: la ola 6 usa 0042 y 0043, `roadmap-maestro.md` sección 4). Resuelve los dos «Pendiente» de la 5.1c y de la 5.2a:
  1. **Lectura estrecha del pedido para la API** (opción (a) de la 5.1c). Dos funciones `SECURITY DEFINER` (dueño `aspire_migrator`, `search_path = pg_catalog, pg_temp`, `EXECUTE` solo para `aspire_api`, revocado a `PUBLIC`): `erp.pedido_web_para_pago(numero)` devuelve el `estado` y el `vence_en` del pedido, y su `total` y `correo` **solo si espera el pago con la reserva vigente** (si no, nulos); `erp.pedido_web_despacho(numero)` devuelve `courier` y `guia` solo de un pedido `despachado` a domicilio. Sin `GRANT SELECT` por columna: la API sigue sin leer `pedido_web.correo`, `total`, `courier` ni `guia_courier` (`rol-api.integracion.test.ts` lo fija, con las dos funciones como lo único que ejecuta además de `existencia_cuadra` de la 0018, que no le sirve sin el kardex). `pedidoParaPago` y `estadoPedidoWeb` las usan; si la base ya dio el pedido por vencido (su reloj pasó `vence_en`) el formulario responde `409 pedido_vencido`. `GET /v1/pedidos/{id}` envía `despacho: { courier, guia }` cuando el pedido salió a domicilio (un recojo no lo lleva). PG-01 y PG-15 se prueban de punta a punta contra la base con el rol `aspire_api` (`apps/api/src/pago.integracion.test.ts`).
  2. **Varias devoluciones parciales por la pasarela de una misma venta web.** El único pasa a ser **de los cobros** (`pago_pasarela_cobro_unico`, parcial con `tipo = 'cobro'`); cada devolución por la pasarela guarda su **devolución de origen** (`devolucion_id`, la nota de crédito de DW-11, DW-06 o DW-08) y es única por ella; la devolución completa sin venta (pago doble, pago tardío sin stock) es una sola por cobro. El trigger `pago_pasarela_devolucion_tope` **bloquea el cobro** (`FOR UPDATE`) y rechaza la devolución si la suma de lo devuelto del cobro (en cualquier estado: pendiente, enviada, fallida o hecha a mano) pasaría lo cobrado, y exige que la devolución de origen sea por la pasarela, por el mismo monto y con la transacción del cobro. La caja lo comprueba antes (`REEMBOLSO_PASARELA_EXCEDE_COBRO`, la devolución queda como saldo de nota) y traduce el rechazo de la base si otra devolución le ganó el candado. Se retira `REEMBOLSO_PASARELA_REPETIDO`; «Reembolso por la pasarela» se ofrece mientras quede algo por devolver del cobro. Casos (int, `despacho-web.integracion.test.ts`): 1 B (89.90) y luego 1 A (199.90) de PW-01 por la pasarela → dos filas, suma 289.80; una tercera que pase el total → rechazada; una devolución completa abierta y una devolución en tienda a la vez → la segunda espera el candado y se rechaza, sin nota ni reingreso. Las devoluciones de la 0040 se enlazan con su nota al migrar (misma transacción y monto).
  3. **Cerrar un «pago a revisar» sin devolver.** `resolverPagoARevisar` (`pagos_web.resolver`, solo `admin`) marca resuelto un cobro `a_revisar` sin devolución pedida, con **motivo obligatorio** (1 a 300 caracteres; por ejemplo «lo devolví en el panel de Izipay» o «era un cobro válido conciliado a mano»; sin datos personales). Guarda `resuelto_por`, `resuelto_en` y `motivo_resolucion`, con auditoría; el cobro (monto, transacción, resultado) no cambia y no se mueve dinero. El aviso «pago a revisar» deja de contarlo. Los CHECK `pago_pasarela_estado_segun_tipo` y `pago_pasarela_hecha_a_mano` se ajustan (en un cobro, `resuelto_por` solo si es `a_revisar`) y `pago_pasarela_resolucion_completa` exige quién con cuándo y, en el cobro, el motivo. La devolución hecha a mano (P14) también guarda `resuelto_en`. La pantalla queda para la 5.2b.
  - **Lectura para la pantalla de la 5.2b:** `pendientesPagosWeb(actor)` (`core/tienda/servicio-avisos-web.ts`, solo `pagos_web.resolver`, verificado en el servidor) lista los cobros «a revisar» sin resolver (la misma condición que cuenta el aviso) y las devoluciones `fallida`, los más antiguos primero: número del pedido, monto, moneda, transacción, fecha (aviso recibido o último intento fallido) y motivo o resultado (el código corto de `ultimo_error`). Sin datos personales ni de tarjeta (ni marca ni dígitos).
- 2026-12-24 (**aprobado por Andrés** con el plan de despliegue): **`PASARELA=ninguna`** para el piloto, que sale antes que la tienda web. El worker arranca en producción sin credenciales de Izipay: no procesa avisos ni pide devoluciones, y lo pendiente se queda como está en la base. Se pide a mano (sin `PASARELA` sigue el simulador, prohibido en producción) y la API de la tienda no arranca con ella.

## 12. Cobro a revisar: que la clienta se entere

**Estado:** **aprobada por Andrés el 2026-12-29** (casos RV-01 a RV-26 y propuestas RV-P1 a RV-P7; en RV-P2, la opción (b): el correo no promete plazo). El mismo día aprobó el cambio de orden de la regla 8, con RV-27 y RV-28 (12.10).
**Origen:** `Aspire-Shop/docs/pendientes-erp.md`, «Puntos en la web», punto 4.
**Terminado cuando:** una clienta con un cobro «a revisar» recibe un correo al quedar en revisión y otro al resolverse, la web le muestra lo mismo aunque haya cerrado la página, y no puede pagar otra vez mientras tanto.

### 12.1 El problema

Un cobro queda «a revisar» cuando la pasarela cobró pero el ERP no puede armar la venta: otro monto o moneda (P5), el pedido ya estaba cancelado (P18), los puntos del canje ya se usaron (PP-11), el cliente está desactivado o falta la serie (CW-10). Hoy:

1. **La clienta no recibe ningún correo**, ni al quedar en revisión ni cuando el `admin` lo resuelve.
2. **La tienda no lo sabe.** `GET /v1/pedidos/{id}` sigue respondiendo `esperando_pago` o `vencido`. La web muestra «Tu pago está en revisión» solo si alcanzó a reenviar la respuesta del navegador y pasaron 45 segundos: lo deduce por el tiempo. Si la clienta cerró la página antes, ve «Tu pedido espera el pago» o «La reserva venció».
3. **La web nunca sabe cómo terminó**: lo que deduce como «en revisión» se queda así aunque el dinero ya se haya devuelto.
4. **Se puede cobrar dos veces.** `POST /v1/pedidos/{id}/pago` solo mira el estado del pedido. Con un cobro aprobado sin confirmar y la reserva vigente, entrega otro formulario. La tienda lo evita solo si ella misma reenvió el primer pago.

**Ejemplo.** Rosa paga S/ 289.80 por PW-000001 a las 10:05 y cierra la página. El ERP no puede armar la venta. A las 10:10 vuelve, lee «Tu pedido espera el pago», paga otra vez y tiene dos cargos en su tarjeta.

**Qué registra y qué decisión ayuda a tomar (ADR 0018).** Registra cómo terminó cada cobro en revisión, con una lista fija en vez de solo texto libre. Ayuda a ver cuántos cobros caen en revisión, por qué y cuánto se tarda en resolverlos: si uno de los motivos se repite, se corrige la causa.

### 12.2 Reglas

1. **Bloqueo del segundo cobro.** Si hay un cobro aprobado cuyo dinero sigue con nosotros, `POST /v1/pedidos/{id}/pago` responde `409 pago_recibido` y no pide formulario. Son tres casos: recibido y aún sin procesar por el worker, «a revisar» sin resolver, y resuelto como `atendido`. No bloquean un cobro rechazado (P4) ni uno `devuelto`. Un pedido ya `pagado` o `despachado` sigue respondiendo `pedido_pagado`. La regla vive en el ERP; la tienda conserva la suya.
2. **Límite conocido.** Un formulario que ya estaba abierto en otra pestaña no se puede retirar. Si se paga, sigue la regla de siempre (sección 4): puede confirmar el pedido, y el primer cobro sigue «a revisar» para devolverlo.
3. **Correo al quedar en revisión** (`pago_en_revision`), en la misma transacción que marca el cobro «a revisar». Uno por **cobro**, no por pedido: dos cobros en revisión son dos correos.
4. **Resolver pide un resultado**, además del motivo interno que ya existe:
   - **`devuelto`**: el `admin` devolvió el dinero en el panel de la pasarela. Pide el **número de la devolución** (obligatorio, hasta 60 caracteres).
   - **`atendido`**: no se devuelve porque se arregló con la clienta de otra forma (por ejemplo, se le entregó su pedido con una venta hecha a mano).
5. **Correo al resolver** (`pago_resuelto`), en la misma transacción. Con `devuelto` dice el monto y que puede tardar hasta 15 días en verse (`DIAS_DEVOLUCION_PASARELA`). Con `atendido` dice que el pago quedó atendido y que responda al correo si tiene dudas.
6. **Qué dicen los correos.** Nombre, número de pedido, el monto **cobrado** (del cobro, no el total del pedido) y, en el primero, «no pagues otra vez» y «te avisaremos por este correo», sin prometer un plazo (RV-P2). **Nunca** la causa interna, el motivo que escribió el `admin`, el número de transacción ni datos de la tarjeta.
7. **El correo no frena la operación.** Si el pedido ya no tiene un correo válido (datos anonimizados, `clientes.md` §14: queda «—»), no se encola nada y el cobro se cierra igual.
8. **La API dice qué pasa con el pago.** `GET /v1/pedidos/{id}` agrega `pago`, opcional, con `estado`:

   | `pago.estado` | Cuándo                                             |
   | ------------- | -------------------------------------------------- |
   | `procesando`  | Hay un cobro aprobado que el worker aún no procesa |
   | `en_revision` | Hay un cobro «a revisar» sin resolver              |
   | `atendido`    | Hay un cobro resuelto como `atendido`              |
   | `devuelto`    | Hay un cobro resuelto como `devuelto`              |

   Con varios cobros gana el primero de la tabla que se cumpla, sin importar cuál se resolvió después. Así la API nunca dice `devuelto` mientras el pago siga bloqueado (regla 1). Sin nada de esto, `pago` no viaja. No lleva monto, motivo ni transacción (PG-15).

9. **El `estado` del pedido no cambia.** Un cobro en revisión no alarga la reserva ni evita que el pedido venza: vence a su hora y el stock se libera, como hoy.
10. **Nada mueve dinero ni crea ventas.** El ERP no devuelve solo un cobro «a revisar» (P5 y P18 siguen igual).
11. **El cierre es definitivo**, como hoy: un cobro resuelto no se vuelve a abrir (`COBRO_YA_RESUELTO`).

### 12.3 Casos de prueba

PW-000001 es de Rosa: total S/ 289.80, creado a las 10:00, reserva hasta las 10:30. **(int)** = integración; **(API)** = prueba de la ruta; el resto, funciones puras.

**Segundo cobro**

| N.º   | Caso                                                                                                        | Resultado                                                                         |
| ----- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| RV-01 | Aviso aprobado a las 10:05, aún sin procesar; a las 10:05:01 se pide el formulario **(API)**                | `409 pago_recibido`; no se llama a la pasarela                                    |
| RV-02 | El cobro quedó «a revisar»; a las 10:10 se pide el formulario **(API)**                                     | `409 pago_recibido`; no se llama a la pasarela                                    |
| RV-03 | El cobro fue rechazado; a las 10:10 se pide el formulario **(API)**                                         | Entrega el formulario por 28980 céntimos (P4, sin cambio)                         |
| RV-04 | Cobro «a revisar» resuelto como `devuelto` a las 10:20; a las 10:25 se pide el formulario **(API)**         | Entrega el formulario: la reserva sigue vigente y ya no hay dinero retenido       |
| RV-05 | Cobro «a revisar» y pedido ya `vencido` **(API)**                                                           | `409 pago_recibido`, no `pedido_vencido`: lo que importa es que no pague otra vez |
| RV-06 | Cobro resuelto como `atendido` a las 10:20; a las 10:25 se pide el formulario **(API)**                     | `409 pago_recibido`: su dinero no se devolvió                                     |
| RV-07 | Un formulario abierto en otra pestaña se paga con el primer cobro (de 28970 céntimos) «a revisar» **(int)** | El segundo cobro, de 28980, confirma el pedido; el primero sigue «a revisar»      |

**Correos**

| N.º   | Caso                                                                        | Resultado                                                                                                                                             |
| ----- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| RV-08 | Aviso aprobado de 28970 céntimos **(int)**                                  | Cobro «a revisar» y una fila `pago_en_revision` `pendiente` con el correo del pedido, en la misma transacción                                         |
| RV-09 | El mismo aviso llega otra vez **(int)**                                     | Un solo correo                                                                                                                                        |
| RV-10 | La venta no se puede armar (cliente desactivado) **(int)**                  | Se deshace la venta, el cobro queda «a revisar» y el correo sale; no hay correo `pedido_confirmado`                                                   |
| RV-11 | Segundo cobro «a revisar» del mismo pedido, otra transacción **(int)**      | Un segundo `pago_en_revision`, con su propio monto                                                                                                    |
| RV-12 | Texto del correo de RV-08                                                   | Dice «Rosa», «PW-000001», «S/ 289.70» y «no pagues otra vez»; no dice 289.80, ni la causa, ni la transacción, ni la tarjeta, ni un plazo de respuesta |
| RV-13 | Cobro de 28980 en `USD`                                                     | El correo dice «USD 289.80», nunca «S/»                                                                                                               |
| RV-14 | Resuelto como `devuelto`, operación 123456 **(int)**                        | Una fila `pago_resuelto`; el texto dice que se devolvieron S/ 289.70 y «hasta 15 días»; no lleva el motivo interno                                    |
| RV-15 | Resuelto como `atendido` **(int)**                                          | Una fila `pago_resuelto`; el texto no dice que se devolvió dinero                                                                                     |
| RV-16 | Cobro nuevo de un pedido cancelado cuyos datos ya se anonimizaron **(int)** | Queda «a revisar», sin correo y sin error; se puede resolver igual                                                                                    |

**Resolver**

| N.º   | Caso                                                               | Resultado                                                                        |
| ----- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| RV-17 | `devuelto` sin número de devolución, o con 61 caracteres           | `OPERACION_INVALIDA`; el cobro sigue abierto y no sale correo                    |
| RV-18 | Sin resultado, o con uno fuera de la lista                         | Rechazado por validación; nada cambia                                            |
| RV-19 | `gerente`, `encargada` u `operaciones` intentan resolver **(int)** | «No autorizado» en el servidor (sin cambio)                                      |
| RV-20 | Dos `admin` resuelven el mismo cobro a la vez **(int)**            | Uno gana; el otro recibe `COBRO_YA_RESUELTO`; un solo correo                     |
| RV-21 | Auditoría de RV-14 **(int)**                                       | Quién, cuándo, resultado, número de devolución y motivo; sin datos de la clienta |

**Lo que lee la tienda**

| N.º   | Caso                                                                                                                                               | Resultado                                                                                                               |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| RV-22 | `GET` tras RV-01, antes de que corra el worker **(API)**                                                                                           | `estado: "esperando_pago"`, `pago: { estado: "procesando" }`                                                            |
| RV-23 | `GET` a las 10:40, cobro «a revisar» y pedido vencido **(API)**                                                                                    | `estado: "vencido"`, `pago: { estado: "en_revision" }`; sin monto, motivo ni transacción                                |
| RV-24 | `GET` después de resolver, `devuelto` y `atendido` **(API)**                                                                                       | `pago.estado` es `devuelto` o `atendido`                                                                                |
| RV-25 | Un cobro resuelto como `devuelto` y otro «a revisar» abierto                                                                                       | `en_revision` (gana lo abierto)                                                                                         |
| RV-26 | `GET` de un pedido pagado normal, y de uno con un cobro rechazado **(API)**                                                                        | Sin `pago`: la respuesta es idéntica a la de hoy                                                                        |
| RV-27 | Dos cobros resueltos: `atendido` a las 10:20 y `devuelto` a las 10:22, en cualquier orden de la lista; a las 10:25 se pide el formulario **(API)** | `pago.estado` es `atendido` y el formulario sigue en `409 pago_recibido`                                                |
| RV-28 | Cualquier combinación de cobros sin venta                                                                                                          | Si `pago.estado` es `devuelto` o no hay `pago`, no hay dinero retenido: el formulario no se bloquea por `pago_recibido` |

### 12.4 Pantalla del `admin` («Pagos web pendientes»)

La tarjeta del cobro cambia el botón «Cerrar sin devolver» por dos opciones: **«Ya devolví el dinero»**, que pide el número de la devolución, y **«Lo atendí de otra forma»**. El motivo interno sigue siendo obligatorio en las dos. Antes de confirmar avisa: «Le enviaremos un correo a la clienta».

### 12.5 Migración 0062 (**revisión manual**)

La fila corre una posición: contabilidad empieza en la 0063. Solo agrega: no borra ni renombra columnas.

- **`pago_pasarela.resolucion`** (`devuelto` | `atendido`, nulo). Solo en un cobro ya resuelto. `operacion_devolucion` pasa a admitirse en un cobro `devuelto`, donde es obligatoria.
- **Cobros ya resueltos antes de la migración:** quedan con `resolucion` nula, porque no se puede saber cómo terminaron, y la API no manda `pago` por ellos. No hay ninguno en producción. En los nuevos la exige `core`.
- **`correo`:** tipos `pago_en_revision` y `pago_resuelto`, entidad `pago_pasarela` (el id del cobro) y un único por tipo y cobro.
- **`aspire_api`:** una función `SECURITY DEFINER` estrecha, `erp.pedido_web_pago(numero)`, que devuelve de cada cobro solo `estado`, `resultado`, `resolucion` y `resuelto_en`; con eso decide `core` (12.10). La API sigue sin leer montos, motivos ni transacciones. `rol-api.integracion.test.ts` la agrega a su lista.

### 12.6 Contrato y orden de publicación

- `respuestaEstadoPedido` agrega `pago?: { estado }`; los errores agregan `pago_recibido`.
- **La tienda se actualiza primero.** El contrato rechaza campos que no conoce: si el ERP manda `pago` a una tienda sin actualizar, ella lo toma como falla y muestra «No pudimos consultar tu pedido». Orden: `pnpm contrato:sincronizar` y publicar `Aspire-Shop`, y después la API del ERP.
- **En `Aspire-Shop`** (otra sesión y otro PR): usar `pago.estado` en vez de los 45 segundos, textos para `devuelto` y `atendido`, y tratar `pago_recibido` como «estamos procesando tu pago».

### 12.7 Propuestas para Andrés

1. **RV-P1. Bloquear en el ERP el segundo pago** mientras haya un cobro aprobado sin cerrar. **Propuesta: sí.** Es lo que evita los dos cargos de Rosa.
2. **RV-P2. ¿El primer correo promete un plazo?** Opciones: (a) «Te escribiremos a más tardar el siguiente día hábil»; (b) sin plazo: «Te avisaremos por este correo». **Propuesta: (a)**, solo si alguien con rol `admin` revisa el ERP todos los días hábiles. Si no es seguro, (b): es peor prometer y no cumplir.
3. **RV-P3. Correo cuando el resultado es `atendido`.** Ejemplo: Rosa ya habló con ustedes y recogió su pedido. **Propuesta: sí, uno corto y neutro**, para que quede por escrito. La alternativa es no mandarlo y confiar en que ya se habló con ella.
4. **RV-P4. ¿Un botón que devuelva por la pasarela desde el ERP?** **Propuesta: no en esta entrega.** La devolución real de Izipay aún no se prueba (faltan las credenciales). Por ahora se devuelve en su panel y se anota el número; el botón se propone después de la 5.1d.
5. **RV-P5. ¿Un botón «Reintentar» que arme la venta** cuando se corrigió la causa (por ejemplo, reactivar al cliente)? Hoy no existe: el cobro solo se devuelve o se atiende a mano. **Propuesta: no en esta entrega**; es útil, pero toca stock y comprobantes y pide sus propios casos.
6. **RV-P6. ¿Guardar el stock mientras se revisa?** Ejemplo: Rosa pagó la última camiseta M y su reserva vence a las 10:30. **Propuesta: no**; el stock se libera como hoy. Guardarlo podría dejar prendas apartadas varios días por un cobro que casi siempre termina devuelto.
7. **RV-P7. Resolver como `devuelto` exige el número de la devolución.** **Propuesta: sí.** El correo le dice a la clienta que su dinero va en camino: debe haber una operación real detrás.

### 12.8 Fuera de alcance

- **Pago doble** (PG-12): el ERP devuelve solo el segundo cobro, pero tampoco se lo avisa por correo a la clienta.
- **Alerta por correo al `admin`**: sigue viendo el aviso solo en el encabezado del ERP; las alertas al equipo (`alerta_tienda`) aún no se arman.

### 12.9 Entregas y revisión manual

| Entrega | Qué                                                                                                                | Modelo |
| ------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| RV1     | Reglas puras con pruebas primero (qué bloquea, `pago.estado`, textos de los correos) y contrato                    | Opus   |
| RV2     | Migración, correos en la transacción, resolver con resultado, función y rutas de la API, y la pantalla del `admin` | Opus   |
| RV3     | `Aspire-Shop`: lo de 12.6. Se **publica antes** que la RV2                                                         | Opus   |

La pantalla va con la RV2 porque resolver sin resultado deja de ser válido. **Revisión manual:** dinero (bloqueo del segundo cobro), datos personales (correos a la clienta), permisos (`aspire_api`) y migración.

### 12.10 Revisión

- 2026-12-29: borrador con casos RV-01 a RV-26 y propuestas RV-P1 a RV-P7, para aprobar.
- 2026-12-29: **Andrés aprueba** los casos y las propuestas tal cual («Apruebo, sin plazo»): en RV-P2, la opción (b).
- 2026-12-29 (entrega RV1, **decidido al implementar**):
  - **El bloqueo mira todos los cobros, no el que se muestra.** Con uno `atendido` a las 10:20 y otro `devuelto` a las 10:22, la web muestra `devuelto`, pero `POST /pago` sigue en `409 pago_recibido`: el dinero del primero no se devolvió.
  - **La función de la 0062 no decide el estado:** devuelve las cuatro columnas de cada cobro y la prioridad vive en `core` (`estadoPagoParaTienda`, regla de oro 1), en vez de repetirla en SQL.
  - **Los dos correos quedan escritos, pero fuera de la cola** hasta la 0062: la lista de plantillas debe ser la misma que admite la base (`listas-db.test.ts`). La RV2 los conecta.
  - `atendido` con un número de devolución se rechaza por validación: serían dos respuestas distintas.
- 2026-12-29 (entrega RV2, **decidido al implementar**):
  - **Un «en revisión» atrasado ya no sale.** Si el correo no llegó a enviarse (proveedor caído) y el cobro ya se resolvió, queda `fallido` con el motivo y sale solo `pago_resuelto`: así la clienta no lee «lo estamos revisando» después de «te devolvimos».
  - **La base también exige el número** en un cobro `devuelto` (hasta 60 caracteres) y lo rechaza en cualquier otro.
  - **Un solo botón, «Cerrar pago»**, con las dos opciones de 12.4 encima; el número de la devolución aparece solo con «Ya devolví el dinero».
  - **RV-16 se prueba sin llamar a `erp.anonimizar_cliente`:** esa función (0053) falla con una clienta que tenga un pedido web, porque vacía `pedido_web.cliente_web_id`, que es obligatorio. Es un error anterior a esta entrega y pide su propia migración.
- 2026-12-29 (**cambio aprobado por Andrés**): **`atendido` gana a `devuelto`** en la regla 8, sin importar cuál se resolvió después. Reemplaza lo que mostraba la web en «El bloqueo mira todos los cobros, no el que se muestra» (entrega RV1); el bloqueo no cambia.
  - **Por qué:** en ese ejemplo (`atendido` a las 10:20, `devuelto` a las 10:22) la web decía «puedes pagar de nuevo» y `POST /pago` respondía `409 pago_recibido`: Rosa pulsaba «Pagar» y volvía a la misma pantalla. Ahora lee `atendido`. Casos RV-27 y RV-28.
  - **Efecto aceptado:** si el pedido termina pagado con otro cobro, la web dice que el otro pago ya fue atendido y no menciona la devolución. Esa clienta ya recibió el correo de la devolución.
  - Sin migración ni cambios en el contrato: los cuatro estados son los mismos.

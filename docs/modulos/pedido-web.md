# Módulo: pedido web (entregas 4.1 y 4.2)

**Estado:** **aprobada por Andrés el 2026-12-12** (casos de la sección 4 y propuestas PW1 a PW10 tal cual). Las reglas de negocio ya están decididas en `tienda.md` (secciones 5.3, 5.4, 6, 7, 9, 10 y 11b, puntos 5 a 11 y 27, 2026-11-28); esta spec no las cambia salvo donde se dice en la sección 9 (propuestas). Agrega lo que falta para programar con TDD: los **casos de prueba** con montos (sección 4), el borrador de la migración **0039** (sección 6), los cambios al contrato con la tienda (sección 7) y la bandeja (sección 8).
**Roadmap:** `roadmap-maestro.md`, sección 6.4, entregas 4.1 y 4.2. **Terminado cuando:** dos compras del último SKU: gana una; un reintento no duplica; la tienda en local crea y cancela pedidos; un pedido web se ve y se filtra por canal en «Pedidos».
**Relacionadas:** `tienda.md`, `pedidos-mensaje.md` (estados, reserva, vencimiento), `cupones.md` (uso reservado, P7, P8), `envios.md` (cotización, `ENVIO_SIN_COBERTURA`), `clientes.md` (ficha e historial de contacto).

## 1. Qué hace y qué decisión ayuda a tomar

La tienda web crea el pedido en el ERP con `POST /v1/pedidos` cuando la clienta pasa a pagar. El ERP **vuelve a calcular todo** (precio, cupón, envío, IGV y total), elige el almacén de salida, **reserva el stock 30 minutos** y guarda el pedido. Si la clienta abandona o el pago se rechaza, la tienda lo cancela con `POST /v1/pedidos/{id}/cancelar`. El pago, el comprobante y el despacho llegan en la ola 5.

**Decisión que ayuda a tomar (ADR 0018):** cuánto se vende por la web, desde qué almacén sale y cuántos carritos se abandonan (pedidos vencidos o cancelados frente a pagados). La lectura por canal la da la bandeja (4.2) y, con ventas, los reportes de rotación y ABC (4.3, `analisis.md`).

## 2. Lo que se reutiliza (leído en `main`, 2026-12-12)

| Función o tabla                                                                          | Cómo la usa el pedido web                                                                                                                     |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `solicitudPedido`, `respuestaPedidoCreado`, `errorApi` (`packages/contratos/src/api.ts`) | Ya existen desde la W1; cambian en lo que dice la sección 7.                                                                                  |
| `elegirOrigenDelPedido` (`core/tienda/origen.ts`)                                        | Almacén de salida: central primero, luego la tienda con todo y más unidades, con la unidad guardada (sección 4.6 de `tienda.md`). Ya probada. |
| `consultarDisponibilidad` (`core/tienda/servicio-api.ts`)                                | Precio vigente desde 1 unidad (lista base, punto 3) y niveles.                                                                                |
| `reserva_stock` y su candado (`core/pedidos/reservas.ts`)                                | Misma tabla y mismo candado que el chat, con `origen = 'pedido_web'` (ya admitido).                                                           |
| `aplicarCupon` y el uso reservado (`core/cupones`)                                       | Canal `web`, céntimo exacto (sin subir a S/ 0.10), uso por documento.                                                                         |
| `cotizarEnvio` (`core/envios`)                                                           | Mismo cálculo que `POST /v1/envio/cotizacion`, con el total de productos después del cupón.                                                   |
| Tarea del worker que vence reservas (`apps/worker/src/pedidos.ts`)                       | Vence también los pedidos web y libera su cupón.                                                                                              |
| Límite de solicitudes, cuerpo máximo y tiempo máximo (`apps/api/src/app.ts`)             | Ruta nueva con su límite (propuesta PW7).                                                                                                     |

## 3. Reglas

1. **Autenticación y formato.** Token de servicio (`Authorization: Bearer`), cabecera `Idempotency-Key` (UUID) obligatoria y cuerpo validado con `solicitudPedido`. Sin cabecera o con cuerpo inválido: `422 solicitud_invalida`, sin guardar nada.
2. **El ERP decide los montos.** Precio de cada línea: lista base desde 1 unidad (las listas por cliente y las escalas no aplican en la web, puntos 3 y 4). Después el cupón (canal `web`, céntimo exacto), luego el envío sobre el total de productos ya con el cupón, y el IGV por línea como en el chat (`base_imponible`, `igv`, `total`). Lo que manda la tienda solo se **compara**.
3. **Comparación exacta al céntimo** (propuesta PW5). Si un precio unitario, el envío o el total esperado difiere aunque sea en S/ 0.01, en cualquier sentido: `409 precio_cambio` con los montos vigentes, y **no se reserva nada**.
4. **Orden de las comprobaciones** (la primera que falla responde): SKU publicado y activo (`422 sku_no_disponible`) → cupón (`422 cupon_invalido`) → envío (`422 envio_sin_cobertura`) → montos (`409 precio_cambio`) → stock y almacén (`409 sin_stock` o `409 sin_almacen_unico`). Así la clienta ve primero lo que puede corregir ella.
5. **Stock todo o nada.** Con el candado de las reservas, el ERP elige el almacén (despacho: `elegirOrigenDelPedido`; recojo: solo el almacén del local elegido, con la unidad guardada) y reserva **todas** las líneas o ninguna. Dos compras simultáneas del último SKU: una `201`, la otra `409 sin_stock`.
6. **Reserva de 30 minutos.** `vence_en = creado_en + 30 min`. A los 29 min 59 s la reserva vale; a los 30 min 00 s el stock ya está libre (el disponible se evalúa por la hora, como en el chat). La tarea del worker marca el pedido `vencido`, la reserva `vencida` y el uso del cupón `liberado`.
7. **Estados.** Un pedido web nace en `esperando_pago` (no hay `nuevo`: nadie del ERP lo arma). Pasa a `vencido` (tarea del worker), `cancelado` (la tienda lo cancela) o, en la ola 5, `pagado` y `despachado`. Mismos nombres que el chat, para que la bandeja sea una sola.
8. **Idempotencia** (sección 5.3 de `tienda.md`). El ERP guarda por token la clave, la ruta, el hash SHA-256 del cuerpo y la respuesta de negocio (`201`, `409` y `422` de negocio; no los `422` de esquema ni los `5xx`). Misma clave y mismo cuerpo: **la misma respuesta**, sin crear nada. Misma clave y otro cuerpo: `422 clave_reutilizada`. Dos solicitudes con la misma clave a la vez: la segunda espera a la primera (candado por clave) y devuelve su respuesta. Las claves duran 30 días (PW4).
9. **Un pedido por `pedido_tienda_id`.** Si llega otro pedido con el mismo `pedido_tienda_id` y otra clave: `409 pedido_ya_existe` con el número del que existe (PW6).
10. **Cliente y datos personales** (sección 6 de `tienda.md`; propuesta PW2). El pedido guarda el documento, el nombre, el correo, el teléfono, el `cliente_web_id`, el consentimiento y, solo en despacho, la dirección y el ubigeo. Crear el pedido **no crea ni cambia la ficha** del cliente: eso pasa al confirmarse el pago (ola 5), con historial. El rol de la API no lee ni escribe la tabla `cliente`.
11. **Costos nunca salen** (sección 7 de `tienda.md`). Ninguna respuesta dice costo, almacén ni cantidades en stock. Una línea que el cupón no cubre por quedar bajo costo se informa como «no participa», igual que una en liquidación o fuera del alcance (PW8).
12. **Cancelar** (sección 5.4). La tienda cancela con motivo `abandono` o `pago_rechazado`: se libera la reserva y el uso del cupón, y se recalcula el nivel de los SKU (evento si cambia). Cancelar dos veces responde igual. Un pedido `vencido` responde `200` con estado `vencido`, sin cambiarlo. Un pedido `pagado` o `despachado` no se cancela por aquí (`409 pedido_pagado`): eso es una nota de crédito (ola 5).
13. **Logs sin datos personales** (sección 11 de `tienda.md` y pendiente del 2026-12-09). Ni la API, ni el worker, ni el ERP escriben documentos, nombres, teléfonos, correos ni direcciones en sus registros, tampoco dentro de un error de Drizzle o de PostgreSQL (que trae los parámetros de la consulta). Se limpian en un solo lugar por app antes de llegar a la consola o a Sentry.

## 4. Casos de prueba

Cada caso es una prueba de `core` (función pura) salvo los marcados **(integración)** o **(API)**. Horas en Lima. Montos con IGV.

**Datos de los casos**

| SKU                     | Precio lista base | Costo promedio | Central | TDA1 | TDA2 |
| ----------------------- | ----------------- | -------------- | ------- | ---- | ---- |
| A (zapatilla, talla 40) | S/ 199.90         | S/ 110.00      | 3       | 2    | 1    |
| B (polo, talla M)       | S/ 89.90          | S/ 40.00       | 0       | 4    | 6    |
| C (media)               | S/ 19.90          | S/ 18.50       | 10      | 0    | 0    |

Unidad guardada por tienda: 1. Envío: «Lima centro» (Miraflores `150122`) S/ 10.00, gratis desde S/ 199.00, 1 a 2 días; Cusco sin zona. Cupones: VERANO10 (10 %, web, uno por documento), CAJA5 (5 %, solo caja), ENVIOGRATIS (envío gratis, web), ULTIMO (10 %, web, le queda 1 uso).

### 4.1 Crear: montos

| N.º   | Caso                                                                                                              | Resultado                                                                                                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PW-01 | 1 A + 1 B, despacho a Miraflores, sin cupón. Esperados: A 199.90, B 89.90, envío 0.00, total 289.80               | `201`, `PW-000001`, envío 0.00 (gratis por monto: 289.80 ≥ 199.00), total 289.80, `vence_en` = creación + 30 min, estado `esperando_pago`                                       |
| PW-02 | Igual, pero la tienda espera A a 189.90 (cambió el precio)                                                        | `409 precio_cambio` con A 199.90, envío 0.00 y total 289.80. Sin pedido ni reserva                                                                                              |
| PW-03 | 1 B a Miraflores; la tienda espera envío 0.00                                                                     | `409 precio_cambio`: envío 10.00 (89.90 < 199.00), total 99.90                                                                                                                  |
| PW-04 | PW-01 con `total_esperado` 289.79                                                                                 | `409 precio_cambio` (un céntimo basta)                                                                                                                                          |
| PW-05 | 1 A con VERANO10, despacho a Miraflores. Esperados: A 199.90, envío 10.00, total 189.91                           | `201`: descuento 19.99, productos 179.91; envío 10.00 porque 179.91 < 199.00 (se mide después del cupón); total 189.91. Uso de VERANO10 `reservado`, vence con el pedido        |
| PW-06 | 1 C con VERANO10 (10 % dejaría C en 17.91, bajo su costo 18.50; el cupón no tiene aprobación de bajo costo) + 1 A | `201`: A con 19.99 de descuento; C a 19.90 sin descuento y marcada «no participa» (sin decir por qué); productos 199.81 → envío 0.00; total 199.81. La respuesta no trae costos |
| PW-07 | 1 B con ENVIOGRATIS a Miraflores                                                                                  | `201`: envío 0.00 (motivo `cupon`), total 89.90, uso reservado                                                                                                                  |
| PW-08 | 2 B (179.80) + 1 C (19.90) = 199.70 con ENVIOGRATIS a Miraflores                                                  | `201` sin cupón: el envío ya es gratis por monto, el cupón no se aplica ni gasta uso (`cupones.md` P7); la respuesta lo indica para que la tienda lo muestre                    |
| PW-09 | 1 B, recojo en TDA1, envío esperado 0.00                                                                          | `201`, envío 0.00 (motivo `recojo`), total 89.90                                                                                                                                |

### 4.2 Crear: stock y almacén

| N.º    | Caso                                                                                                        | Resultado                                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| PW-10  | 1 A, despacho                                                                                               | Sale del **central** (tiene todo)                                                                                            |
| PW-11  | 1 A + 1 B, despacho                                                                                         | Central sin B → TDA1 ofrece A 1 (2 − 1 guardada) y B 3; TDA2 ofrece A 0 → **TDA1**                                           |
| PW-11b | 2 A + 1 B, despacho                                                                                         | Nadie tiene todo (TDA1 ofrece 1 A), pero entre todos sí → `409 sin_almacen_unico`                                            |
| PW-12  | 1 B, despacho                                                                                               | Central 0 → TDA1 ofrece 3 y TDA2 ofrece 5 → **TDA2** (más unidades)                                                          |
| PW-13  | 2 A, despacho; el central tiene 3 con 2 reservadas por un pedido del chat                                   | Central ofrece 1; TDA1 ofrece 1; TDA2 0 → entre todos alcanzan 2 pero nadie tiene 2 → `409 sin_almacen_unico`                |
| PW-14  | 4 A, despacho                                                                                               | Entre todos ofrecen 4 (3 + 1 + 0)… pero nadie tiene 4 → `409 sin_almacen_unico`; con 5 A → `409 sin_stock` con el nivel de A |
| PW-15  | 1 A, recojo en TDA2 (TDA2 tiene 1, que es la guardada)                                                      | `409 sin_stock` aunque el central tenga: el recojo solo mira ese local                                                       |
| PW-16  | 1 A + 1 B + 1 C donde C se acaba justo antes (la tercera línea falla) **(integración)**                     | `409 sin_stock` y **ninguna** línea queda reservada                                                                          |
| PW-17  | Dos pedidos a la vez del último C (central con 1) **(integración)**                                         | Uno `201`, el otro `409 sin_stock`; una sola reserva activa                                                                  |
| PW-18  | Reserva creada a las 10:00:00; disponible de A consultado a las 10:29:59 y a las 10:30:00 **(integración)** | 10:29:59 sigue reservada; 10:30:00 el stock está libre. La tarea del worker lo marca `vencido` y libera el uso del cupón     |

### 4.3 Crear: cupón, envío, cliente y formato

| N.º   | Caso                                                                              | Resultado                                                                                      |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| PW-20 | CAJA5 en la web                                                                   | `422 cupon_invalido` «Este cupón no es válido en la tienda web»                                |
| PW-21 | VERANO10 con un DNI que ya lo usó en caja (uso consumido)                         | `422 cupon_invalido` «Ya usaste este cupón»                                                    |
| PW-22 | Dos pedidos a la vez con ULTIMO (un uso libre) **(integración)**                  | Uno `201` con el cupón, el otro `422 cupon_invalido` «Este cupón ya no tiene usos disponibles» |
| PW-23 | Pedido con VERANO10 que vence o se cancela                                        | El uso pasa a `liberado` y el mismo DNI puede volver a usarlo                                  |
| PW-24 | Despacho a Cusco                                                                  | `422 envio_sin_cobertura` «Por ahora no hacemos envíos a Cusco»                                |
| PW-25 | Sin documento, o factura con DNI                                                  | `422 solicitud_invalida` (esquema)                                                             |
| PW-26 | Factura con un RUC de 11 dígitos y dígito verificador errado                      | `422 solicitud_invalida` «El RUC no es válido»                                                 |
| PW-27 | SKU de un producto sin «Publicar en la web», o inactivo                           | `422 sku_no_disponible`                                                                        |
| PW-28 | 11 unidades de un mismo SKU (propuesta PW7)                                       | `422 solicitud_invalida` «Máximo 10 unidades por producto»; más, por chat                      |
| PW-29 | Cliente con un DNI que ya tiene ficha, con otro teléfono **(integración)**        | El pedido guarda el teléfono que llegó; la ficha **no cambia** al crear el pedido (PW2)        |
| PW-30 | Un SKU con costo cargado, en todas las respuestas (`201`, `409`, `422`) **(API)** | Ninguna trae costo, almacén ni cantidad (prueba de `sin-costos` y de la API)                   |

### 4.4 Idempotencia

| N.º   | Caso                                                                           | Resultado                                                                                                            |
| ----- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| PW-31 | PW-01 enviado dos veces con la misma clave y el mismo cuerpo **(integración)** | La segunda devuelve exactamente la primera respuesta (`PW-000001`); un solo pedido y una sola reserva por SKU        |
| PW-32 | Misma clave, otro cuerpo (cambió la cantidad)                                  | `422 clave_reutilizada`; no se crea nada                                                                             |
| PW-33 | Misma clave, dos solicitudes simultáneas **(integración)**                     | Un solo pedido; las dos reciben la misma respuesta                                                                   |
| PW-34 | PW-02 (`409 precio_cambio`) repetido con la misma clave                        | La misma `409`, aunque el precio ya haya vuelto: la tienda manda una clave nueva cuando la clienta confirma de nuevo |
| PW-35 | Otro pedido con el mismo `pedido_tienda_id` y otra clave                       | `409 pedido_ya_existe` con `PW-000001`                                                                               |
| PW-36 | Clave creada hace 30 días y 1 minuto                                           | Ya borrada por la tarea diaria; el cuerpo idéntico cae en PW-35 (no duplica)                                         |
| PW-37 | Misma clave usada por otro token (rotación)                                    | Se trata como clave distinta: la clave vale por token                                                                |

### 4.5 Cancelar

| N.º   | Caso                                                          | Resultado                                                                                                            |
| ----- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| PW-40 | Cancelar `PW-000001` (`esperando_pago`) con motivo `abandono` | `200`, estado `cancelado`; reserva `liberada`; uso del cupón `liberado`; evento de disponibilidad si el nivel cambió |
| PW-41 | Cancelarlo otra vez                                           | `200` igual; nada cambia                                                                                             |
| PW-42 | Cancelar un pedido `vencido`                                  | `200` con estado `vencido`; no cambia                                                                                |
| PW-43 | Cancelar un pedido `pagado` (ola 5)                           | `409 pedido_pagado` «Este pedido ya se pagó: se anula con nota de crédito»                                           |
| PW-44 | Cancelar `PW-999999`                                          | `404 no_encontrado`                                                                                                  |

### 4.6 Logs

| N.º   | Caso                                                                               | Resultado                                                                                                                                       |
| ----- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| PW-45 | Un error de PostgreSQL al insertar un pedido con DNI 45678912 y teléfono 987654321 | El registro dice el código del error, la tabla y el id del pedido; no contiene «45678912» ni «987654321» (prueba en la API, el worker y el ERP) |

### 4.7 Disponibilidad con cupón (sección 7.6; agregado en la entrega 4.1d, 2026-12-12)

| N.º   | Caso                                                                   | Resultado                                                                                                                                                          |
| ----- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PW-54 | `POST /v1/disponibilidad` con 1 A y VERANO10, sin documento            | `200`: A con `descuento` 19.99 y `participa_cupon` verdadero; `cupon` `{ tipo: descuento, descuento: 19.99 }`; **no** se registra ni reserva uso                   |
| PW-55 | VERANO10 con el documento de quien ya lo usó; y el mismo sin documento | Con documento: `422 cupon_invalido` «Ya usaste este cupón». Sin documento: se calcula igual (el límite por documento se revisa al crear el pedido; PW11, aprobada) |
| PW-56 | ENVIOGRATIS con 1 C                                                    | `200`: `cupon` `{ tipo: envio_gratis, descuento: 0.00 }`, líneas con 0.00 y sin participar. El envío gratis se decide al crear el pedido (P7)                      |
| PW-57 | CAJA5 en el carrito                                                    | `422 cupon_invalido` «Este cupón no vale en la tienda web»                                                                                                         |

## 5. Permisos (**revisión manual**)

- Crear y cancelar: solo el token de servicio de la tienda (no hay acción de usuario).
- La bandeja usa `pedidos.ver` (sección 8). Hoy lo tienen `admin`, `operaciones`, `encargada` (L), `gerente` y `ventas_online`. `tienda.md` 11b ya aprobó darlo a la `vendedora` (L); se agrega en la 4.2 (propuesta PW10).
- `pedidos.despachar_tienda` y la confirmación del pago web llegan con la ola 5.

## 6. Migración 0039 (borrador; **revisión manual**)

- **`pedido_web`:** `id`, `numero` (`PW-000001`, secuencia propia), `pedido_tienda_id` (único), `token_id` (quién lo creó), `estado` (`esperando_pago` | `pagado` | `despachado` | `vencido` | `cancelado`), `tipo_documento`, `numero_documento`, `nombre`, `correo`, `telefono`, `cliente_web_id`, `consentimiento_en`, `tipo_comprobante`, `razon_social` (solo factura), `entrega`, `local_recojo_id`, `direccion`, `ubigeo` (solo despacho), `almacen_origen_id`, `costo_envio`, `motivo_envio` (`tarifa` | `monto` | `cupon` | `recojo`), `descuento_envio`, `cupon_id`, `total`, `vence_en`, `motivo_cancelacion` (`abandono` | `pago_rechazado`), `cancelado_en`, `cliente_id` y `venta_id` (nulos hasta el pago, ola 5), `created_at`, `updated_at`. Checks como los del chat: despacho con dirección y ubigeo; recojo con local y envío 0; factura con RUC y razón social; cancelado con motivo.
- **`pedido_web_linea`:** `pedido_id`, `sku_id`, `cantidad` (1 a 10), `precio_lista`, `precio_unitario`, `descuento`, `descuento_motivo` (`cupon` o nulo), `cupon_id`, `no_participa` (booleano), `afectacion_igv`, `valor_unitario` (`numeric(14,6)`), `base_imponible`, `igv`, `total`. Un SKU por pedido.
- **`clave_idempotencia`:** `token_id`, `clave`, `ruta`, `hash_cuerpo`, `estado_http`, `respuesta` (`jsonb`, sin datos personales), `creada_en`, `vence_en`; clave primaria (`token_id`, `clave`).
- **`cupon_uso.pedido_web_id`** (nueva, con su índice) para reservar el uso con el pedido web.
- **Permisos de `aspire_api`:** `INSERT` y `SELECT` por columna en `pedido_web`, `pedido_web_linea` y `clave_idempotencia` (sin `SELECT` de nombre, correo, teléfono ni dirección); `INSERT` y `UPDATE (estado)` en `reserva_stock`; lo que pida el cupón (`cupon`, `cupon_uso`) y el envío. **Nada** sobre `cliente` ni `cliente_contacto_historial`. Una prueba de integración lo fija, como `rol-api.integracion.test.ts`.
- **Corrección de la 0032** (pendiente del 2026-12-10): la 0032 convirtió la «ñ» en «u» en `cliente.nombre_busqueda` de las fichas que ya existían («Muñoz» → «muuoz»). La 0039 recalcula esa columna con la misma regla que `normalizarNombre` («ñ» → «n»). No cambia el nombre que se muestra.

## 7. Cambios al contrato con la tienda (`packages/contratos`; **revisión manual**; Aspire-Shop corre `pnpm contrato:sincronizar`)

1. **Entrega por ubigeo** (PW3): el despacho manda `direccion`, `referencia` (opcional) y `ubigeo` (6 dígitos, el mismo de la cotización), en vez de distrito, provincia y departamento en texto. El ERP muestra los nombres desde su tabla de ubigeos.
2. **Cantidad máxima por línea** 10 (PW7).
3. **Respuesta `201`:** cada línea suma `descuento` y `participa_cupon` (booleano); el pedido suma `cupon_aplicado` (booleano, falso en PW-08) y `motivo_envio` (`tarifa` | `monto` | `cupon` | `recojo`).
4. **Cancelar:** cuerpo `{ motivo: "abandono" | "pago_rechazado" }`; la respuesta admite estado `cancelado` o `vencido`.
5. **Errores nuevos:** `pedido_ya_existe` (con el número), `pedido_pagado`.
6. **`POST /v1/disponibilidad` con cupón** (`tienda.md` 9.4, que lo prometía y aún no existe): acepta `cupon` y documento opcionales y devuelve el descuento por línea y si participa, **sin reservar uso**. Así la tienda puede mandar en el pedido el total que el ERP va a confirmar.

## 8. Bandeja (entrega 4.2, sin migración)

- «Ventas y caja» → «Pedidos» lista los del chat y los de la web juntos, con la columna **Canal** (`WhatsApp`, `Instagram`, `Teléfono`, `Web`) y el filtro por canal. Mismos estados y colores.
- El detalle de un pedido web muestra número de la tienda, cliente y documento, entrega (dirección o local de recojo), almacén de salida, líneas con el cupón, envío y total, y cuándo vence. **Sin acciones** en esta ola (PW9): la reserva vence sola en 30 minutos y el pago llega en la ola 5.
- La `encargada` y la `vendedora` ven solo los pedidos web de su tienda: los que salen de su almacén o se recogen ahí. `ventas_online` los ve todos, sin acciones. El contador y compras no los ven.
- Casos: PW-50 un pedido web aparece con canal «Web» y sale al filtrar por ese canal; PW-51 la encargada de TDA1 ve el que sale de TDA1 y el que se recoge en TDA1, no el que sale del central; PW-52 la vendedora de TDA1 igual (con PW10); PW-53 `contador` recibe «no autorizado» en la lista y en el detalle **(integración, en el servidor)**.

## 9. Propuestas para Andrés (se responden en «Revisión»)

1. **PW1. Tablas propias para el pedido web** (no reutilizar las del chat). Ya lo dice `tienda.md` 12. Las del chat exigen quien lo atendió y pago por Yape o Plin; las de la web no tienen usuario y pagan por Izipay. Comparten la reserva, el cupón y los estados; la bandeja los junta. _Es técnica; se anota para que se sepa._
2. **PW2. La ficha del cliente se busca o se crea al pagar, no al crear el pedido** (cambia el «al recibir el pedido» de `tienda.md` 6). **Propuesta: sí.** Un carrito abandonado no deja fichas sueltas con datos que nadie confirmó, y la API nunca toca la tabla de clientes (menos riesgo con la Ley 29733). El uso del cupón ya se cuenta por documento, así que no hace falta la ficha antes.
3. **PW3. Despacho por ubigeo**, el mismo código con que la tienda cotiza el envío. **Propuesta: sí** (evita que «Miraflores» escrito de otra forma no encuentre su zona).
4. **PW4. Claves de idempotencia por 30 días**, borradas por una tarea diaria del worker. **Propuesta: sí**, como proponía `tienda.md` 5.3.
5. **PW5. Comparación al céntimo exacto**, en los dos sentidos (también si baja). **Propuesta: sí**: la clienta confirma siempre el monto que se le cobra.
6. **PW6. Un pedido por `pedido_tienda_id`** y `409 pedido_ya_existe` si se repite con otra clave. **Propuesta: sí** (segundo candado contra duplicados, además de la clave).
7. **PW7. Máximo 10 unidades por SKU en un pedido web** y límite de **20 pedidos por minuto** por token. **Propuesta: sí**: el volumen se vende por chat o en tienda (punto 3) y evita que alguien acapare el último stock con reservas falsas.
8. **PW8. Línea que el cupón no cubre**: se dice «no participa de la promoción» sin el motivo, sea bajo costo, liquidación o fuera del alcance. **Propuesta: sí** (el motivo «bajo costo» dejaría adivinar el costo).
9. **PW9. Bandeja sin acciones sobre pedidos web en esta ola.** **Propuesta: sí.** Cancelar desde el ERP un pedido que la clienta está pagando generaría cobros sin pedido; la reserva vence sola.
10. **PW10. `pedidos.ver` para la `vendedora` de su tienda** (ya aprobado en `tienda.md` 11b para la web). **Propuesta:** que vea también los del chat de su tienda (recojos que tendrá que entregar), con la misma regla que la encargada.

11. **PW11. Cupón en el carrito sin documento** (agregada 2026-12-12 con la 4.1d): se calcula el descuento sin medir el límite por documento, que se revisa al crear el pedido. **Aprobada por Andrés el 2026-12-12: sí** (pedir el DNI en el carrito frena la compra y el ERP igual lo revisa al final).

## 10. Entregas

| Entrega | Qué                                                                                                | Modelo                        | Migración |
| ------- | -------------------------------------------------------------------------------------------------- | ----------------------------- | --------- |
| 4.1a    | Esta spec y la de rotación y ABC (`analisis.md`)                                                   | Opus                          | —         |
| 4.1b    | Reglas puras con TDD (montos, comparación, idempotencia, cancelar) y contrato (sección 7)          | Opus                          | —         |
| 4.1c    | Migración 0039, servicios de crear, cancelar y vencer, tarea de claves y logs sin datos personales | Opus                          | 0039      |
| 4.1d    | Rutas `POST /v1/pedidos`, `/cancelar` y disponibilidad con cupón en `apps/api`                     | Opus                          | —         |
| 4.2     | Bandeja y detalle                                                                                  | Sonnet (revisión Opus)        | —         |
| 4.3     | Rotación, ABC, GMROI y stock parado comparado (`analisis.md` §11)                                  | Opus reglas, Sonnet pantallas | —         |

## 11. Revisión

- 2026-12-12: borrador con casos PW-01 a PW-53 y propuestas PW1 a PW10, para aprobar.
- 2026-12-12: **Andrés aprueba** los casos y las propuestas PW1 a PW10 tal cual. PW2 cambia `tienda.md` sección 6: la ficha se busca o crea al confirmarse el pago.
- 2026-12-12 (entrega 4.1c): **Andrés aprueba** que `aspire_api` lea, por columna, `existencia.costo_promedio` (para que el cupón no deje una línea bajo costo, `tienda.md` 9.3) y `cupon_uso.tipo_documento` y `numero_documento` (para contar los usos por documento). Hasta ahora la API no leía costos ni documentos; nada de eso sale en una respuesta (PW-30) y `rol-api.integracion.test.ts` fija la lista exacta. Se descartó una función cerrada de sí/no: deja adivinar el costo probando precios y protege poco más. La API inserta nombrando solo sus columnas (no elige id, número, estado, cliente ni venta).

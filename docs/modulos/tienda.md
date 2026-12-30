# Módulo: tienda virtual (frontera ERP ↔ `Aspire-Shop`)

**Estado:** **aprobada por Andrés el 2026-11-28** (sección 14): primero para la W1 (puntos 1 a 7 y 29) y luego completa (puntos 8 a 30). Lo marcado «propuesta» son valores técnicos por defecto (lotes, horarios, plazos de guardado) que se ajustan al implementar.
**Roadmap:** W0 de `docs/roadmap-tienda.md` (puerta W0 → W1). **Arquitectura:** ADR 0019. **Relacionadas:** `catalogo.md` (precios), `pedidos-mensaje.md` (reserva de stock, envío como línea de servicio), `pos.md` (descuentos y redondeo), `facturacion.md`.

Esta spec cubre **lo que vive en el ERP** y **el contrato** con la tienda. Las pantallas, cuentas, carrito y pagos de la tienda son del repo `Aspire-Shop` y se especifican allá cuando toque, sin contradecir esta spec.

## 1. Objetivo

Que la tienda web venda con los mismos datos que la tienda física (producto, talla, color, precio y stock del ERP) sin que el ERP quede expuesto a internet ni dependa de la web, y que cada pedido web termine en una `venta` del ERP con `canal = 'web'`, reserva de stock, comprobante y despacho, igual que un pedido por chat.

**Qué decisión ayuda a tomar (ADR 0018):** qué productos se venden por la web y cuáles se agotan ahí, cuántos pedidos se pierden por reserva vencida o precio cambiado, qué cupones generan ventas y a qué costo en descuento, a qué distritos y provincias se envía y cuánto cuesta enviar frente a lo que se cobra. Todo sale de `pedido_web`, sus estados y fechas, los usos de cupón y las líneas de envío.

## 2. Alcance

**Entra (en esta spec)**

- Contrato de **eventos ERP → tienda**: catálogo, modelos, tallas, colores, precios, disponibilidad y tarifas de envío. Firma, `id`/`version`, idempotencia, `outbox` y reintentos (sección 4).
- Contrato de **API tienda → ERP** (`apps/api`): consulta de precio y disponibilidad, `POST /pedidos` con clave de idempotencia, cancelación (sección 5).
- Cliente único por documento: búsqueda o creación al recibir un pedido (sección 6).
- La regla de que **costos y márgenes nunca salen** (sección 7).
- **Reconciliación nocturna** (sección 8).
- **Cupones y descuentos** (sección 9, decidido) y **costo de envío y entrega** (sección 10, decidido).
- Seguridad de la frontera (sección 11) y cambios al modelo del ERP (sección 12).

**No entra**

- **Pago** (W6): depende de la pasarela, aún sin elegir. Aquí solo se deja la puerta (sección 5.5).
- Cuentas de clientes, carrito y sesión web (W4, en `Aspire-Shop`).
- Ver compras de tienda física desde la web (W8) y **puntos** (E7 y W9): sus 7 preguntas salen de esta spec y se responden antes de la E7 (punto 30).
- Listas de precio por cliente en la web (clubes, colegios): la web muestra solo la lista base (decidido, sección 14, punto 4).
- Escalas por volumen en la web: se vende siempre al precio desde 1 unidad; las compras por volumen van por chat o en tienda (decidido, punto 3).
- Fotos extra de la ficha (otros ángulos, modelo puesto) y textos de la web: viven en `Aspire-Shop` (punto 7).
- Marketplaces, app móvil y la API oficial de Meta.

## 3. Entregas (W1 y siguientes)

- **W1a — `packages/contratos`:** esquemas Zod de la sección 4 y 5, con pruebas (incluida la de «sin costos», sección 7). Se copian a `Aspire-Shop/contratos/` y su prueba de paridad deja de estar vacía.
- **W1b — `outbox` y publicador:** migración de `outbox`, escritura del evento en la misma transacción que el cambio (precio, producto, kardex, reserva), tarea del worker con firma y reintentos.
- **W1c — `apps/api`:** servidor delgado (framework por aprobar, sección 14, punto 1), token de servicio, `POST /v1/disponibilidad` e instantánea para la reconciliación.
- **W5:** `POST /v1/pedidos`, `pedido_web`, cupones y envío (reutiliza `reserva_stock` de la E5b).
- Cada entrega con su rama y su PR; TDD en `core` donde hay dinero o stock.

## 4. Eventos ERP → tienda

### 4.1 Qué se publica

Cada evento lleva el **estado completo** de una entidad (no un cambio parcial): si se pierde uno, el siguiente lo corrige solo.

| `tipo`                | Entidad (`entidad_id`)                   | Cuándo se emite                                                                                                                                                                | Contenido (`datos`)                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categoria`           | categoría o subcategoría                 | alta, cambio, desactivación                                                                                                                                                    | nombre, padre, orden, `activo`                                                                                                                                                                                                                                                                                                              |
| `marca`               | marca                                    | alta, cambio, desactivación                                                                                                                                                    | nombre, `activo`                                                                                                                                                                                                                                                                                                                            |
| `producto`            | producto (el modelo)                     | alta, cambio de datos, de SKUs o de foto principal, publicación o retiro de la web                                                                                             | código, nombre, descripción, subcategoría, marca, grupo de tallas, `publicado`, `deportes` (id y nombre), `publico` (`hombre`, `mujer`, `nino`, `nina` o `unisex`), `publicado_desde`, la lista de SKUs (id, código, talla con su orden, color con su nombre y color en pantalla, `activo`) y la foto principal de cada color (sección 4.7) |
| `precio`              | SKU                                      | cambio en la lista base                                                                                                                                                        | el precio con IGV **desde 1 unidad** (`"59.90"`, texto) y `precio_anterior` (texto o `null`, sección 4.1b); las escalas no viajan (punto 3)                                                                                                                                                                                                 |
| `disponibilidad`      | SKU                                      | cambia el disponible web (sección 4.6) por kardex, reserva o vencimiento                                                                                                       | **nivel**: `disponible` \| `ultimas` \| `agotado` (punto 6); nunca la cantidad                                                                                                                                                                                                                                                              |
| `tarifa_envio`        | zona de envío                            | cambio del tarifario                                                                                                                                                           | sección 10                                                                                                                                                                                                                                                                                                                                  |
| `cliente_anonimizado` | cuenta de la tienda (`cliente_web_id`)   | el admin anonimiza al titular (derecho de cancelación, `clientes.md` sección 14, CA-P5; 2026-12-16)                                                                            | solo `anonimizado_en`; la tienda borra la cuenta y sus datos                                                                                                                                                                                                                                                                                |
| `pedido_anonimizado`  | pedido de la tienda (`pedido_tienda_id`) | el admin borra los datos de un pedido web a pedido del titular (`clientes.md` 14.8, C30; 2026-12-29; se guarda desde la 0064 y sale con `TIENDA_ACEPTA_PEDIDO_ANONIMIZADO=si`) | solo `anonimizado_en`; la tienda vacía los datos personales de ese pedido y no toca la cuenta                                                                                                                                                                                                                                               |

- **No viajan** el código de barras, el costo, los proveedores, el stock por almacén ni datos de clientes (`cliente_anonimizado` lleva solo el id de la cuenta de la tienda y la fecha).
- **Qué se publica (punto 2):** el producto tiene la casilla **«Publicar en la web»**, desmarcada por defecto (un uniforme hecho para un colegio no sale). Solo un producto marcado, activo y con precio base emite eventos de precio y disponibilidad. Al desmarcarlo se envía una vez con `publicado = false` (la tienda lo oculta) y deja de emitir.
- Fotos: sección 4.7.

### 4.1b Deportes, público, «Nuevo» y «Oferta» (cambio 2026-11-29)

Pedido por la tienda (`Aspire-Shop/docs/pendientes-erp.md`, sección 2, puntos 2 a 5). El ERP decide **qué es** el producto; la tienda decide cómo se ve.

- **Deportes** (uno o varios por producto): lista que mantiene `admin` (tabla `deporte`: nombre, orden, `activo`; se desactivan, no se borran; relación muchos a muchos con el producto). **Es un atributo y no una categoría:** un deporte cruza categorías (zapatilla y camiseta de running) y la categoría es un árbol con un solo padre. Viaja como `[{ id, nombre }]` dentro de `producto`; **no hay evento `deporte`** (el nombre basta; el orden del menú lo fija la tienda). Si se renombra o desactiva un deporte, se reemiten los productos que lo usan.
- **Público:** `hombre | mujer | nino | nina | unisex`, obligatorio, `unisex` por defecto.
- **`publicado_desde`:** fecha y hora en que el producto se marcó «Publicar en la web» **por primera vez**. La fija el ERP; no se edita ni cambia si se despublica y se vuelve a publicar. Los productos ya publicados antes de este cambio quedan en `null` (no hay registro de su fecha). La tienda la usa para la etiqueta «Nuevo».
- **«Oferta» = precio rebajado de lista** (decidido 2026-11-29). No es un cupón (sección 9) ni una liquidación con etiqueta propia. La tienda muestra «Oferta» y «S/ 99.90 → S/ 79.90» cuando llega `precio_anterior`.
- **`precio_anterior`** se calcula en el ERP del historial de precios de la lista base, escala 1 (`vigente_hasta`): es el precio **inmediatamente anterior**, solo si de verdad estuvo vigente (`vigente_hasta > vigente_desde`) y es **mayor** que el actual; si no, `null`. Nunca se escribe a mano. Es lo que permite mostrar el precio tachado sin incumplir la regla de INDECOPI de precio de referencia real.
- Ningún dato nuevo es costo, margen, proveedor ni stock (sección 7).
- **Contrato:** `esquema` sigue en `1` mientras la tienda no esté publicada. **Desde la publicación, un cambio incompatible sube el número** (ver `packages/contratos/CHANGELOG.md`).

### 4.2 Sobre del evento

```
{
  "id": "uuid v4",                 // único por evento
  "tipo": "precio",
  "entidad_id": "uuid del SKU",
  "version": "18342",              // entero como texto, creciente
  "ocurrido_en": "2026-12-01T15:04:05.123Z",
  "esquema": 1,                    // versión del contrato
  "datos": { ... }                 // estado completo según el tipo
}
```

- `version` sale de **una secuencia de PostgreSQL** tomada en la misma transacción que el cambio: es creciente para toda la base, así dos cambios de la misma entidad nunca empatan.
- `esquema` permite cambiar el contrato sin romper: un cambio incompatible sube el número y la tienda acepta los dos durante la transición.

### 4.3 Firma

- **HMAC-SHA256** con un secreto compartido solo entre el ERP y la tienda (variable de entorno, nunca en el código ni en logs).
- Cabecera `Aspire-Firma: t=<segundos unix>,v1=<hex>`, donde `v1 = HMAC(secreto, t + "." + cuerpo crudo)`.
- La tienda rechaza si falta la firma, si no coincide (comparación en tiempo constante) o si `t` difiere más de **5 minutos** de su hora (evita reenvíos de un mensaje capturado).
- **Rotación:** la tienda acepta dos secretos a la vez (`actual` y `anterior`); el ERP firma con el nuevo y, cuando ya no quedan envíos pendientes, se retira el anterior.

### 4.4 Idempotencia y orden (lado tienda)

- La tienda guarda los `id` ya procesados: un `id` repetido responde `200` sin hacer nada.
- Guarda la última `version` aplicada por (`tipo`, `entidad_id`): un evento con `version` menor o igual **se ignora** (llegó tarde o repetido). Por eso no importa el orden de llegada.
- Un evento que no pasa el esquema Zod se rechaza con `422` y queda registrado en la tienda; el ERP no lo reintenta (no se arregla reintentando) y lo marca `fallido` con alerta.

### 4.5 `outbox` y reintentos (lado ERP)

- El evento se escribe en `outbox` **dentro de la misma transacción** que el cambio. Si la transacción se revierte, no hay evento; si se confirma, el evento existe aunque el worker esté apagado.
- Lo escribe `core/tienda` al ser llamado por los servicios de catálogo, inventario y pedidos (regla de oro 1: ningún módulo escribe en la tabla de otro).
- `apps/worker` toma los pendientes en orden de `version`, en lotes (propuesta: hasta 100 por envío a `POST /api/eventos` de la tienda) y los marca `enviado` con la respuesta.
- **Reintentos** si la tienda no responde o responde `5xx`: a 1 min, 5 min, 15 min, 1 h y luego cada 6 h, hasta 24 h. Pasado eso queda `fallido` con alerta; la reconciliación de la noche lo corrige igual.
- Varios cambios seguidos de la misma entidad antes de enviarse: se envía solo el de mayor `version` (los anteriores se marcan `reemplazado`). Así un día de muchas ventas no genera miles de eventos de disponibilidad del mismo SKU.
- El ERP sigue funcionando igual con la tienda caída: el POS nunca espera a la web.
- La `outbox` no se borra a mano; se depura lo `enviado` o `reemplazado` con más de 30 días (una vez al día, desde el worker).

### 4.5b Envío por lotes y respuesta (implementado en la W1b3b, 2026-11-29)

Es el contrato que `Aspire-Shop` implementa en `POST /api/eventos`. Los esquemas están en `packages/contratos` (`solicitudEventos` y `respuestaEventos`).

- **Solicitud:** `{ "eventos": [ <sobre del evento>, … ] }`, de 1 a 100 eventos y sin `id` repetidos. La firma (sección 4.3) cubre el cuerpo crudo completo. El ERP no sigue redirecciones y espera la respuesta hasta 10 s.
- **Respuesta `200`:** `{ "resultados": [ { "id", "resultado", "motivo"? } ] }`, un resultado por evento:
  - `aplicado`: se guardó. `duplicado`: ese `id` ya se había procesado. `ignorado`: llegó una `version` menor o igual a la ya aplicada. Los tres dejan el evento `enviado`.
  - `rechazado` (con un `motivo` corto, sin datos personales): no pasa el esquema. No se reintenta; queda `fallido` con alerta.
  - Un evento que falta en la respuesta, o una respuesta que no cumple el esquema, se reintenta: el ERP nunca da por enviado lo que la tienda no confirmó.
- **Otros estados:** `401` (firma o secreto), `5xx`, `429`, cualquier otro o sin respuesta: se reintenta con el calendario de arriba. **`422` del lote entero** (la tienda no entendió la solicitud: copias distintas del contrato): todos los eventos del lote quedan `fallido` sin reintento, como en la sección 4.4; la reconciliación nocturna corrige lo perdido.
- **Configuración del worker** (`.env`): `TIENDA_EVENTOS_URL` (https; http solo hacia localhost y fuera de producción; sin usuario ni clave), `TIENDA_SECRETO_FIRMA` (mínimo 16 caracteres) y, opcionales, `TIENDA_INTERVALO_SEGUNDOS` (1 a 60, por defecto 5) y `TIENDA_TIMEOUT_SEGUNDOS` (1 a 30, por defecto 10). Sin URL, el publicador no arranca y los eventos quedan pendientes.
- El worker revisa cada 5 s y, si hay atraso, envía hasta 10 lotes seguidos por tanda; si la tienda no contesta, espera a la próxima. El registro del worker solo lleva ids, tipos y conteos: nunca el secreto, la firma, la URL ni los datos de los eventos.
- Los relojes del ERP y de la tienda deben estar sincronizados (la ventana de la firma es de 5 minutos).

### 4.6 Disponibilidad (decidido 2026-11-28, puntos 5 y 6)

- **La web vende del almacén central y de las tiendas**, solo de locales activos (2026-12-27, `recojo-tienda.md` sección 7). En cada almacén el disponible es, como en la E5b, **existencia − reservas activas**.
- **Cada tienda física se guarda 1 unidad por SKU** que la web no ofrece, para no dejar vacío el exhibidor. El central se ofrece completo.
  - **Disponible web** de un SKU = disponible del central + la suma, por cada tienda, de `máx(0, disponible de la tienda − 1)`.
  - Ejemplo: central 0, tienda 1 con 2 pares, tienda 2 con 1 par → disponible web = 0 + 1 + 0 = **1**.
  - La unidad guardada es un parámetro de Empresa (hoy 1), no un número escrito en el código.
- **Nivel que ve la clienta:** `agotado` con 0, `ultimas` («Últimas unidades») con **1 a 3**, `disponible` con 4 o más. El evento solo se emite cuando **cambia el nivel**, no cada vez que cambia la cantidad.
- Lo publicado es **informativo**: el disponible real se vuelve a calcular y se reserva al crear el pedido (sección 5.3).
- El vencimiento de una reserva no tiene transacción propia: la tarea que vence reservas (E5b) recalcula el nivel del SKU liberado y emite el evento si cambió.

### 4.7 Fotos (decidido 2026-11-28, punto 7)

- **Foto principal en el ERP, una por producto y color** (la zapatilla roja y la azul tienen cada una la suya). Sirve también al ERP: miniatura en la búsqueda del POS, hoja de despacho y para que la vendedora online la mande por chat (esos usos se construyen después, con su entrega).
- **Fotos extra** (otros ángulos, modelo puesto) y textos de la web: solo en `Aspire-Shop`, ligadas al id del producto y del color.
- El ERP guarda la foto en **almacenamiento de archivos** (bucket privado compatible con S3), nunca en la base; la base guarda la clave del archivo, su hash, ancho y alto.
- Al subirla: JPG, PNG o WebP; máximo 5 MB; se valida el tipo por el contenido (no por la extensión); se **borran los metadatos** (EXIF, que pueden traer la ubicación del celular) y se guarda una versión reducida.
- El evento `producto` lleva por color `foto_principal: { id, hash, ancho, alto }`. La tienda la descarga **una vez** con `GET /v1/fotos/{id}` (con su token) y la sirve desde su CDN: el ERP no queda abierto a internet. Si el hash cambia, la vuelve a descargar.
- Cambia el alcance de `catalogo.md` («Fotos y catálogo web: Fase 2»): se registra ahí como cambio fechado.
- **Dónde se guardan (decidido 2026-12-09):** bucket **aparte** del de los backups, en **Cloudflare R2** (`aspire-fotos`, privado, con su propia llave solo para el ERP). El código usa una **interfaz de almacenamiento**: carpeta en local, R2 en producción. En la base va la clave del archivo, nunca la URL; un archivo no se sobrescribe (una foto nueva es un archivo nuevo, con el hash en su nombre) y las reemplazadas se borran a los 90 días por una regla del bucket.

## 5. API tienda → ERP (`apps/api`)

### 5.1 Reglas comunes

- Prefijo `/v1`. JSON. Autenticación con **token de servicio** (sección 11). Cada cuerpo y cada respuesta tiene su esquema en `packages/contratos`.
- Errores con un código estable y un mensaje en español: `{ "error": "sin_stock", "mensaje": "No hay stock suficiente de este SKU", "detalle": {...} }`.
- La API **no tiene reglas propias**: valida con Zod y llama a `core/tienda`, que usa las funciones públicas de catálogo, inventario, clientes y pedidos.

### 5.2 `POST /v1/disponibilidad` (consulta, no reserva)

Para el carrito y el resumen antes de pagar. Entra una lista de `{ sku_id, cantidad }` (máximo 50 líneas); sale por línea el precio vigente que cobraría el ERP (desde 1 unidad), su nivel (sección 4.6) y si el pedido completo **cabe en un solo almacén** (sección 5.3). Nunca devuelve cantidades ni de qué almacén saldría. No reserva nada.

**Cambio aprobado el 2026-12-27 (`recojo-tienda.md`, R2):** para el recojo, sí dice por cada tienda activa si tiene el carrito completo (sí o no, sin cantidades).

### 5.3 `POST /v1/pedidos` (crea el pedido y reserva)

**Casos de prueba, migración 0039 y cambios al contrato:** `pedido-web.md` (entregas 4.1 y 4.2, 2026-12-12).

- Cabecera **`Idempotency-Key`** (UUID que la tienda genera por intento de compra) obligatoria.
- **Cuerpo:** id del pedido en la tienda; líneas `{ sku_id, cantidad, precio_unitario_esperado }`; cliente (sección 6); comprobante (`boleta` o `factura`, con RUC y razón social si es factura); entrega (`despacho` con dirección, distrito, provincia y departamento, o `recojo` con el local); cupón (código, opcional); `costo_envio_esperado` y `total_esperado`.
- **El ERP decide todo de nuevo:** precio de cada línea con la función de catálogo, cupón (sección 9), envío (sección 10), IGV y total. Lo que mandó la tienda solo sirve para **comparar**.
- **Respuestas:**
  - `201`: pedido creado (`PW-000001`), stock reservado **todo o nada** con `vence_en`, montos confirmados por línea y total.
  - `409 precio_cambio`: algún precio, el envío o el cupón no coincide con lo esperado. Devuelve los montos vigentes; **no reserva nada**. La tienda muestra el cambio y la cliente vuelve a confirmar.
  - `409 sin_stock`: alguna línea no alcanza. Devuelve el nivel por línea (no la cantidad); no reserva nada.
  - `409 sin_almacen_unico`: hay stock de todo, pero ningún almacén tiene el pedido completo. La tienda avisa en el carrito («Estos productos se envían por separado») y la clienta los compra en dos pedidos.
  - `422`: el cuerpo no pasa el esquema, o el cupón no es válido (sección 9) con su motivo.
- **Idempotencia:** el ERP guarda la clave con el hash del cuerpo y la respuesta. La misma clave con el mismo cuerpo devuelve **la misma respuesta** sin crear otro pedido (un reintento por corte de red no duplica). La misma clave con otro cuerpo responde `422 clave_reutilizada`. Las claves se guardan 30 días (propuesta).
- **Concurrencia:** la reserva usa el mismo candado y la misma `reserva_stock` que la E5b (`origen = 'pedido_web'`). Dos compras simultáneas del último SKU: una recibe `201` y la otra `409 sin_stock`.
- **De qué almacén sale (decidido 2026-11-28, punto 5):** un pedido sale de **un solo almacén** (misma regla que la E5b). En un despacho, el ERP elige solo: **el central** si alcanza para todo el pedido; si no, **la tienda que tenga todo** respetando la unidad guardada (sección 4.6); entre dos tiendas que alcancen, la que tenga más unidades del pedido. En un recojo, el almacén es el del local elegido (con la misma unidad guardada).
- **Despacho desde una tienda física (decidido, punto 5):** al reservarse, el ERP avisa a la tienda de ese almacén; la encargada o vendedora **retira la prenda del exhibidor**, la empaca y la marca despachada cuando el courier o motorizado la recoge en la tienda. Pide dar a `encargada` y `vendedora` una acción de despacho limitada a su tienda (permiso nuevo, **revisión manual**; se cierra con el punto 27).
- **Duración de la reserva web (decidido 2026-11-28, punto 8): 30 minutos** (`vence_en = creación + 30 min`), con el mismo límite exacto de la E5b: a los 29 min 59 s vale; a los 30 min 00 s ya no.

### 5.3b `POST /v1/envio/cotizacion`

Costo y plazo del envío antes de pagar, con la misma función que usa el pedido. Detalle en `envios.md`, sección 7 y sus notas de implementación.

### 5.4 `POST /v1/pedidos/{id}/cancelar`

La tienda avisa que la cliente abandonó o el pago fue rechazado del todo: el ERP libera la reserva y el uso del cupón. Idempotente (cancelar dos veces responde igual).

### 5.5 Pago (W6, solo la puerta)

- El pago lo confirma el ERP con la misma función de la E5b (`confirmado_por = 'automatico'`): crea la `venta` con `canal = 'web'`, consume la reserva, mueve el kardex y encola el comprobante.
- Quién recibe el webhook de la pasarela (la tienda o el ERP) y cómo el ERP verifica el pago con la pasarela se decide con la pasarela (antes de W6). **Regla fija desde ya:** el ERP no confirma un pago solo porque la tienda lo dice; lo verifica contra la pasarela o contra un webhook firmado.
- **Pago que llega con la reserva vencida (decidido, punto 9): igual que el chat** (`pedidos-mensaje.md`, sección 7). El ERP intenta reservar de nuevo el mismo stock: si alcanza, confirma el pedido; si no, el pago **se devuelve por la pasarela** y el pedido se cancela con motivo «pago tardío sin stock». Cómo se pide la devolución a la pasarela se define con ella (W6).

### 5.6 Otras rutas (después)

Puntos y compras del cliente (W8 y W9) con su propia spec. La instantánea de la reconciliación: sección 8.

## 6. Cliente por documento

**Cambio aprobado el 2026-12-12 (`pedido-web.md`, PW2):** la ficha se busca o se crea **al confirmarse el pago**, no al recibir el pedido; hasta entonces el pedido guarda el documento y el contacto, y la API no toca la tabla `cliente`.

- Al recibir el pedido, `core` busca el cliente por (`tipo_documento`, `numero_documento`). Si existe (ya compró en tienda), **se reutiliza**; si no, se crea con canal de origen `web`.
- Se guarda `cliente_web_id` (el id de la cuenta en la tienda) para vincularlos; **ver compras de tienda física** exige además el código de verificación de la W8.
- **La ficha se actualiza desde la web, con historial (decidido 2026-11-28, punto 11; cambio del mismo día):** el teléfono, el correo y la dirección que llegan de la web se guardan en el pedido y, **al confirmarse el pago** (no al crear el pedido), actualizan la ficha del cliente en el ERP.
  - Lo anterior **no se pierde**: cada cambio queda en el historial de contactos del cliente y en la auditoría (quién: «web», pedido, antes y después), y se puede revertir desde el ERP.
  - Resguardo: como cualquiera puede escribir un DNI ajeno, el código de verificación de la W8 (ver compras de tienda) se envía al contacto que la ficha tenía **antes** del cambio web; un contacto que llegó por la web no sirve para verificarse hasta que el ERP lo confirme. Se detalla en la spec de la W8 y del módulo de clientes (E5).
  - Un cliente **nuevo** se crea con los datos del pedido.
- **Documento siempre (decidido, punto 10):** todo pedido web exige **DNI, carné de extranjería o RUC**; la web no vende a «VARIOS». Factura exige RUC (`pos.md`). El esquema de `POST /v1/pedidos` rechaza un pedido sin documento.
- Solo se envían al ERP los datos necesarios (Ley 29733): documento, nombre, correo y teléfono, y la dirección solo en despacho. La tienda envía también si la cliente dio su consentimiento y cuándo.

## 7. Costos y márgenes nunca salen

- Ningún evento ni respuesta de la API contiene costo, costo promedio, valor unitario de compra, margen, proveedor ni stock por almacén. Única salvedad (2026-12-27, `recojo-tienda.md` R2): el sí o no por tienda para el recojo.
- Las respuestas se arman con **tipos propios de `packages/contratos`** (esquemas Zod `.strict()`), nunca devolviendo filas de la base ni objetos de `core` completos.
- **Pruebas:** (1) cada esquema de salida rechaza un campo de más; (2) una prueba recorre todos los esquemas de salida y falla si alguna clave contiene `costo`, `margen`, `valor_unitario` o `proveedor`; (3) prueba de la API: un SKU con costo cargado no lo devuelve en ninguna ruta.
- Una venta web bajo costo (por ejemplo con un cupón grande) se detecta **dentro del ERP**; la respuesta a la tienda nunca dice el costo (sección 14, punto 19).
- Si la tienda recibe un dato con costo o margen, es un error del contrato: lo rechaza y lo reporta (regla 4 de `Aspire-Shop`).

## 8. Reconciliación nocturna

- Todos los días a las **03:00 de Lima** (propuesta) la tienda pide `GET /v1/catalogo/instantanea` (paginada) con el estado y la `version` vigentes de cada entidad publicada: productos, precios, disponibilidad y tarifas.
- La tienda compara con su copia:
  - si la `version` del ERP es mayor o la tienda no tiene la entidad, **aplica la del ERP**;
  - si la tienda tiene una entidad que el ERP ya no publica, la oculta;
  - nunca gana la copia de la tienda.
- Cada diferencia corregida se registra y genera una **alerta** con el resumen (cuántas y de qué tipo). Diferencias todas las noches significan que se están perdiendo eventos: se investiga.
- **Alertas (decidido 2026-11-28, punto 29):** **aviso en el encabezado del ERP** (como la cola pausada de facturación) para **`admin` y `operaciones`**, y **correo** a los mismos cuando exista el correo transaccional (W2). Se avisa por: eventos en `fallido`, un evento rechazado por esquema (`422`) y una reconciliación con diferencias o que no corrió.
  - Como la reconciliación corre en la tienda, la tienda informa su resultado al ERP con `POST /v1/reconciliacion` (fecha, cuántas diferencias por tipo, sin datos personales). Si a las 06:00 de Lima no llegó el resultado del día, el ERP avisa «La reconciliación de la web no corrió».
  - El aviso muestra cuántas y de qué tipo; se marca como visto, no se borra.
  - **Agregado al implementar (entrega 1.3, 2026-12-10):** el aviso de eventos `fallido` (incluye los rechazados con `422`) es una franja ámbar en el encabezado para `admin` y `operaciones` (permiso `tienda.eventos`): cuántos y de qué tipo, y el motivo del último. Un evento `fallido` no se modifica (trigger de la migración 0025), así que «Reintentar» encola una **copia** con `version` nueva; el aviso cuenta solo los fallidos que siguen siendo el último evento de su entidad, y se apaga con la copia o con cualquier cambio posterior de esa entidad. Si la copia vuelve a fallar, el aviso vuelve. Un fallido cuyos datos ya no pasan el contrato vigente no se copia: sigue avisando hasta que un cambio de la entidad o la reconciliación lo resuelvan. El reintento queda en la auditoría (entidad `outbox`).
- Prueba de la W3: se borra un evento a propósito y la reconciliación lo detecta y lo corrige.

### 8.1 Informe de la reconciliación en el ERP (agregado al implementar, entrega 1.6; **aprobado por Andrés el 2026-12-09** en el PR 153)

- **Qué llega:** `POST /v1/reconciliacion` con el token de la tienda: `fecha` (el día en Lima de la corrida), `corrio_en` y cuántas diferencias corrigió por tipo (`producto`, `precio`, `disponibilidad`, `tarifa_envio`). Solo conteos: ni ids ni datos personales (esquema `solicitudReconciliacion` de `packages/contratos`).
- **Se guarda** en `erp.reconciliacion_web` (migración 0034), con el token que lo mandó. Un informe no se edita ni se borra; solo se marca como visto (quién y cuándo).
- **Reintento:** la misma `fecha` y `corrio_en` otra vez no duplica (`200`, `ya_registrado`); con otros conteos es `409 clave_reutilizada`. Otra corrida el mismo día (otro `corrio_en`) es otro informe.
- **Se rechaza** (`422 solicitud_invalida`) una `fecha` posterior al día de hoy en Lima o un `corrio_en` más de 5 minutos en el futuro.
- **«No corrió»:** desde las **06:00 de Lima** se espera el informe de ese día; antes de las 06:00, el del día anterior. Si el último informe es más viejo, el encabezado dice «La reconciliación de la web no corrió» y la fecha del último. Se apaga solo cuando llega el informe; no se marca como visto (es un estado, no un registro).
- **Por token (cambio pedido por Andrés el 2026-12-11):** «no corrió» se mira **por cada token activo**, no por la fecha más reciente entre todos: un token que informa no tapa a otro que dejó de hacerlo (por ejemplo, al rotar el token, si el viejo sigue informando y el nuevo está roto). El aviso lista cada token atrasado: «El token <nombre> no informa desde el <fecha>».
- **Un token activo que nunca informó** avisa («El token <nombre> nunca informó») solo **pasadas 24 h desde su creación** (**aprobado por Andrés el 2026-12-11**): da tiempo a la primera corrida nocturna y detecta un token nuevo roto. Esto reemplaza la regla anterior «mientras la tienda nunca haya informado no se avisa»; si la web aún no existe o se apaga, su token se desactiva. Solo cuentan los **tokens activos**: desactivar un token apaga su aviso. Las diferencias sin ver no cambian: se suman entre todos los tokens activos.
- **«Con diferencias»:** los informes con al menos una diferencia que nadie marcó como vistos: cuántos informes, cuántas diferencias por tipo y la fecha del último. «Marcar como visto» los marca todos a la vez y queda en la auditoría (entidad `reconciliacion_web`).
- Lo ven y lo marcan `admin` y `operaciones`, con el mismo permiso del aviso de eventos (`tienda.eventos`); no hay permiso nuevo.
- **Casos de prueba:**
  1. Informe con 2 diferencias de precio y 1 de producto → se guarda; el aviso dice «3 diferencias» (precios: 2 · productos: 1); al marcarlo visto, el aviso se va y la auditoría lo registra.
  2. Informe con 0 diferencias → no hay aviso de diferencias.
  3. Último informe del 9 a las 03:00; a las 05:59 del 10 (Lima) no hay aviso; a las 06:00 del 10 dice «no corrió» y el último es del 9. Llega el del 10 → se apaga.
  4. Sin ningún informe (o solo de tokens desactivados) → sin aviso a ninguna hora. _(Cambiado y aprobado por Andrés el 2026-12-11: un token activo sin informes avisa pasadas 24 h desde su creación; ver caso 8.)_
  5. El mismo informe dos veces → una sola fila; misma clave con otros conteos → `409`.
  6. `fecha` de mañana → `422`; sin token o con token falso → `401` y no se guarda nada.
  7. La encargada no ve el aviso ni puede marcarlo (`NO_AUTORIZADO`).
  8. _(aprobado por Andrés el 2026-12-11)_ Dos tokens activos: uno informó hoy y el otro su último es de hace 3 días → el aviso nombra solo al atrasado; cuando los dos están al día → sin aviso. Si el atrasado se desactiva → no cuenta. Un token activo que nunca informó: sin aviso hasta 24 h después de creado; desde entonces «nunca informó».

## 9. Cupones y descuentos (decidido 2026-11-28, puntos 12 a 20)

**Casos de prueba, inventario de `core`, borrador de tablas y preguntas abiertas:** `cupones.md` (entrega 2.1).

**Dónde viven:** en el **ERP**, porque el ERP decide el total. La tienda solo recibe el código que escribe la clienta y lo manda en `POST /v1/pedidos`; no hay eventos de cupones (un código no se publica antes de usarse).

### 9.1 Qué es un cupón

- **Quién los crea (punto 12):** `admin` y `gerente`, con la acción nueva `cupones.gestionar` (permiso nuevo, **revisión manual**). Cuando exista `comercial` o alguien de marketing, se le pasa la acción por migración.
- **Tipos (punto 13):** **porcentaje** (VERANO10: 10 %), **monto fijo** (BIENVENIDA20: S/ 20) y **envío gratis** (ENVIOGRATIS).
- **Alcance (punto 14):** el **pedido completo**, o solo una **categoría** o una **marca**. Nunca aplica a una línea en **liquidación**: un producto con la casilla «En liquidación» o, en caja y chat, una línea con descuento manual de motivo `liquidacion` (decidido 2026-12-09, `cupones.md` P1).
- **Límites (punto 15), todos opcionales:** fecha de inicio y fin; usos totales (los primeros 100); usos por cliente, contados **por documento** (uno por DNI); compra mínima (desde S/ 150, medida sobre lo que entra en el alcance); tope de descuento (máximo S/ 50).
- **Dónde vale (punto 18):** se marca al crearlo: **web, caja, chat** o varios. Los usos se cuentan **juntos** para todos los canales.
- **Un cupón por pedido (punto 16):** tampoco se junta envío gratis con uno de descuento.
- El código no distingue mayúsculas, es único y no se borra: se desactiva. Cada alta, cambio y desactivación queda en la auditoría.
- **Descuentos automáticos sin código (punto 20):** **después**, con su propia spec (también tocan el POS).

### 9.2 Cálculo

- Porcentaje: sobre el bruto de cada línea del alcance. Monto fijo: se reparte entre las líneas del alcance en proporción a su bruto; el último céntimo va a la línea mayor, para que la suma cuadre exacto. El tope limita el descuento total.
- **Redondeo (punto 17):** en la **web no se redondea**: se cobra el céntimo exacto (S/ 34.83). En **caja** y **chat**, el mismo cupón sigue la regla del POS: el total con descuento sube a S/ 0.10 (`pos.md`). Es la misma función de `core` con el redondeo como parámetro del canal.
- Envío gratis: el costo de envío del pedido queda en S/ 0.00. La **venta** guarda la línea de envío con su bruto, un descuento igual y total S/ 0.00 (motivo `cupon`), para que el reporte de envíos lo registre; el **comprobante no lleva línea de envío** (decisión de Andrés, 2026-12-11: «Sin línea de envío»; antes decía que la línea se emitía con descuento total).
- El descuento queda en la línea de venta como en el POS (`descuento`, `descuento_motivo = 'cupon'` y el cupón usado). No cuenta contra el tope manual por rol: lo aprobó quien creó el cupón.

### 9.3 Bajo costo (punto 19 y regla «venta bajo costo solo con aprobación de `admin`»)

- Al guardar un cupón, el ERP calcula si deja productos de su alcance **bajo su costo actual**. Si es así, lo avisa y:
  - si lo guarda un **`admin`**, eso cuenta como su aprobación;
  - si lo guarda un **`gerente`**, el cupón queda **inactivo hasta que un `admin` lo apruebe** (en `/ventas/por-aprobar`). La regla de oro no cambia (decidido 2026-11-28).
- Como el costo cambia después (costo promedio), al crear el pedido el ERP vuelve a mirar: si una línea quedaría bajo costo y el cupón **no** tiene aprobación de `admin` para bajo costo, el cupón **no aplica a esa línea** y la tienda muestra «Este producto no participa de la promoción». La clienta nunca ve el costo.

### 9.4 Confirmación al pagar

- El ERP valida el código (vigente, canal, usos libres, mínimo, alcance) y calcula el descuento por línea. Si es válido, **reserva un uso** junto con el stock: se consume al confirmar el pago y se libera si el pedido vence o se cancela. Dos clientas con el último uso: gana una, igual que con el último SKU.
- Si el cupón dejó de valer entre el carrito y el pago, `422 cupon_invalido` con el motivo («Este cupón ya venció», «Ya usaste este cupón», «Tu compra no llega al mínimo de S/ 150»).
- Para probar el cupón en el carrito sin crear pedido: `POST /v1/disponibilidad` acepta el código y devuelve el descuento que daría (sin reservar uso).

## 10. Costo de envío y entrega (decidido 2026-11-28, puntos 21 a 26)

**Spec con casos de prueba:** `envios.md` (entrega 3.1, 2026-12-11).

**Dónde vive:** el **tarifario está en el ERP** (el ERP confirma el total) y se publica a la tienda con eventos `tarifa_envio`, para que la tienda muestre el costo y el plazo antes de pagar sin llamar al ERP. Al crear el pedido, el ERP lo vuelve a calcular; si cambió, `409 precio_cambio`.

### 10.1 Zonas y tarifas

- **Zonas (punto 21):** los distritos de **Lima Metropolitana y Callao se agrupan en zonas** (por ejemplo, «Lima centro» S/ 10 y «Lima lejana» S/ 15) y las **provincias tienen una tarifa por departamento** (por ejemplo, Arequipa S/ 25). Cada distrito de Lima y Callao pertenece a una sola zona; un departamento sin tarifa no admite despacho (la tienda lo avisa).
- **Envío gratis (punto 22):** cada zona tiene un **monto opcional** desde el que el envío es gratis (por ejemplo, Lima desde S/ 199; provincias sin envío gratis). Se mide sobre el total de productos **después del cupón**.
- **Plazo (punto 25):** cada zona lleva su plazo en **días hábiles** («1 a 2 días hábiles»), que la clienta ve antes de pagar.
- Los montos y plazos los carga `admin` en el ERP (acción `envios.gestionar`, nueva, **revisión manual**). La tarifa nunca se edita: cambiarla cierra la vigente y crea otra, como los precios (`catalogo.md`). Montos con IGV, múltiplos de S/ 0.10, en `numeric(14,2)`.
- Evento `tarifa_envio`: zona, nombre, distritos o departamento, tarifa, monto de envío gratis y plazo.

### 10.2 Cómo se cobra

- El envío va **en el mismo comprobante como línea de servicio gravada** (unidad `ZZ`, sin SKU, sin costo ni kardex), la misma regla aprobada para los pedidos por mensaje (`pedidos-mensaje.md`, sección 9). Con envío gratis por cupón, el comprobante **no lleva línea de envío**; la venta la guarda en S/ 0.00 con motivo `cupon` (decisión de Andrés, 2026-12-11, `cupones.md` sección 7; reemplaza «la línea se emite con descuento total»). El envío gratis por monto se define en la entrega 3.1.
- **Sin contraentrega (punto 26):** se paga al comprar; la reserva y el pago van juntos y ningún motorizado cobra dinero.

### 10.3 Quién entrega

- **Punto 24:** en **Lima y Callao, motorizado** (propio o por aplicativo); en **provincias, courier**. Como en el chat, al despachar se anotan quién entregó (motorizado o courier) y el número de guía; el ERP no se integra con ningún courier en esta versión.
- Desde el central lo despacha logística (`operaciones`); desde una tienda física, la propia tienda (sección 5.3).

### 10.4 Recojo en tienda (punto 23)

- Cómo recibe la web los locales, su horario y en cuál alcanza el pedido: `recojo-tienda.md` (aprobada 2026-12-27).
- Se puede recoger en **las dos tiendas físicas**; sin costo de envío. La reserva se hace en el almacén de esa tienda, como en la E5b.
- El pedido pagado se guarda **7 días**. Al **día 5** sin recoger se le recuerda a la clienta (por correo, cuando exista el correo transaccional). Al **día 7** se cancela y se devuelve el dinero; como la venta y el comprobante se emitieron al pagar, la devolución usa la **nota de crédito** de siempre (`pos.md`) y el reembolso por la pasarela (W6). Si la clienta avisa, se puede coordinar fuera del ERP antes del día 7.

## 11. Seguridad de la frontera

- **Token de servicio** para la tienda: se guarda en el ERP solo su hash; se envía como `Authorization: Bearer`. Se puede rotar con dos tokens válidos durante el cambio. Es distinto del secreto que firma los eventos.
- `apps/api` solo acepta la red de la tienda (red de Docker o IP de la tienda); el ERP sigue restringido (IP o VPN). Las bases no tienen puertos abiertos.
- **Límite de solicitudes** por token y por ruta (más estricto en `POST /v1/pedidos`), tamaño máximo de cuerpo y tiempo máximo de respuesta.
- Zod en toda entrada; consultas solo por Drizzle.
- Logs sin tokens, firmas, documentos, nombres, teléfonos ni direcciones (solo ids).
- **Revisión manual** en cada PR de esta frontera: toca pagos, datos personales y la comunicación con la tienda.

## 11b. Pedidos web en el ERP y permisos (decidido 2026-11-28, puntos 27 y 28)

- **Misma bandeja que el chat (punto 27):** los pedidos web aparecen en «Ventas y caja» → «Pedidos» con canal `web`, con los mismos estados y pantallas de `pedidos-mensaje.md`. No se crea otra bandeja.
- **Serie propia web (punto 28):** un local virtual «web» con su serie de boleta y factura (por ejemplo, B004 y F004), como la de chat. Separa las ventas web en el registro de ventas. En producción se registra con el contador; en el seed demo se crea con el local.
- **Permisos** (matriz en `core`; **revisión manual**):

| Acción                                                                             | admin | operaciones | encargada | vendedora | ventas_online | gerente | contador | compras |
| ---------------------------------------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :-----------: | :-----: | :------: | :-----: |
| `pedidos.ver` (pedidos web, con datos de entrega)                                  |   ✔   |      ✔      |     L     |     L     | ✔ (solo ver)  |    ✔    |    —     |    —    |
| `pedidos.despachar` (central)                                                      |   ✔   |      ✔      |     —     |     —     |       —       |    —    |    —     |    —    |
| `pedidos.despachar_tienda` (**nueva**: pedido web que sale del stock de su tienda) |   ✔   |      —      |     L     |     L     |       —       |    —    |    —     |    —    |
| `pedidos.entregar_recojo` (en su tienda)                                           |   ✔   |      —      |     L     |     L     |       —       |    —    |    —     |    —    |
| `cupones.gestionar` (**nueva**)                                                    |   ✔   |      —      |     —     |     —     |       —       |    ✔    |    —     |    —    |
| `envios.gestionar` (**nueva**: zonas, tarifas y plazos)                            |   ✔   |      —      |     —     |     —     |       —       |    —    |    —     |    —    |

- `L` = limitado a su tienda (rol × tienda × acción, verificado en el servidor). La encargada y la vendedora ven solo los pedidos web de su tienda (despacho desde su stock o recojo ahí).
- `ventas_online` ve los pedidos web (para responder consultas por chat) pero no los edita, no los cancela ni los despacha.
- Un pedido web no lo arma nadie del ERP: lo crea la tienda por la API. Su pago lo confirma la pasarela (W6), no una persona.
- El cupón de `gerente` que deja productos bajo costo necesita la aprobación de `admin` (sección 9.3).

## 12. Cambios al modelo del ERP (vista previa; se detallan en cada entrega)

- **`outbox`:** `id`, `tipo`, `entidad_id`, `version` (`bigint` de secuencia), `esquema`, `datos` (`jsonb`), `estado` (`pendiente` | `enviado` | `reemplazado` | `fallido`), `intentos`, `proximo_intento_en`, `ultimo_error` (sin datos personales), `enviado_en`, `created_at`.
- **`token_servicio`:** `nombre`, `hash`, `activo`, `creado_en`, `ultimo_uso_en`.
- **`clave_idempotencia`:** `clave`, `ruta`, `hash_cuerpo`, `respuesta`, `creada_en`, `vence_en`.
- **`pedido_web`** y **`pedido_web_linea`:** como `pedido_mensaje` (estados, almacén de origen, entrega, `costo_envio`, `venta_id`) más `pedido_tienda_id`, `cliente_web_id` y el cupón.
- **`reserva_stock`:** ya prevé `origen = 'pedido_web'` (E5b).
- **`cupon`** (borrador de la migración 0035 en `cupones.md`, sección 6): `codigo` (único, sin distinguir mayúsculas), `tipo` (`porcentaje` | `monto_fijo` | `envio_gratis`), `valor`, alcance (`pedido` | `categoria` | `marca` y su id), canales, `vigente_desde`, `vigente_hasta`, `usos_maximos`, `usos_por_cliente`, `compra_minima`, `tope_descuento`, `aprobado_bajo_costo_por`, `activo`, `created_by`. **`cupon_uso`:** `cupon_id`, documento del cliente, pedido o venta, `estado` (`reservado` | `consumido` | `liberado`), `vence_en`. Dinero en `numeric(14,2)`.
- **`zona_envio`:** `nombre`, `tipo` (`lima_callao` | `departamento`), `activo`; **`zona_envio_distrito`** (cada distrito de Lima y Callao en una sola zona) o el departamento; **`tarifa_envio`** con historial: `tarifa`, `envio_gratis_desde` (nulo = sin gratis), `plazo_dias_min`, `plazo_dias_max`, `vigente_desde`, `vigente_hasta`.
- **`producto`:** `publicado_web` (`boolean`, `false` por defecto; punto 2); `publico` (`unisex` por defecto) y `publicado_desde` (2026-11-29). **`deporte`** (`nombre`, `orden`, `activo`) y **`producto_deporte`** (2026-11-29).
- **`producto_foto`:** `producto_id`, `color_id`, clave del archivo, `hash`, `ancho`, `alto`, `created_at`, `created_by`; una vigente por producto y color (sección 4.7).
- **Empresa:** parámetro de unidades que cada tienda se guarda para la web (hoy 1; sección 4.6).
- **`cliente`:** `cliente_web_id` y canal de origen; historial de contactos (`cliente_contacto_historial`: valor anterior y nuevo, origen `erp` | `web`, pedido, fecha), que se cierra con la spec de clientes (E5).
- **`venta.canal`** ya admite `web`. **`local`:** un local virtual «web» con su serie (sección 11b).
- Dinero en `numeric(14,2)` y como texto en el contrato (`"59.90"`).

## 13. Pruebas que se escriben primero

**`packages/contratos`:** cada esquema acepta un ejemplo válido y rechaza un campo de más; ningún esquema de salida tiene claves de costo o margen; los montos solo aceptan texto con 2 decimales (`"59.90"` sí; `59.9` y `"59.9"` no).
**Firma:** firma válida; cuerpo alterado en un byte; `t` a 4 min 59 s y a 5 min 1 s; secreto anterior durante la rotación.
**`outbox` (integración):** cambio de precio que se revierte no deja evento; cambio confirmado sí; dos cambios seguidos de la misma entidad envían solo el último; tienda caída → reintentos y luego `fallido`.
**Disponible web y nivel:** central 0 y tienda con 2 → 1; tienda con 1 → 0; nivel en 0, 1, 3 y 4 unidades; un cambio de cantidad que no cambia el nivel no emite evento.
**Origen del pedido:** central con todo → central; central sin una línea y tienda con todo → tienda; dos tiendas que alcanzan → la de más unidades; nadie con todo → `409 sin_almacen_unico`; la unidad guardada no se vende por la web.
**Fotos:** archivo que dice ser JPG y no lo es; más de 5 MB; la foto guardada ya no tiene EXIF.
**Idempotencia (tienda):** mismo `id` dos veces; `version` menor después de una mayor.
**`POST /v1/pedidos` (integración):** reintento con la misma clave no duplica; misma clave con otro cuerpo; precio cambiado entre carrito y pago; dos compras simultáneas del último SKU; pedido de tres líneas donde falla la última (no reserva ninguna); cliente existente por DNI reutilizado; cliente nuevo creado; factura sin RUC rechazada.
**Cupones (TDD en `core`; casos con montos en `cupones.md`, sección 4):** porcentaje y monto fijo repartido entre líneas (la suma cuadra al céntimo); tope exacto y un céntimo por encima; compra mínima justa y un céntimo por debajo; línea en liquidación excluida; alcance por categoría y por marca; mismo cupón con redondeo web (céntimo exacto) y de caja (sube a S/ 0.10); segundo cupón rechazado; uso por DNI repetido; último uso en dos pedidos simultáneos; cupón vencido entre carrito y pago; cupón de gerente bajo costo inactivo hasta aprobar; línea que cae bajo costo después de creado el cupón.
**Envío (TDD en `core`):** distrito de Lima en su zona; departamento sin tarifa rechazado; envío gratis justo en el monto y un céntimo por debajo, medido después del cupón; cupón de envío gratis; recojo sin envío; tarifa vigente en la fecha del pedido; recojo al día 7 cancelado y al día 6 no.
**Reconciliación (W3):** evento perdido a propósito se detecta y se corrige. Del lado del ERP, los casos de la sección 8.1.

## 14. Revisión

Respuestas de Andrés (2026-11-28):

1. Framework de `apps/api`: **Hono** (aprobado). Descartadas: rutas de Next.js en `apps/erp` (comparte despliegue con el ERP, contra la ADR 0019), Fastify (más grande de lo necesario) y `node:http` a mano (más código de seguridad propio). En Node usa `@hono/node-server`; la lista exacta de paquetes se justifica en la W1c.
2. Qué se publica: **casilla «Publicar en la web» por producto, desmarcada por defecto** (sección 4.1).
3. Escalas por volumen: **la web vende solo al precio desde 1 unidad**; el volumen va por chat o en tienda (secciones 2 y 4.1).
4. Listas de clubes y colegios: **fuera de la web por ahora** (sección 2).
5. Almacén: **la web vende del central y de las tiendas** (sección 4.6). Seguimiento, también aprobado:
   - 5a. Origen: **el central primero** si tiene todo el pedido; si no, la tienda que tenga todo; si ningún almacén tiene todo, se avisa en el carrito (sección 5.3).
   - 5b. Despacho desde una tienda: **la tienda lo empaca** y el courier o motorizado lo recoge ahí (sección 5.3).
   - 5c. **Cada tienda se guarda 1 unidad por SKU** que la web no ofrece (sección 4.6).
6. Stock: **niveles** («Disponible», «Últimas unidades» con 3 o menos, «Agotado»), nunca la cantidad (sección 4.6).
7. Fotos: **foto principal en el ERP, una por producto y color**; las fotos extra (ángulos, modelo puesto) en la tienda. Recomendado y aceptado tras explicar que la principal también sirve al ERP (POS, hoja de despacho, chat) y que la tienda la descarga una vez por la API para servirla desde su CDN (sección 4.7).

8. Alertas: **aviso en el encabezado del ERP y correo** cuando exista el correo transaccional; las ven **`admin` y `operaciones`** (sección 8).

Tercera ronda (2026-11-28): 8. Reserva web: **30 minutos** (sección 5.3). 9. Pago tardío: **igual que el chat**; sin stock, se devuelve por la pasarela (sección 5.5). 10. Documento: **siempre** DNI, carné de extranjería o RUC; sin «VARIOS» en la web (sección 6). 11. Ficha del cliente: ~~los datos de la web quedan solo en el pedido~~. **Cambio de Andrés (2026-11-28): la ficha se actualiza también en el ERP**, al confirmarse el pago, con historial y auditoría; el código de la W8 va al contacto anterior al cambio web (sección 6).

Cuarta ronda, cupones (2026-11-28): 12. Quién crea: **`admin` y `gerente`** (sección 9.1). 13. Tipos: **porcentaje, monto fijo y envío gratis**. 14. Alcance: **pedido completo, categoría o marca**; nunca liquidación. 15. Límites: **fechas, usos totales, usos por DNI, compra mínima y tope**. 16. **Un cupón por pedido.** 17. Redondeo: **en la web no se redondea** (céntimo exacto); en caja y chat sigue la regla del POS (sección 9.2). 18. Canales: **se elige por cupón** (web, caja, chat); los usos se cuentan juntos. 19. Bajo costo: **vale lo aprobado al crear el cupón**. Al notar el choque con la regla «bajo costo solo con `admin`»: un cupón de `gerente` que deja productos bajo costo queda **inactivo hasta que `admin` lo apruebe**; la regla no cambia (sección 9.3). 20. Descuentos automáticos sin código: **después**, con su propia spec.

Quinta ronda, envío (2026-11-28): 21. Zonas: **grupos de distritos en Lima y Callao, y tarifa por departamento** en provincias (sección 10.1). 22. Envío gratis: **monto opcional por zona**, medido después del cupón. 23. Recojo: **en las dos tiendas; se guarda 7 días**, con recordatorio al día 5 (sección 10.4). 24. Entrega: **motorizado en Lima y Callao, courier en provincias** (sección 10.3). 25. Plazo: **por zona**, en días hábiles. 26. Contraentrega: **no**.

Sexta ronda (2026-11-28): 27. Pedidos web en el ERP: **misma bandeja que el chat**, con los permisos de la sección 11b. 28. Serie: **propia para la web**, en un local virtual «web» (sección 11b). 30. Puntos: **salen de esta puerta**; las 7 preguntas se responden antes de la E7, en su propia spec.

Reconciliación por token (2026-12-11, PR 157): 31. «No corrió» se mira **por cada token activo**; un token activo que **nunca informó** avisa «nunca informó» **pasadas 24 h desde su creación**. Reemplaza la regla «mientras la tienda nunca haya informado no se avisa» (sección 8.1, casos 4 y 8). Andrés: «sí, apruebo la regla de 24 horas».

Preguntas que había (2026-11-28); todas respondidas:

**Pedido** 8. ~~Cuánto dura la reserva web~~: respondida arriba. 9. ~~Pago que llega con la reserva vencida~~: respondida arriba. 10. ~~Cliente sin documento~~: respondida arriba. 11. ~~Datos de la ficha~~: respondida arriba.

**Cupones y descuentos** 12. ~~Quién crea los cupones~~: respondida arriba. 13. ~~Tipos~~: respondida arriba. 14. ~~A qué aplica~~: respondida arriba. 15. ~~Límites~~: respondida arriba. 16. ~~Combinar~~: respondida arriba. 17. ~~Redondeo~~: respondida arriba. 18. ~~Solo web o también caja y chat~~: respondida arriba. 19. ~~Venta bajo costo~~: respondida arriba. 20. ~~Descuentos automáticos sin código~~: respondida arriba.

**Envío** 21. ~~Zonas~~: respondida arriba. 22. ~~Envío gratis~~: respondida arriba. 23. ~~Recojo en tienda~~: respondida arriba. 24. ~~Quién entrega~~: respondida arriba. 25. ~~Plazos~~: respondida arriba. 26. ~~Contraentrega~~: respondida arriba.

**Operación en el ERP** 27. ~~Quién ve y despacha los pedidos web~~: respondida arriba. 28. ~~Serie del comprobante web~~: respondida arriba. 29. ~~Alertas~~: respondida arriba.

**Alcance de la puerta** 30. ~~Puntos~~: respondida arriba.

**Cambio 2026-11-29 (pedido de la tienda; aprobado por Andrés):** deportes, público, `publicado_desde` y `precio_anterior` (sección 4.1b). «Oferta» es un precio rebajado de lista. `publicado_desde` de lo ya publicado queda en `null`. Sin evento `deporte`.

**Decisiones del 2026-12-09 (Andrés, al aprobar `docs/roadmap-maestro.md`):**

- **Fotos:** bucket aparte en Cloudflare R2 (sección 4.7).
- **Pasarela de pago:** **Izipay**, que ya cobra con terminal en la tienda física (un contrato, un abono y una sola conciliación). Va detrás de una interfaz con simulador, como `packages/sunat`. Andrés pide las credenciales de prueba y la cotización online (comisión con IGV, plazo de abono, Amex y Diners, cuotas) antes de la ola 5. Cierra la pregunta abierta de la sección 5.5 sobre la pasarela; cómo se verifica el pago se detalla en su entrega con la documentación de Izipay.
- **Dominio y correo:** dominio **`aspire.com.pe`** (comprado en punto.pe el 2026-12-26; falta revisar la marca en INDECOPI) con DNS en **Cloudflare** (activo). El correo de la empresa solo se recibe: Cloudflare Email Routing lo reenvía a Gmail. La raíz es la tienda; `erp.` restringido por IP o VPN; `api.` solo para la tienda; `notificaciones.` para el correo del sistema. Correo transaccional con **Resend**; Brevo se evalúa para campañas del CRM.
- **Puntos (punto 30; E7):** 1 punto por cada S/ 1 pagado en dinero (sin céntimos), con IGV y después de descuentos y cupones; no suman el envío ni la parte pagada con puntos. **100 puntos = S/ 2**; mínimo 100 para canjear; con puntos se paga como máximo el 30% del pedido. Se pueden usar a los 7 días de la compra. Vencen si pasan 12 meses sin comprar. En una devolución se quitan en proporción a lo devuelto y los puntos usados vuelven; un saldo negativo se compensa con compras futuras, nunca con dinero. Un solo saldo por documento en tienda, chat y web. El canje pide un código enviado al correo o celular de la ficha. Solo DNI o carné de extranjería, con inscripción voluntaria y términos aceptados (Ley 29733). Todos los números son parámetros con historial. **Con el contador:** si el canje va como descuento en el comprobante y cómo se registra el pasivo.

- 2026-12-11: **Andrés cambia** el envío gratis por cupón en el comprobante: «Sin línea de envío». La venta guarda la línea en S/ 0.00 con motivo `cupon` y el comprobante no la lleva (secciones 9.2 y 10.2; `cupones.md` sección 7). Lo de «operación gratuita» queda para el contador (paso L2).

**Aprobación (2026-11-28):** Andrés aprueba la spec **para la W1** y la ADR 0019 (Aceptada). **Preguntas abiertas:** ninguna (2026-11-28). Spec completa: **aprobada** (2026-11-28).

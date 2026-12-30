# Módulo: envíos (entrega 3.1)

**Estado:** **aprobada por Andrés el 2026-12-11** (casos de la sección 4 y todas las propuestas E1 a E6 de la sección 8). Las reglas de negocio ya están decididas en `tienda.md`, sección 10 (puntos 21 a 26, 2026-11-28); esta spec no las cambia. Agrega lo que falta para programar con TDD: los **casos de prueba** en soles (sección 4), el permiso (sección 5), el borrador de la migración **0038** (sección 6), cómo lo consulta la tienda (sección 7) y las **preguntas** que la sección 10 no respondía (sección 8).
**Roadmap:** `roadmap-maestro.md`, sección 6.3, entrega 3.1. Con la aprobación siguen las reglas puras (TDD), la migración y los servicios.
**Relacionadas:** `tienda.md` (sección 10, reglas; 11b, permisos), `cupones.md` (envío gratis por cupón, CU-11 a CU-15, P7, P22 a P24), `pedidos-mensaje.md` (costo de envío del chat, sección 8).

## 1. Qué hace y qué decisión ayuda a tomar

El ERP guarda el **tarifario de envío**: zonas de Lima y Callao por distrito, tarifas por departamento para provincias, el monto desde el que el envío es gratis y el plazo en días hábiles. Con eso calcula cuánto cuesta enviar un pedido y lo publica a la tienda web, que lo muestra antes de pagar; al crear el pedido (ola 4), el ERP lo vuelve a calcular.

**Decisión que ayuda a tomar (ADR 0018):** cuánto se cobra por envío frente a lo que cuesta, desde qué monto conviene regalarlo y a qué zonas se vende. La lectura (envíos cobrados y regalados por zona, por monto o por cupón) sale de las líneas de envío de las ventas y queda para «Análisis» cuando haya pedidos web.

## 2. Lo que se reutiliza (leído en `main`, 2026-12-11)

| Función o tabla                                                  | Cómo la usa el envío                                                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `monto`, `comparar`, `aTexto` (`core/dinero`)                    | Todo el cálculo; nunca `number` para dinero.                                                                                                   |
| `validarEntrega` y `totalesPedido` (`core/pedidos/reglas.ts`)    | El envío del chat sigue siendo una línea de servicio `ZZ`; recojo sin envío.                                                                   |
| Reglas del cupón de envío gratis (`core/cupones`, CU-11 a CU-15) | El envío gratis por cupón descuenta la tarifa que da este módulo; si el envío ya es gratis por monto, el cupón no se aplica ni gasta uso (P7). |
| `outbox` y ganchos (`core/tienda`)                               | Evento nuevo `tarifa_envio`, igual que `producto` y `precio`.                                                                                  |
| Historial de precios (`catalogo.md`)                             | La tarifa no se edita: cambiarla cierra la vigente y abre otra.                                                                                |

## 3. Reglas

1. **Destino.** Un despacho tiene departamento, provincia y distrito (código **ubigeo del INEI**). Se resuelve así:
   - Provincia de Lima (`1501xx`) o Callao (`0701xx`): por **distrito**.
   - Resto del departamento de Lima (Cañete, Huaral, Huaura…): por el destino «**Lima provincias**» (pregunta E1).
   - Cualquier otro departamento: por **departamento** (`01` a `25`).
2. **Zona.** Cada distrito de Lima y Callao, cada departamento y «Lima provincias» pertenece **como máximo a una zona**. Una zona es de tipo `lima_callao` (agrupa distritos) o `provincias` (agrupa departamentos y «Lima provincias»); no se mezclan.
3. **Sin cobertura.** Si el destino no está en ninguna zona, la zona está inactiva o no tiene tarifa vigente, **no se despacha**: `ENVIO_SIN_COBERTURA`, «Por ahora no hacemos envíos a {lugar}». La tienda lo avisa antes de pagar.
4. **Tarifa.** Cada zona tiene una tarifa vigente: `tarifa` (con IGV, múltiplo de S/ 0.10, ≥ 0), `envio_gratis_desde` (opcional, > 0) y plazo `dias_min`–`dias_max` en días hábiles (1 ≤ min ≤ max ≤ 30). Vale la tarifa **vigente en el momento de cotizar** (`vigente_desde` incluido, `vigente_hasta` excluido).
5. **Envío gratis por monto.** Si la zona tiene `envio_gratis_desde` y el **total de productos después del cupón** (con IGV, sin el envío) es **mayor o igual**, el envío cuesta S/ 0.00 con motivo `monto`. Un céntimo debajo, se cobra entero.
6. **Envío gratis por cupón.** Si no es gratis por monto y el pedido usa un cupón de envío gratis válido, el envío queda en S/ 0.00 con motivo `cupon` (comprobante sin línea de envío, `cupones.md` P24).
7. **Recojo en tienda.** Sin zona, sin costo y sin plazo de envío. Se recoge en las dos tiendas físicas.
8. **Plazo de recojo (punto 23).** El pedido pagado se guarda **7 días calendario** en hora de Lima: el día 1 es el siguiente al pago y el pedido vence al **terminar el día 7**. El **día 5** se le recuerda a la clienta. La cancelación con nota de crédito y el reembolso por la pasarela llegan con el pago web (ola 5); en esta entrega queda la función pura (pregunta E4).
9. **Lo que ve la clienta.** Costo (o «Gratis») y plazo como texto: «1 a 2 días hábiles», o «2 días hábiles» si min = max. El ERP no calcula una fecha de llegada (no hay calendario de feriados).

## 4. Casos de prueba

Cada caso es una prueba de `core` (función pura) salvo los marcados **(integración)**. «Rechazado» = `ErrorDeNegocio` con el código indicado; en la web, `422` con ese código y mensaje. Fechas y horas en hora de Lima.

**Tarifario de los casos**

| Zona             | Tipo        | Destinos                                                                          | Tarifa | Gratis desde | Plazo |
| ---------------- | ----------- | --------------------------------------------------------------------------------- | -----: | -----------: | ----- |
| Lima centro      | lima_callao | Miraflores `150122`, San Isidro `150131`, Surquillo `150141`, Bellavista `070102` |  10.00 |       199.00 | 1 a 2 |
| Lima lejana      | lima_callao | Carabayllo `150106`, Pachacámac `150123`, Ventanilla `070106`                     |  15.00 |       199.00 | 2 a 3 |
| Sur              | provincias  | Arequipa `04`, Tacna `23`                                                         |  25.00 |            — | 3 a 5 |
| Lima provincias  | provincias  | Lima provincias                                                                   |  20.00 |            — | 2 a 4 |
| Selva (inactiva) | provincias  | Ucayali `25`                                                                      |  30.00 |            — | 5 a 7 |

Sin zona: Santa María del Mar `150138`, Loreto `16`. Cupones de `cupones.md` sección 3 (VERANO10, ENVIOGRATIS).

### 4.1 Cotizar

| #     | Entrada                                                                         | Resultado esperado                                                                                          |
| ----- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| EN-01 | Despacho a Miraflores, productos 59.90                                          | Zona Lima centro, envío **10.00**, motivo `tarifa`, plazo «1 a 2 días hábiles». Total del pedido **69.90**. |
| EN-02 | Despacho a Carabayllo, productos 59.90                                          | Lima lejana, envío **15.00**, «2 a 3 días hábiles».                                                         |
| EN-03 | Despacho a Bellavista (Callao), productos 59.90                                 | Lima centro, envío **10.00**.                                                                               |
| EN-04 | Despacho a Arequipa (provincia y distrito cualquiera de `04`), productos 500.00 | Sur, envío **25.00** (sin envío gratis), «3 a 5 días hábiles».                                              |
| EN-05 | Despacho a San Vicente de Cañete (`150501`)                                     | Lima provincias, envío **20.00**, «2 a 4 días hábiles».                                                     |
| EN-06 | Despacho a Loreto                                                               | Rechazado `ENVIO_SIN_COBERTURA`: «Por ahora no hacemos envíos a Loreto».                                    |
| EN-07 | Despacho a Santa María del Mar (distrito de Lima sin zona)                      | Rechazado `ENVIO_SIN_COBERTURA`: «… a Santa María del Mar».                                                 |
| EN-08 | Despacho a Ucayali (zona inactiva)                                              | Rechazado `ENVIO_SIN_COBERTURA`.                                                                            |
| EN-09 | Zona sin tarifa vigente (se cerró y no se abrió otra)                           | Rechazado `ENVIO_SIN_COBERTURA`.                                                                            |
| EN-10 | Ubigeo que no existe (`159999`) o departamento `15`/`07` sin distrito           | Rechazado `ENVIO_DESTINO_INVALIDO`: «Revisa el distrito de entrega».                                        |
| EN-11 | Recojo en una tienda, productos 59.90                                           | Envío **0.00**, motivo `recojo`, sin zona ni plazo.                                                         |

### 4.2 Envío gratis por monto (después del cupón)

Los precios son múltiplos de S/ 0.10, pero en la web el cupón deja céntimos (CU-01); por eso el céntimo se prueba de verdad.

| #     | Entrada                                                                            | Resultado esperado                                            |
| ----- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| EN-12 | Miraflores, productos **199.00**                                                   | Envío **0.00**, motivo `monto`.                               |
| EN-13 | Miraflores, productos **198.99** (función pura)                                    | Envío **10.00**.                                              |
| EN-14 | Web, Miraflores, bruto 220.00 con VERANO10 → productos **198.00**                  | Envío **10.00**: se mide después del cupón. Total **208.00**. |
| EN-15 | Web, Miraflores, bruto 221.20 con VERANO10 → productos **199.08**                  | Envío **0.00**, motivo `monto`. Total **199.08**.             |
| EN-16 | Web, Miraflores, bruto 221.10 con VERANO10 → descuento 22.11, productos **198.99** | Envío **10.00** (un céntimo debajo).                          |
| EN-17 | Arequipa, productos 1 000.00                                                       | Envío **25.00**: la zona no tiene envío gratis.               |

### 4.3 Envío gratis por cupón

| #     | Entrada                                        | Resultado esperado                                                                                                      |
| ----- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| EN-18 | Web, Arequipa, productos 59.90, ENVIOGRATIS    | Envío bruto 25.00, descuento 25.00, total **0.00**, motivo `cupon`. Total del pedido **59.90** (CU-12 con esta tarifa). |
| EN-19 | Web, Miraflores, productos 299.90, ENVIOGRATIS | Envío 0.00 motivo `monto`; el cupón no se aplica y **no gasta uso** (CU-15).                                            |
| EN-20 | Recojo, ENVIOGRATIS                            | Rechazado `CUPON_SIN_ENVIO` (CU-14).                                                                                    |
| EN-21 | Web, Loreto, ENVIOGRATIS                       | Rechazado `ENVIO_SIN_COBERTURA`: un cupón no abre una zona sin cobertura.                                               |

### 4.4 Tarifa vigente

| #     | Entrada                                                                                | Resultado esperado                                                                                                                                                                                           |
| ----- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| EN-22 | Lima centro pasa de 10.00 a 12.00 a las 2026-12-20 00:00. Cotizar el 19 a las 23:59:59 | **10.00**.                                                                                                                                                                                                   |
| EN-23 | Lo mismo, cotizar el 20 a las 00:00:00                                                 | **12.00**.                                                                                                                                                                                                   |
| EN-24 | **(integración)** Cambiar la tarifa                                                    | La vigente se cierra (`vigente_hasta` = ahora) y se crea otra desde ahora, en una transacción con auditoría; la anterior no cambia de monto. Nunca hay dos vigentes en la misma zona (índice único parcial). |

### 4.5 Administración del tarifario

| #     | Entrada                                                                    | Resultado esperado                                                                                                  |
| ----- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| EN-25 | Agregar Miraflores a Lima lejana (ya está en Lima centro)                  | Rechazado `ENVIO_DESTINO_EN_OTRA_ZONA`: «Miraflores ya está en Lima centro». Para cambiarlo se usa «Mover» (EN-26). |
| EN-26 | **(integración)** Mover Miraflores de Lima centro a Lima lejana            | Queda solo en Lima lejana; auditoría con la zona anterior y la nueva.                                               |
| EN-27 | Agregar Arequipa a una zona `lima_callao`, o Miraflores a una `provincias` | Rechazado `ENVIO_DESTINO_TIPO`.                                                                                     |
| EN-28 | Tarifa 10.05                                                               | Rechazado `ENVIO_TARIFA_INVALIDA`: «La tarifa debe ser múltiplo de S/ 0.10». 0.00 sí vale (zona siempre gratis).    |
| EN-29 | Envío gratis desde 0.00                                                    | Rechazado `ENVIO_TARIFA_INVALIDA`. Vacío = sin envío gratis.                                                        |
| EN-30 | Plazo 3 a 2, o 0 a 2                                                       | Rechazado `ENVIO_PLAZO_INVALIDO` (pregunta E6).                                                                     |
| EN-31 | Dos zonas con el mismo nombre (sin distinguir mayúsculas)                  | Rechazado `ENVIO_ZONA_REPETIDA`.                                                                                    |

### 4.6 Plazo de recojo

| #     | Entrada (pago confirmado el lunes 2026-12-14 a las 15:00) | Resultado esperado                                           |
| ----- | --------------------------------------------------------- | ------------------------------------------------------------ |
| EN-32 | Sábado 19 a las 08:00 (día 5)                             | `recordar` (una sola vez: la tarea marca que ya se recordó). |
| EN-33 | Viernes 18 a las 23:59:59 (día 4)                         | `vigente`, sin recordatorio.                                 |
| EN-34 | Lunes 21 a las 23:59:59 (día 7)                           | `vigente` (ya recordado).                                    |
| EN-35 | Martes 22 a las 00:00:00                                  | `vencido`.                                                   |

**Reemplazado (2026-12-12, entrega 5.2a):** la hora exacta la fijó después la P12 de `pago-web.md` (aprobada el 2026-12-12): recordatorio el día 5 a las **10:00** y cancelación el día 7 a las **22:00**, no a las 00:00 del día 8. Los casos que valen son DW-05 a DW-07 (`recordatorioRecojoEn`, `cancelacionRecojoEn` y `recojoVencido` en `core/tienda/pago-web.ts`); `estadoRecojo` de `core/envios` se retiró con sus pruebas EN-32 a EN-35.

## 5. Permiso (**revisión manual**)

| Acción                                                 | admin | operaciones | encargada | vendedora | ventas_online | gerente | contador | compras |
| ------------------------------------------------------ | :---: | :---------: | :-------: | :-------: | :-----------: | :-----: | :------: | :-----: |
| `envios.gestionar` (zonas, destinos, tarifas y plazos) |   ✔   |      —      |     —     |     —     |       —       |    —    |    —     |    —    |

Ya aprobado en `tienda.md` 11b. Ver el tarifario (sin cambiarlo) lo puede cualquiera con `pedidos.crear` o `pedidos.ver`, para responder por chat cuánto cuesta enviar. Se agrega a `acceso.md` y `permisos.ts` con su prueba.

## 6. Migración 0038 (borrador)

Claves UUID, dinero en `numeric(14,2)`, fechas `timestamptz`, `created_at`, `updated_at` y `created_by`. Auditoría en alta, cambio, activación, movimiento de destino y cambio de tarifa.

- **`zona_envio`:** `id`, `nombre` (único sin distinguir mayúsculas), `tipo` (`lima_callao` | `provincias`), `activa` (`boolean`). Sin borrado: se desactiva.
- **`zona_envio_destino`:** `codigo` **clave primaria** (ubigeo de distrito de 6 dígitos para `lima_callao`; código de departamento de 2 dígitos o `LIMA_PROV` para `provincias`), `zona_id`. La clave primaria impide que un destino esté en dos zonas; moverlo es un `UPDATE` auditado. Un `CHECK` valida el formato; que el tipo del destino cuadre con el de la zona lo valida `core` (EN-27).
- **`tarifa_envio`:** `id`, `zona_id`, `tarifa` (`>= 0`, múltiplo de 0.10 en `CHECK`), `envio_gratis_desde` (nulo o `> 0`), `dias_min`, `dias_max` (`1 <= min <= max <= 30`), `vigente_desde`, `vigente_hasta` (nulo = vigente; `CHECK desde < hasta`). Índice único parcial `(zona_id) WHERE vigente_hasta IS NULL`. La app no tiene `UPDATE` salvo `vigente_hasta` (trigger, como en precios).
- **Catálogo de ubigeos:** la lista de distritos de Lima y Callao (50) y de departamentos (25) vive en **`packages/contratos`** como constante (la tienda la necesita para el formulario de dirección), no en una tabla. Se toma del INEI al implementar.
- **Datos de demo:** el seed demo crea Lima centro, Lima lejana y una zona de provincias con tarifas de ejemplo.
- **Sin cambios** a `pedido_mensaje` ni a `venta`: el chat ya guarda `costo_envio` y `descuento_envio` (0037). El motivo del envío gratis por monto (`monto`) se guarda en el pedido web (0039, ola 4).

## 7. Cómo lo usa la tienda (contrato; **revisión manual**)

- **Evento `tarifa_envio`** (decidido en `tienda.md` 10): uno por zona activa, con nombre, tipo, destinos, tarifa, envío gratis desde y plazo. Al desactivar una zona se publica con `activa: false`. Así la tienda muestra costo y plazo sin llamar al ERP. Esquema en `packages/contratos` (`Aspire-Shop` corre `pnpm contrato:sincronizar`).
- **`POST /v1/envio/cotizacion`** (roadmap 6.3; pregunta E3): entra `{ entrega, destino, total_productos }` (el total ya con el cupón, que calcula la tienda), sale `{ costo, motivo, plazo }` o `422 envio_sin_cobertura`. Delgada: valida con Zod y llama a `cotizarEnvio` de `core`, la misma función que usará `POST /v1/pedidos`. Nunca devuelve costos internos.

## 8. Preguntas para Andrés

- **E1. Lima fuera de Lima Metropolitana.** Cañete, Huaral o Barranca son del departamento de Lima, pero no son Lima Metropolitana; mandar ahí cuesta como provincia. **Propuesta:** un destino «Lima provincias» (todas esas provincias juntas) que va en una zona de provincias con su propia tarifa. Alternativa: tarifa por provincia (más filas, poca diferencia).
- **E2. ¿El chat usa el tarifario?** Hoy la vendedora online digita el envío a mano. **Propuesta:** el formulario del pedido **precarga** la tarifa del distrito y el envío gratis por monto, y deja escribir otro monto (bulto grande, motorizado especial), con el mismo dato guardado de siempre. Así la clienta paga lo mismo por chat y por la web. Alternativa: el chat sigue a mano.
- **E3. ¿Evento, ruta o los dos?** `tienda.md` decidió publicar el tarifario por eventos; el roadmap pide una ruta para cotizar. **Propuesta: los dos.** El evento para mostrar el costo en el carrito sin llamar al ERP; la ruta para confirmar antes de pagar con la misma función que el pedido (si alguna vez difieren, gana el ERP con `409 precio_cambio`, ola 4).
- **E4. Plazo de recojo.** **Propuesta:** 7 días calendario en hora de Lima, el día 1 es el siguiente al pago, vence al terminar el día 7, recordatorio el día 5 (EN-32 a EN-35). Solo para pedidos **web**: en el chat el recojo se coordina por mensaje y sigue como hoy.
- **E5. Cambio de tarifa.** **Propuesta:** rige desde que se guarda; no se programan tarifas a futuro (se puede agregar después).
- **E6. Plazo mínimo.** **Propuesta:** 1 día hábil como mínimo (no se ofrece «el mismo día» en esta versión).

## 9. Entregas

1. **Spec** (este documento), aprobada.
2. **Reglas puras en `core/envios`, con TDD** (Opus): `resolverDestino`, `cotizarEnvio`, `validarTarifa`, `estadoRecojo`; ubigeos en `packages/contratos`.
3. **Migración 0038, servicios y permiso** (Opus): zonas, destinos, tarifas con historial, auditoría, evento `tarifa_envio` y seed demo.
4. **Pantallas** (Sonnet): «Envíos» en Maestros (zonas, destinos con buscador de distrito, tarifa vigente e historial) y, si se aprueba E2, la precarga en el pedido por chat.
5. **Contrato y API** (Opus): esquemas `tarifa_envio` y cotización, ruta `POST /v1/envio/cotizacion`.

**Terminado cuando:** la web cotiza el envío de un carrito (roadmap 6.3).

**Agregado al implementar la subtarea 3 (2026-12-11):** quitar un destino de su zona es un `DELETE` auditado (la app tiene ese permiso solo en `zona_envio_destino`); el evento `tarifa_envio` cambió de forma en `packages/contratos` (`tipo` `provincias`, `destinos` como códigos, tarifa y plazo nulos cuando la zona está desactivada o sin tarifa vigente; `Aspire-Shop` debe correr `pnpm contrato:sincronizar`); el tarifario de demo lo carga `pnpm db:seed:stock` (necesita un usuario que lo cree).

**Agregado al implementar la subtarea 4 (2026-12-11):** el pedido por chat guarda el distrito como texto, así que la precarga (E2) lo reconoce por nombre (`destinoPorNombre`: sin tildes ni mayúsculas; las provincias de Lima van a «Lima provincias»; «Lima» y «Callao» solos son el distrito; algunos nombres de uso común como «Surco», «SJL» o «Cercado»). Si no lo reconoce o no hay cobertura, lo dice y la vendedora escribe el monto a mano, como antes. El monto precargado se recalcula al cambiar el distrito o el total de productos (para el envío gratis por monto), salvo que ella haya escrito otro; un pedido que se edita conserva su monto guardado hasta que se cambie el distrito. `cotizarEnvio` acepta, además del ubigeo, el código de destino.

**Agregado al implementar la subtarea 5 (2026-12-11):** `POST /v1/envio/cotizacion` recibe `{ entrega: "despacho", ubigeo, total_productos }` o `{ entrega: "recojo", total_productos }` (el destino viaja como `ubigeo` del distrito, 6 dígitos) y responde `{ envio, motivo, plazo }` (`envio` y no «costo»: las respuestas de la API no llevan claves de costo, `tienda.md` 7). `motivo` es `tarifa`, `monto` o `recojo`: el envío gratis por cupón no se cotiza aquí, lo aplica el pedido. Sin cobertura: `422 envio_sin_cobertura` con el mensaje de la regla 3; un ubigeo que no existe, `422 solicitud_invalida`. Límite: 60 por minuto y token. Esquemas `solicitudCotizacionEnvio` y `respuestaCotizacionEnvio` en `packages/contratos` (`Aspire-Shop` corre `pnpm contrato:sincronizar`). El tarifario se lee columna por columna, porque `aspire_api` no ve quién creó cada fila.

## 10. Revisión

- 2026-12-11: borrador con casos, permiso, migración 0038 y preguntas E1 a E6.
- 2026-12-11: **Andrés aprueba** los casos y todas las propuestas (E1 «Lima provincias», E2 el chat precarga la tarifa editable, E3 evento y ruta, E4 recojo de 7 días solo web, E5 la tarifa rige al guardar, E6 mínimo 1 día hábil).
- 2026-12-12 (entrega 5.2a): los plazos del recojo de la sección 4.6 quedan reemplazados por la P12 de `pago-web.md` (día 5 a las 10:00 y día 7 a las 22:00); se retira `estadoRecojo`.

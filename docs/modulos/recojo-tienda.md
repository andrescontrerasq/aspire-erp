# Recojo en tienda para la web: los locales

**Estado: aprobada por Andrés el 2026-12-27**, con sus casos RC-01 a RC-21.
Completa `tienda.md` 5.3 y 10.4 y `pedido-web.md`. Lo pide `Aspire-Shop/docs/pendientes-erp.md`, punto 1.

## 1. Problema

`POST /v1/pedidos` exige `entrega.local_id` en un recojo, pero ningún evento ni ruta se lo da a la tienda. Sin eso la clienta no puede elegir dónde recoger.

**Qué registra:** el horario de atención de cada tienda.
**Qué decisión ayuda a tomar:** ninguna nueva. Los recojos por tienda ya quedan en el pedido (`local_recojo_id`).

## 2. Qué se construye

### 2.1 `GET /v1/locales`

Con el token de la tienda, como el resto de `/v1`. Límite: 10 por minuto por token. La tienda guarda la respuesta y la refresca (cada cuánto es asunto de `Aspire-Shop`).

```
{ "locales": [ { "id", "nombre", "direccion", "ubigeo", "horario" } ] }
```

- Solo locales de tipo `tienda` y **activos**, ordenados por código. Nunca el central ni los locales virtuales.
- `horario` es texto libre o `null`.
- Esquema estricto en `packages/contratos`. Sin código de establecimiento, cajas, series, almacenes ni stock.

Se elige una ruta y no un evento porque son dos filas que casi no cambian. Un evento sumaría su tipo, la reconciliación y una tabla en la tienda.

### 2.2 Horario de cada tienda

- Columna nueva `local.horario_atencion` (texto, opcional, máximo 200).
- Se edita en la pantalla del local con `maestros.gestionar` (solo `admin`) y queda en la auditoría. El campo solo aparece en las tiendas.
- Los correos `listo_para_recoger` y `recordatorio_recojo` usan ese texto. Si está vacío, siguen diciendo «El horario de atención de la tienda».

### 2.3 Arreglo: tienda desactivada

Hoy `almacenDeRecojo` (`core/tienda/servicio-pedido-web.ts`) revisa el tipo del local, pero no si está activo: **`POST /v1/pedidos` acepta un recojo en una tienda desactivada**. Pasa a rechazarlo. Los pedidos ya creados no cambian.

### 2.4 Aviso por tienda (R2)

`POST /v1/disponibilidad` suma `recojo: [{ local_id, disponible }]`: un elemento por tienda activa, en el mismo orden que `GET /v1/locales`. `disponible` es `true` si esa tienda tiene **todas** las líneas, contando las reservas activas y la unidad guardada (`tienda.md` 4.6). Nunca viajan cantidades. Sigue siendo informativo: el stock se reserva al crear el pedido.

La respuesta usa un esquema estricto: `Aspire-Shop` tiene que correr `pnpm contrato:sincronizar` junto con este cambio, o su copia actual rechazará el campo nuevo.

### 2.5 Migración 0060

La columna y el `GRANT SELECT` para `aspire_api` sobre `codigo`, `nombre`, `direccion`, `ubigeo`, `activo` y `horario_atencion` de `local` (hoy solo lee `id` y `tipo`). Contabilidad pasa a empezar en la **0061**.

## 3. Casos de prueba

Datos: central, TDA1 y TDA2 activas, locales virtuales de chat y web.

| Caso  | Entrada                                              | Resultado esperado                                         |
| ----- | ---------------------------------------------------- | ---------------------------------------------------------- |
| RC-01 | `GET /v1/locales`                                    | TDA1 y TDA2, en ese orden; sin el central ni los virtuales |
| RC-02 | TDA2 desactivada                                     | Solo TDA1                                                  |
| RC-03 | Ninguna tienda activa                                | `200` con lista vacía                                      |
| RC-04 | TDA1 sin horario                                     | `horario: null`                                            |
| RC-05 | TDA1 con «Lun a sáb de 10:00 a 20:00»                | Ese texto exacto                                           |
| RC-06 | Sin token, o token desactivado                       | `401`                                                      |
| RC-07 | Undécima consulta en un minuto                       | `429`                                                      |
| RC-08 | Campo de más en la respuesta (establecimiento SUNAT) | El esquema lo rechaza                                      |
| RC-09 | Recojo en TDA2 desactivada **(int)**                 | `422` «Ese local no admite recojo.», sin reserva ni pedido |
| RC-10 | Recojo en el central o en un virtual                 | El mismo `422` (ya es así)                                 |
| RC-11 | `admin` guarda un horario                            | Se guarda; auditoría con antes y después                   |
| RC-12 | Horario de 201 caracteres                            | Rechazado; no cambia nada                                  |
| RC-13 | Horario solo con espacios                            | Se guarda `null`                                           |
| RC-14 | `encargada` intenta editar el local                  | `NoAutorizado`                                             |
| RC-15 | Correo `listo_para_recoger` de TDA1 con horario      | El correo muestra ese horario                              |
| RC-16 | Lo mismo sin horario                                 | «El horario de atención de la tienda»                      |

## 4. Decisiones (aprobadas el 2026-12-27)

### R1. ¿Basta el horario como texto libre?

Ejemplo: «Lun a sáb de 10:00 a 20:00, dom de 11:00 a 18:00». El ERP no lo interpreta: los plazos del recojo siguen en días calendario.
**Decidido: sí.** No se agrega teléfono del local; el contacto es el WhatsApp de la tienda web.

### R2. ¿La web avisa en qué tienda está disponible el pedido, antes de pedirlo?

Ejemplo: TDA1 tiene 2 pares y TDA2 tiene 1 (el guardado para exhibir). Sin este aviso, la clienta elige TDA2, llena todo el formulario y recién al final ve «sin stock».

- **Con aviso (decidido):** `POST /v1/disponibilidad` suma `recojo: [{ local_id, disponible }]`, un sí o no por tienda activa para **todo** el carrito, sin cantidades. **Cambia una regla aprobada** (`tienda.md` 5.2 y 7: no se dice en qué almacén hay stock). Riesgo: quien pruebe cantidades puede deducir cuántas unidades hay en cada tienda.
- **Sin aviso (descartado):** la clienta lo descubriría al pedir.

Casos (SKU A):

| Caso  | Entrada                             | Resultado esperado     |
| ----- | ----------------------------------- | ---------------------- |
| RC-17 | 1 A; TDA1 tiene 2, TDA2 tiene 1     | TDA1 sí, TDA2 no       |
| RC-18 | 2 A; TDA1 tiene 2                   | TDA1 no (se guarda 1)  |
| RC-19 | 1 A; TDA1 tiene 2, con 1 reservada  | TDA1 no                |
| RC-20 | 1 A y 1 B; TDA1 solo alcanza para A | TDA1 no                |
| RC-21 | TDA2 desactivada                    | No aparece en `recojo` |

## 5. Fuera de alcance

- Impedir que se desactive una tienda con recojos pendientes (desde el 2026-12-30 avisa, sección 8).
- Horarios por día con apertura y cierre, feriados y mapa.
- La pantalla de recojo en `Aspire-Shop` (debe correr `pnpm contrato:sincronizar`).

## 6. Entrega

Un PR (Opus: migración, API y contrato), con **Revisión manual** por la API pública y los permisos. Al aprobarse se enlaza desde `tienda.md` 10.4 y se anota la 0060 en `roadmap-maestro.md`.

## 7. Un local desactivado no vende en la web (aprobado 2026-12-27)

Andrés decidió el 2026-12-27 que el stock de una tienda desactivada deja de venderse en la web también para despachos, y aprobó estos casos.

### 7.1 Regla

- El disponible web (`tienda.md` 4.6) suma solo los almacenes de locales **activos**. Vale para el nivel que ve la clienta, `POST /v1/disponibilidad` y `POST /v1/pedidos`. Hoy el stock se calcula en dos sitios (`almacenesWeb` y `actualizarDisponibilidadWeb`) y ninguno mira si el local está activo.
- Al desactivar o reactivar un local se recalcula el nivel de los SKU publicados que tienen existencia ahí, en la misma transacción. El evento `disponibilidad` sale solo si cambia el nivel.
- El stock no se mueve: sigue en el kardex y se puede transferir a otro local.
- Los pedidos con su reserva vigente siguen su curso y salen de ese local.

### 7.2 Casos

SKU A publicado; cada tienda se guarda 1 unidad.

| Caso  | Entrada                                                                                     | Resultado esperado                                                                            |
| ----- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| RC-22 | Despacho de 1 A; central 0, TDA1 tiene 1, TDA2 **desactivada** tiene 5 **(int)**            | `409 sin_stock`, sin reserva ni pedido                                                        |
| RC-23 | `POST /v1/disponibilidad` de 1 A con ese stock **(int)**                                    | Nivel `agotado` y no alcanza en ningún almacén                                                |
| RC-24 | Central 0, TDA1 tiene 2, TDA2 tiene 5; se desactiva TDA2 **(int)**                          | De 5 a 1 disponible: el nivel pasa de `disponible` a `ultimas` y sale **un** evento           |
| RC-25 | Central 10, TDA2 tiene 5; se desactiva TDA2 **(int)**                                       | Sigue `disponible`: ningún evento                                                             |
| RC-26 | Se reactiva la TDA2 de RC-24 **(int)**                                                      | Vuelve a `disponible`, con un evento                                                          |
| RC-27 | Pedido que sale de TDA2, con reserva vigente; se desactiva TDA2 y luego se paga **(int)**   | Pagado con su venta; se despacha desde TDA2                                                   |
| RC-28 | Lo mismo, pero el pago llega con la **reserva vencida** y TDA2 aún tiene el stock **(int)** | Como PG-09: pedido cancelado, devolución completa y correo de cancelación; sin venta (ver R3) |
| RC-29 | Se desactiva el central, que tiene 10; TDA1 tiene 2 **(int)**                               | El central tampoco vende: queda 1 disponible, `ultimas`                                       |

### 7.3 R3. ¿Qué pasa si el pago llega tarde y la tienda ya está desactivada?

Ejemplo: la clienta pide un par que sale de TDA2, su reserva vence, desactivas TDA2 y recién entonces entra su pago de S/ 289.80. El par sigue ahí. Hoy el ERP lo reserva de nuevo y confirma el pedido.

- **Devolver el dinero (decidido):** para la web ese stock ya no se vende, y en un recojo la clienta iría a una tienda cerrada.
- **Confirmar igual (descartado):** no se pierde la venta, pero alguien tiene que ir a TDA2 a empacar el par.

### 7.4 Fuera de alcance

Impedir que se desactive un local con pedidos por despachar o recoger (desde el 2026-12-30 avisa, sección 8), y los pedidos por mensaje: su formulario ya no ofrece un local desactivado, pero el servidor no lo comprueba.

### 7.5 Entrega

Un PR (Opus), sin migración, apilado sobre el de la 0060: necesita el permiso de `aspire_api` para leer `local.activo`. Actualiza `tienda.md` 4.6. **Revisión manual** por el stock y la devolución de RC-28.

## 8. Aviso antes de desactivar un local con pedidos o turnos pendientes (2026-12-30)

Andrés aprobó el 2026-12-30 avisar antes de desactivar una tienda con pedidos pendientes. **Avisa, no impide:** el admin decide. Sin nada pendiente, desactivar funciona como antes, sin pregunta.

La ficha del local pregunta antes de desactivar y dice cuánto hay de cada tipo:

- **Por despachar o recoger:** por chat y web, `pagado`, que salen del local o se recogen en él. Se siguen atendiendo con el local desactivado (RC-27, LD-07).
- **Esperando pago:** por chat y web, con la reserva vigente. Si pagan a tiempo, también salen de ese local (LD-05). Con la reserva vencida no cuentan: ese pago se devuelve (RC-28, LD-06).
- **Personalización:** registrados, en el taller o listos. Se entregan en una caja del local, y la caja deja de funcionar al desactivarlo: hay que entregarlos antes o reactivar el local.
- **Turnos de caja abiertos** (sumado el mismo día): con el local desactivado no se pueden cerrar; hay que cerrarlos antes o reactivar el local.

La cuenta se hace al abrir la ficha; lo que entre después no aparece hasta recargar.

| Caso  | Entrada                                                                              | Resultado esperado                                       |
| ----- | ------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| DL-01 | Sin nada pendiente                                                                   | Sin aviso                                                |
| DL-02 | Un pedido pagado                                                                     | «1 pedido pagado por despachar o recoger»                |
| DL-03 | 3 pagados, 2 esperando pago 1 de personalización y 2 turnos abiertos                                 | Una línea por tipo                                       |
| DL-04 | Por chat: 1 pagado, 1 con reserva vigente y 1 con reserva vencida **(int)**          | 1 por entregar y 1 esperando pago; al despachar, 0 y 1   |
| DL-05 | Un recojo pagado que sale de la misma tienda **(int)**                               | Cuenta una sola vez                                      |
| DL-06 | Un pedido web esperando pago **(int)**                                               | Cuenta en su tienda y no en otra                         |
| DL-07 | Un pedido de personalización registrado **(int)**                                    | Cuenta aparte                                            |
| DL-08 | Lo consulta una vendedora **(int)**                                                  | Rechazado: solo quien administra locales                 |
| DL-09 | El admin cancela la pregunta **(e2e)**                                               | El local sigue activo                                    |
| DL-10 | Un turno abierto; se desactiva la tienda y se intenta cerrar **(int)** | Cuenta 1; el cierre se rechaza hasta reactivar la tienda |

Sin migración.

## Revisión

- 2026-12-27: borrador. **Andrés aprueba** la spec, el horario como texto libre (R1) y el aviso por tienda (R2), que cambia la regla de `tienda.md` 5.2 y 7.
- 2026-12-27 (implementado, migración 0060):
  - El horario de un almacén o de un local virtual se rechaza (`HORARIO_SOLO_TIENDA` y un `CHECK` en la base). Al crear una tienda no se pide: se llena después, en la pantalla del local.
  - El correo `pedido_confirmado` de un recojo también muestra el horario.
  - Las tiendas de `recojo` y de `GET /v1/locales` y las que acepta `POST /v1/pedidos` salen de la misma condición (`servicio-locales.ts`): no pueden contradecirse.
  - Para un **despacho**, el stock de una tienda desactivada todavía contaba como disponible en la web: se corrige en la sección 7.
- 2026-12-27: **Andrés aprueba** RC-22 a RC-29 y, en R3, devolver el dinero. Implementado: una sola condición (`vendeEnWeb`) decide qué almacenes venden en la web.

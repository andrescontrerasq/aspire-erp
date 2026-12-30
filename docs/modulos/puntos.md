# Módulo: programa de puntos (entregas 7.1 y 7.2)

**Estado:** APROBADA por Andrés el 2026-12-15 (casos PT-01 a PT-38 y propuestas PP-1 a PP-4, sección 11). Las reglas base están aprobadas desde el 2026-12-09 (`tienda.md` §14, punto 30) y los detalles P1 a P10, el 2026-12-15 (sección 8).
**Roadmap:** `roadmap-maestro.md` §6.7, entregas 7.1 (migración **0047**) y 7.2 (puntos por la API, W9); `roadmap-tienda.md` E7 y W9.
**Revisión manual: sí** (dinero, comprobantes y datos personales).
**Relacionadas:** `cupones.md` (descuento repartido por línea), `pos.md` §5 (montos y redondeo a S/ 0.10), `mis-compras.md` (código al correo verificable), `pedidos-mensaje.md` y `pedido-web.md` (reserva y pago), `correo.md` (cola), `clientes.md` (ficha y consentimiento), `crm.md` (ficha comercial).

## 1. Qué registra y qué decisión ayuda a tomar

Un cliente inscrito gana puntos por lo que paga y los usa como descuento en una compra siguiente, en tienda, chat o web, con un solo saldo por documento.

- **Registra:** la inscripción con los términos aceptados, cada movimiento de puntos (ganados, usados, devueltos, revertidos, vencidos y ajustes) y cada canje con su código. **El saldo nunca se guarda ni se edita: es la suma de los movimientos**, como el stock con el kardex.
- **Decisiones que ayuda a tomar:** cuánto cuesta el programa (puntos canjeados en soles y el pasivo de puntos vivos), si los inscritos vuelven más que los no inscritos (con el CRM) y en qué canal se canjea.

## 2. Reglas

**Inscripción**

1. Solo se inscribe un cliente con **DNI** (tipo `1`) o **carné de extranjería** (tipo `4`). Pasaporte y RUC no.
2. La inscripción es voluntaria y exige aceptar los **términos** (texto con versión). En caja o chat, quien atiende marca «El cliente acepta los términos del programa» y el ERP envía los términos al correo de la ficha si tiene; en la web, el cliente los acepta él mismo (P4). Se guarda la versión, quién inscribió, el canal y la fecha.
3. Retirarse del programa es posible en cualquier momento. El saldo positivo se pierde (movimiento «retiro»); un saldo negativo queda anotado y, si vuelve a inscribirse, sigue la misma cuenta (PP-2).
4. Las compras **anteriores** a la inscripción no suman (P5).

**Ganar puntos** 5. Gana una venta **emitida** con el **documento del inscrito** (boleta con su DNI o CE). Una factura con RUC no suma (P7), aunque el RUC sea de la misma persona. 6. **Puntos ganados = parte entera, en soles, de la suma de los totales de las líneas de producto** de la venta. Esos totales ya llevan IGV y ya restan el descuento manual, el cupón y el canje de puntos. No suman las líneas de servicio (el envío). Ejemplo: productos S/ 34.83 → 34 puntos. 7. Pagar con **saldo de nota de crédito** sí suma (P6): es la compra nueva de algo que se devolvió, y la devolución ya quitó sus puntos. 8. Se ganan **al emitirse la venta**: en caja al cobrar; en chat y web al confirmarse el pago (que es cuando se crea la venta). 9. Están **disponibles 7 días después** (fecha y hora de la venta + 7 × 24 h). 10. Una sola cuenta de puntos por documento en todos los canales.

**Usar puntos (canje)** 11. El canje es un **descuento «Canje de puntos»** en el comprobante, repartido entre las líneas de producto (P3). **Pendiente del contador (L2):** si él decide otro tratamiento (por ejemplo, medio de pago), se cambia antes de salir a producción. 12. **Valor:** 100 puntos = S/ 2.00 (1 punto = S/ 0.02). Se canjea en **múltiplos de 5 puntos** (S/ 0.10, P1) y como **mínimo 100 puntos**. 13. **Tope:** el canje no pasa del **30 % de los productos después del cupón**, sin el envío (P8), redondeado **hacia abajo** a S/ 0.10. Ejemplo: productos S/ 33.30 → 30 % = S/ 9.99 → tope S/ 9.90 = 495 puntos. 14. Solo se canjea el **saldo disponible** (regla 9) menos lo que está **reservado** en otro canje sin cerrar. 15. **Reparto:** el canje se reparte entre las líneas de producto en proporción a su total después del cupón, en décimos de sol, con los décimos sobrantes a los mayores restos (`repartirDescuentoTotal`, igual que el cupón de monto fijo). Cada línea guarda su parte con motivo `puntos`; la base imponible y el IGV se recalculan sobre el total de la línea. 16. **Orden de los descuentos:** primero el descuento manual y el cupón; luego el canje. La compra mínima y el tope del cupón se miden antes del canje; el tope del descuento manual por rol no cuenta el canje (PP-4). El canje no pide la aprobación de venta bajo costo (PP-1) y sí aplica a líneas en liquidación (PP-3). 17. **Código:** para canjear, el ERP envía un código de 6 dígitos al **correo verificable** de la ficha (la misma regla 3 de `mis-compras.md`; P2). Vence a los 10 minutos, sirve una vez y admite 5 intentos. Se guarda solo su hash. Sin correo verificable no hay canje hasta registrar el correo en tienda. 18. **Reserva:** al validar el código, los puntos quedan **reservados** para ese pedido o venta. En caja se aplican al cobrar; en chat y web, al confirmarse el pago. Si el pedido vence o se cancela, la reserva se libera. Dos canjes del mismo saldo al mismo tiempo nunca gastan más de lo que hay (candado por cuenta).

**Devoluciones y anulaciones** 19. **Puntos ganados:** se quitan en proporción a lo devuelto con la misma regla 6: `revertir = parte entera(productos antes) − parte entera(productos que quedan)`. Así, varias devoluciones parciales nunca quitan más de lo que se ganó. 20. **Puntos usados:** cada línea devuelta devuelve los puntos de su parte del canje (parte en soles ÷ 0.02), disponibles al instante. El dinero que se devuelve es solo lo que se pagó en dinero por esa línea; **nunca se pagan puntos en dinero**. 21. **Saldo negativo:** si una devolución deja el saldo bajo cero, queda así y se compensa con compras futuras. Con saldo negativo o insuficiente no se canjea. 22. Una venta **anulada** (comunicación de baja) revierte todos sus puntos ganados y devuelve todos los usados.

**Vencimiento** 23. Si pasan **más de 365 días** desde la última compra del cliente (venta emitida y no anulada, de cualquier canal), **todo el saldo positivo vence** en un solo movimiento (P9). Un saldo negativo no vence. 24. A los **335 días** sin comprar, el ERP envía **un** correo de aviso al correo de la ficha (si tiene): «Tus N puntos vencen el …». Una compra nueva reinicia el plazo. 25. Lo hace una tarea diaria del worker; si un día no corre, la siguiente vence lo atrasado con la fecha que correspondía.
25-A. **Después de un regalo de campaña** (`crm.md`, S19) **nada vence hasta pasados 30 días** (2026-12-25): el día 30 desde el regalo aún no vence y el día 31, sí. Cuenta el regalo más reciente y protege **todo** el saldo. Solo alarga: si el plazo normal (regla 23) termina después, manda ese. Son 30 días fijos, no un parámetro.
25-B. **Aviso del plazo alargado:** si el cliente ya pasó los 365 días y sigue con saldo por un regalo, recibe **un** correo por regalo con la fecha real, desde el día siguiente al regalo. El correo de la regla 24 también dice la fecha real.

**Parámetros y ajustes** 26. Son **parámetros con historial** (cambiar uno cierra el vigente): puntos por sol (1), valor del punto (S/ 0.02), mínimo de canje (100), múltiplo (5), tope (30 %), días para estar disponibles (7), días para vencer (365) y días del aviso (30 antes). Lo ganado usa el parámetro vigente al vender; el canje, el vigente al canjear. Solo `admin` los cambia. 27. **Ajuste a mano:** solo `admin`, con motivo obligatorio, y queda en la auditoría (P10).

**Datos personales y logs** 28. Nunca se registran en logs el documento completo, el correo ni el código.

## 3. Permisos (nuevos; revisión manual)

**L** = solo en sus tiendas. **✔** = todas. **—** = no.

| Acción                                             | admin | operaciones | encargada | vendedora | contador | compras | gerente | ventas_online |
| -------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :------: | :-----: | :-----: | :-----------: |
| `puntos.ver` (saldo y movimientos de un cliente)   |   ✔   |      —      |     L     |     L     |    —     |    —    |    ✔    |       ✔       |
| `puntos.inscribir` (inscribir y retirar)           |   ✔   |      —      |     L     |     L     |    —     |    —    |    —    |       ✔       |
| `puntos.canjear` (pedir código y aplicar el canje) |   ✔   |      —      |     L     |     L     |    —     |    —    |    —    |       ✔       |
| `puntos.ajustar`                                   |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `puntos.parametros`                                |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `puntos.reportes` (pasivo y costo del programa)    |   ✔   |      —      |     —     |     —     |    ✔     |    —    |    ✔    |       —       |

El contador ve el pasivo de puntos (cuánto vale el saldo vivo) y lo canjeado por mes, sin datos de clientes.

## 4. Modelo de datos (migración 0047)

```
puntos_parametro    -- un juego vigente con historial (vigente_desde / vigente_hasta); solo se cierra
puntos_cuenta       -- una por cliente inscrito; candado del canje
  id, cliente_id UNIQUE, terminos_version, inscrito_en, inscrito_por NULL (web), canal,
  retirado_en NULL, aviso_vencimiento_en NULL
puntos_movimiento   -- solo se inserta (trigger)
  id, cuenta_id, tipo (gana | revierte | canjea | devuelve_canje | vence | ajuste | retiro),
  puntos int (signo fijo por tipo), disponible_desde, venta_id NULL, devolucion_id NULL,
  canje_id NULL, motivo NULL (obligatorio en el ajuste), created_by NULL, created_at
  -- una venta gana una vez y canjea una vez (índices únicos)
puntos_canje        -- código y reserva
  id, cuenta_id, puntos, monto numeric(14,2), estado (pedido | reservado | aplicado | liberado),
  codigo_hash, intentos (0 a 5), vence_codigo_en, pedido_mensaje_id / pedido_web_id / venta_id NULL
venta_linea.descuento_puntos numeric(14,2) DEFAULT 0  -- la parte del canje de la línea (regla 15)
correo: tipos codigo_puntos, terminos_puntos y aviso_vencimiento_puntos
```

**Cambio frente al borrador (2026-12-15, al escribir la 0047):** la parte del canje va en su propia columna `venta_linea.descuento_puntos` y no como motivo `puntos` del descuento, porque una línea puede tener a la vez descuento manual o cupón y canje (PP-4) y el descuento de la línea tiene un solo motivo. El total de la línea ya la resta; el comprobante la muestra como «Canje de puntos». Las funciones `SECURITY DEFINER` de la API llegan con la 7.2.

## 5. Entregas

| Entrega | Qué                                                                                                                                                                        | Modelo                |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 7.1a    | Esta spec → Andrés aprueba                                                                                                                                                 | Opus                  |
| 7.1b    | Reglas puras en `core/puntos` con los casos de la sección 6 (TDD)                                                                                                          | Opus                  |
| 7.1c-1  | Migración 0047 y servicios: inscribir, retirar, saldo, ajuste, parámetros, código, reserva, vencimiento y correos, con integración                                         | Opus                  |
| 7.1c-2  | Ganar al emitir (caja, chat y web), aplicar el canje en la venta de caja, devolver y anular, liberar la reserva del pedido por chat vencido o cancelado                    | Opus                  |
| 7.1c-3  | Aplicar el canje reservado en el pedido por chat al confirmarse el pago (montos del pedido con el canje; migración 0048: el trigger del pago descuenta el canje reservado) | Opus                  |
| 7.1d-a  | Caja: inscribir, ver saldo y canjear con el código (la cotización ya trae el canje)                                                                                        | Opus                  |
| 7.1d-b  | Ficha del cliente (saldo, movimientos, retirar, ajuste del admin) y pantalla de parámetros                                                                                 | Sonnet, revisión Opus |
| 7.1d-c  | Chat: inscribir y canjear en el pedido (con la 7.1c-3)                                                                                                                     | Sonnet, revisión Opus |
| 7.2     | API para la web: saldo, pedir código, reservar canje en el pedido web (W9)                                                                                                 | Opus                  |

## 6. Casos de prueba

Valores por defecto de la regla 26. «Productos» es la suma de las líneas de producto con IGV.

**Ganar**

| N.º   | Caso                                                                              | Resultado                                                                         |
| ----- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| PT-01 | Boleta con DNI inscrito, productos S/ 159.90 en efectivo                          | Gana 159                                                                          |
| PT-02 | Web: productos S/ 100.00, cupón 10 % (S/ 90.00) y envío S/ 15.00                  | Gana 90                                                                           |
| PT-03 | Web: productos S/ 34.83                                                           | Gana 34                                                                           |
| PT-04 | Productos S/ 99.90 pagados con S/ 50.00 de nota de crédito y S/ 49.90 en efectivo | Gana 99                                                                           |
| PT-05 | Factura con RUC 10 de la misma persona                                            | No gana                                                                           |
| PT-06 | Boleta con DNI no inscrito, o a VARIOS                                            | No gana                                                                           |
| PT-07 | Inscrito hoy; compra de ayer                                                      | No gana por la de ayer                                                            |
| PT-08 | Pedido por chat confirmado el 2026-12-01 10:00                                    | Movimiento al confirmar, disponible desde 2026-12-08 10:00; a las 09:59:59 aún no |

**Canjear**

| N.º   | Caso                                                                                                                                            | Resultado                                                                                                                                        |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| PT-09 | Saldo 250; productos S/ 100.00; canjea 250                                                                                                      | Descuento S/ 5.00; total S/ 95.00; gana 95                                                                                                       |
| PT-10 | Canjea 95                                                                                                                                       | Rechazado: mínimo 100                                                                                                                            |
| PT-11 | Canjea 102                                                                                                                                      | Rechazado: múltiplo de 5                                                                                                                         |
| PT-12 | Productos S/ 50.00: canjea 750 (S/ 15.00, el 30 % exacto)                                                                                       | Aceptado                                                                                                                                         |
| PT-13 | Productos S/ 50.00: canjea 755 (S/ 15.10)                                                                                                       | Rechazado: pasa el 30 %                                                                                                                          |
| PT-14 | Productos S/ 33.30                                                                                                                              | Tope S/ 9.90 = 495 puntos; 500 rechazado                                                                                                         |
| PT-15 | Productos S/ 200.00 con cupón 20 % (S/ 160.00)                                                                                                  | Tope S/ 48.00 = 2 400 puntos                                                                                                                     |
| PT-16 | Productos S/ 100.00 y envío S/ 10.00                                                                                                            | Tope S/ 30.00 (sin el envío)                                                                                                                     |
| PT-17 | Saldo 1 000, de los que 300 aún no están disponibles; canjea 800                                                                                | Rechazado: disponible 700                                                                                                                        |
| PT-18 | Una línea de S/ 100.00 y canje de S/ 5.00                                                                                                       | Total S/ 95.00; base S/ 80.51; IGV S/ 14.49                                                                                                      |
| PT-19 | Líneas S/ 70.00 y S/ 29.90; canje S/ 5.00                                                                                                       | S/ 3.50 y S/ 1.50 (el décimo sobrante va al mayor resto)                                                                                         |
| PT-20 | Saldo 500; dos canjes de 400 al mismo tiempo **(integración)**                                                                                  | Uno reservado; el otro rechazado por saldo                                                                                                       |
| PT-21 | Saldo 500 con 400 reservados en un pedido web; canje de 200 en caja                                                                             | Rechazado: disponible 100                                                                                                                        |
| PT-22 | Pedido web con 400 reservados vence sin pagar                                                                                                   | Reserva liberada; disponible 500 otra vez                                                                                                        |
| PT-23 | Código incorrecto 5 veces / de hace 11 minutos / ya usado                                                                                       | Rechazado en los tres                                                                                                                            |
| PT-24 | Cliente sin correo verificable                                                                                                                  | No puede pedir código                                                                                                                            |
| PT-39 | Pedido por chat: productos S/ 100.00, envío S/ 10.00 y canje de 250 reservado con el código                                                     | El mensaje de pago dice S/ 105.00; al confirmar el pago de S/ 105.00 la venta lleva «Canje de puntos» S/ 5.00, el canje queda aplicado y gana 95 |
| PT-40 | Pago tardío de ese pedido con los 250 aún disponibles / ya usados en otra compra (PP-7)                                                         | Se vuelven a reservar y se confirma con S/ 105.00 / se cancela con «pago tardío sin puntos»                                                      |
| PT-41 | Pedido nuevo con canje de 500 (S/ 10.00) sobre S/ 40.00; se edita a S/ 20.00 (tope S/ 6.00) / se cambia el cliente / se edita a S/ 50.00 (PP-8) | Canje liberado con aviso / liberado / se mantiene                                                                                                |

**Devolver y anular**

| N.º   | Caso                                                                                                                    | Resultado                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| PT-25 | Venta de S/ 159.90 (159 puntos); devuelve S/ 59.90                                                                      | Revierte 59                                                                        |
| PT-26 | Tres prendas de S/ 33.30 (99 puntos); las devuelve una por una                                                          | Revierte 33, 33 y 33 (total 99)                                                    |
| PT-27 | Líneas S/ 60.00 y S/ 40.00 con canje de 250 puntos (S/ 3.00 y S/ 2.00; paga S/ 95.00, gana 95); devuelve la de S/ 38.00 | Devuelve S/ 38.00 en dinero, regresan 100 puntos usados y revierte 38 ganados      |
| PT-28 | Ganó 200, los canjeó en otra compra y luego devuelve la compra que los dio                                              | Saldo −200; no puede canjear; una compra de S/ 300.00 lo deja en +100 a los 7 días |
| PT-29 | Venta anulada que ganó 95 y usó 250                                                                                     | Revierte 95 y devuelve 250                                                         |

**Vencer, parámetros, ajustes e inscripción**

| N.º   | Caso                                                                                                        | Resultado                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| PT-30 | Última compra 2025-12-14, saldo 800; tarea del 2026-12-14 (365 días)                                        | No vence                                                                           |
| PT-31 | Misma cuenta; tarea del 2026-12-15 (366 días)                                                               | Vencen 800; saldo 0                                                                |
| PT-32 | Saldo −50 y 400 días sin comprar                                                                            | No vence nada                                                                      |
| PT-33 | Día 335 sin comprar, con correo                                                                             | Un correo de aviso; el día 336 no se repite                                        |
| PT-34 | La tarea no corrió el 2026-12-15 y corre el 16                                                              | Vence con fecha 2026-12-15                                                         |
| PT-50 | Rosa compró el 2027-01-26 y recibe 200 de regalo el 2028-03-01 (400 días sin comprar); tarea del 2028-03-02 | No vence                                                                           |
| PT-51 | Rosa, tarea del 2028-03-31 (día 30) / del 2028-04-01 (día 31)                                               | No vence / vence todo el saldo                                                     |
| PT-52 | Última compra 2025-12-14 y regalo el 2026-06-01                                                             | No se acorta: vence el 2026-12-15                                                  |
| PT-53 | Rosa; la tarea no corrió el 2028-04-01 y corre el 3                                                         | Vence con fecha 2028-04-01                                                         |
| PT-54 | Rosa recibe otro regalo el 2028-03-20                                                                       | Cuenta el último: vence el 2028-04-20                                              |
| PT-55 | Rosa, con correo; tareas del 2028-03-02 y del 3                                                             | Un correo el 2, que dice que vencen el 2028-04-01; el 3 no se repite               |
| PT-56 | Última compra 2025-12-14, avisado el día 335 y regalo el día 340 (2026-11-19)                               | El día 366 (2026-12-15) no vence y sale otro correo, con la fecha real: 2026-12-20 |
| PT-57 | El cliente compra mientras corre la tarea de vencer **(integración)**                                       | La compra cuenta: no vence                                                         |
| PT-35 | Valor del punto cambia a S/ 0.03 el 2026-12-10; canje del 2026-12-12                                        | Usa S/ 0.03                                                                        |
| PT-36 | Ajuste de +500 por `admin` con motivo / sin motivo / por una encargada                                      | Aceptado / rechazado / 403                                                         |
| PT-37 | Inscribir con pasaporte                                                                                     | Rechazado                                                                          |
| PT-38 | Inscribir en caja sin marcar los términos                                                                   | Rechazado                                                                          |

## 7. Indicadores (en `core/puntos`, una sola definición)

- **Pasivo de puntos** = saldo positivo vivo × valor del punto vigente (lo que costaría si todos canjearan hoy).
- **Costo del programa** del mes = puntos canjeados × valor al canjear.
- **Inscritos** y cuántos compraron en los últimos 90 días, frente a los no inscritos (con el CRM).

## 8. Decisiones de Andrés, 2026-12-15 («ok» a las propuestas P1 a P10)

1. **P1:** se canjea en múltiplos de 5 puntos (S/ 0.10).
2. **P2:** el código va solo al correo de la ficha; el SMS queda para después.
3. **P3:** el canje es un descuento «Canje de puntos» que baja el total y el IGV; el contador lo confirma antes de producción.
4. **P4:** en caja o chat se marca «Acepta los términos del programa» y se envían los términos por correo; en la web se inscribe el cliente. Los términos quedan en borrador para que Andrés o un abogado los revisen.
5. **P5:** las compras anteriores a inscribirse no suman.
6. **P6:** pagar con saldo de nota de crédito sí suma.
7. **P7:** la factura con RUC no suma.
8. **P8:** el 30 % se mide sobre los productos después del cupón, sin el envío.
9. **P9:** todo el saldo vence junto a los 12 meses de la última compra, con correo de aviso 30 días antes.
10. **P10:** ajustes a mano solo `admin`, con motivo y auditoría.

## 9. Propuestas PP-1 a PP-4 (aparecieron al escribir los casos; aprobadas el 2026-12-15)

**PP-1. El canje y la venta bajo costo.** Ejemplo: una polera en liquidación cuesta S/ 40.00 y su costo es S/ 32.00. Con 30 % de canje (S/ 12.00) se cobra S/ 28.00, bajo el costo. Hoy eso pide aprobación del `admin`. **Propuesta:** el canje **no** pide esa aprobación, porque el cliente ya ganó esos puntos con compras anteriores (son un costo del programa, no un descuento de la tienda). El reporte de margen lo muestra aparte.

**PP-2. Retirarse del programa.** **Propuesta:** al retirarse, el saldo positivo se pierde (movimiento «retiro»); un saldo negativo queda anotado y, si vuelve a inscribirse, sigue la misma cuenta.

**PP-3. Liquidación.** El cupón no aplica a líneas en liquidación. **Propuesta:** el canje sí, porque es saldo del cliente.

**PP-4. Descuento manual y canje juntos.** **Propuesta:** se pueden juntar; el tope del descuento manual por rol se mide antes del canje y no cuenta los puntos.

### Propuestas PP-5 y PP-6 (aparecieron al programar las reglas; aprobadas el 2026-12-15)

**PP-5. Valor del punto y múltiplo.** El canje se reparte en décimos de sol (regla 15), así que el múltiplo de canje debe valer un múltiplo de S/ 0.10. Ejemplo: si el punto pasa a valer S/ 0.03, con múltiplo 5 un canje de 105 puntos valdría S/ 3.15 y no se puede repartir. **Propuesta:** al cambiar los parámetros, el ERP no deja guardar un valor y un múltiplo que no den S/ 0.10 exactos (con S/ 0.03, el múltiplo pasa a 10). El caso PT-35 se prueba así.

**PP-6. Devolver parte de una línea con canje.** Ejemplo: 3 medias en una línea con S/ 1.00 de canje (50 puntos); la clienta devuelve una a la vez. **Propuesta:** regresan 16, 17 y 17 puntos (la misma resta de partes enteras de la regla 19), así la suma es 50 y nunca regresa más de lo usado.

### Propuestas PP-7 y PP-8 (aparecieron al programar el canje en el pedido por chat, 7.1c-3; aprobadas el 2026-12-16)

**PP-7. Pago tardío de un pedido con canje.** Ejemplo: pedido por chat con canje de 250 puntos (S/ 5.00), total S/ 105.00. A las 3 horas vence y los puntos se liberan (regla 18); la cliente paga S/ 105.00 a las 4 horas. **Propuesta:** al reabrir, el ERP vuelve a reservar los mismos 250 puntos si siguen disponibles y confirma con S/ 105.00. Si ya no alcanzan (los usó en otra compra), el pedido se cancela con motivo «pago tardío sin puntos» y el dinero se devuelve fuera del ERP, igual que el pago tardío sin stock.

**PP-8. Editar un pedido nuevo que ya tiene canje.** Ejemplo: pedido con canje de 500 puntos (S/ 10.00) sobre S/ 40.00 de productos; la vendedora quita una prenda y quedan S/ 20.00, cuyo tope es S/ 6.00. **Propuesta:** al guardar el cambio, el canje se mantiene si el cliente es el mismo y cabe en el nuevo tope; si no, se libera y la pantalla avisa que hay que pedir un código nuevo. Mientras el pedido siga «nuevo», los puntos quedan reservados hasta enviarlo a pago, cancelarlo o quitar el canje.

## 10. Puntos por la API de la tienda (entrega 7.2, W9)

Lo que la tienda web necesita del ERP para que la clienta vea su saldo, se inscriba y canjee en su compra. Sigue las reglas 1 a 28: solo cambia por dónde entra.

**Flujo**

1. La clienta tiene cuenta en la web **vinculada** a su ficha («Mis compras», `mis-compras.md`): ya probó con un código que el documento es suyo. Sin vínculo no ve ni usa puntos en la web (PP-9).
2. La tienda pregunta el saldo: `GET /v1/clientes/{cliente_web_id}/puntos`.
3. Si no está inscrita, la clienta acepta los términos en la web y la tienda llama `POST /v1/clientes/{cliente_web_id}/puntos/inscripcion` con `acepta_terminos: true` y la versión que mostró (P4).
4. Para canjear, la tienda **primero crea el pedido** (`POST /v1/pedidos`, como hoy). Con el pedido en `esperando_pago` (30 minutos):
   - pide el código con `POST /v1/pedidos/{id}/puntos` y `{ puntos }`; el ERP mide el tope con las líneas del pedido (regla 13) y envía el código al correo verificable de la ficha (regla 17);
   - lo confirma con `POST /v1/pedidos/{id}/puntos/confirmar` y `{ codigo }`; los puntos quedan reservados para el pedido y la respuesta trae el **total a pagar** con el canje;
   - o lo quita con `DELETE /v1/pedidos/{id}/puntos`.
5. El pago cobra el total con el canje (`POST /v1/pedidos/{id}/pago` ya lee el monto del ERP, P3 de `pago-web.md`). Al confirmarse el pago, la venta aplica el canje como en caja y chat (regla 15) y gana sobre lo pagado.
6. Si el pedido vence o la tienda lo cancela, la reserva se libera (regla 18).

**Reglas de la API**

1. Mismas protecciones que el resto de la API: token de servicio, esquemas `.strict()` en `packages/contratos`, límite por ruta y logs sin datos personales (regla 28).
2. El pedido debe ser de la misma cuenta web: el `cliente_web_id` del pedido debe estar vinculado a la ficha de la cuenta de puntos. Si no, `404` (no se revela si existe).
3. Respuesta del saldo: `inscrito` (`no` | `si` | `retirado`), `disponible`, `por_liberar`, `valor_disponible` (soles), `minimo`, `multiplo`, `valor_punto`, `tope_porcentaje` y la versión vigente de los términos. Nada de movimientos ni de otras compras.
4. Errores de negocio con los mismos códigos de la caja, en minúsculas: `puntos_minimo`, `puntos_multiplo`, `puntos_tope`, `puntos_saldo_insuficiente`, `puntos_sin_correo`, `puntos_codigo_incorrecto`, `puntos_codigo_vencido`, `puntos_ya_canjeado`, `pedido_no_editable`.
5. Límites: 5 códigos de puntos por cuenta web por hora, además del límite por IP.
6. Al programarla (2026-12-16) se precisó, sin cambiar las reglas 1 a 28:
   - El canje se pide solo si el pedido está a nombre del documento de la ficha vinculada (los puntos son del cliente de la venta, como en caja y chat). Si no, `puntos_otro_documento`.
   - Un segundo canje con uno ya reservado responde `puntos_ya_canjeado` (como en el chat): primero se quita. Además de los códigos de la regla 4, pueden salir `puntos_invalidos`, `puntos_sin_codigo`, `puntos_codigo_usado`, `puntos_codigo_bloqueado`, `puntos_no_inscrito`, `puntos_ya_inscrito`, `puntos_documento` y `puntos_terminos` (si la versión no es la vigente); `pedido_no_editable` es `409` y el límite de códigos, `429`.
   - El saldo trae el texto de los términos vigentes (versión y párrafos) para que la web los muestre.
   - `DELETE /v1/pedidos/{id}/puntos` lleva la cuenta en la consulta: `?cliente_web_id=`.
   - El canje guarda cuándo se reservó (`reservado_en`, 0049): en un pago tardío (PP-11) solo cuenta un canje que se llegó a reservar y cuyo monto explica lo cobrado.

**Propuestas (aprobadas 2026-12-16)**

**PP-9. Solo con la cuenta vinculada.** Ejemplo: alguien crea una cuenta en la web y escribe el DNI de otra persona. **Propuesta:** el saldo y el canje solo se ven con el vínculo de «Mis compras», que ya exige el código al correo de la ficha. Sin vínculo, la web muestra «Vincula tus compras para ver tus puntos».

**PP-10. El canje se pide después de crear el pedido.** Ejemplo: la clienta arma un carrito de S/ 150.00 y quiere usar 500 puntos. **Propuesta:** la tienda crea el pedido (reserva el stock 30 minutos) y recién entonces pide el código para ese pedido; el total a pagar baja a S/ 140.00. Así el tope se mide con los montos que calculó el ERP y la reserva tiene un dueño claro. Si la clienta tarda más de 30 minutos, el pedido vence y la reserva se libera.

**PP-11. Pago aprobado de un pedido web que ya venció, con canje.** Ejemplo: el pedido tenía 250 puntos (S/ 5.00) y la pasarela aprueba S/ 105.00 cuando el pedido ya venció. **Propuesta:** igual que PP-7: si los puntos siguen disponibles se vuelven a reservar y se confirma; si no, el cobro queda «pago a revisar» para el `admin` (como cualquier cobro que no se puede armar, P5 de `pago-web.md`), sin devolución automática.

**PP-12. Cómo entra la API a las tablas de puntos.** El rol `aspire_api` hoy no tiene acceso a ellas (0047). **Propuesta:** funciones `SECURITY DEFINER` estrechas (como las de la 0041 y «Mis compras»), con `EXECUTE` solo para `aspire_api`, y las reglas en `core`. Necesita la **migración 0049** (la fila se corre: fusión 0050, `aprobacion_id` 0051, seguimiento del CRM 0052 y contabilidad 0053+). En el mismo cambio, cancelar el pedido web libera su reserva (hoy no puede).

**Casos (aprobados 2026-12-16)**

| N.º   | Caso                                                                                 | Resultado                                                                                      |
| ----- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| PT-42 | Cuenta web sin vínculo pide el saldo                                                 | `404`                                                                                          |
| PT-43 | Cuenta vinculada e inscrita, 300 disponibles y 95 por liberar                        | `200` con `disponible` 300, `por_liberar` 95 y `valor_disponible` 6.00                         |
| PT-44 | Cuenta vinculada no inscrita: inscribe con términos / sin términos                   | Inscrita, canal `web` / `422`                                                                  |
| PT-45 | Pedido web de S/ 100.00 de productos y S/ 10.00 de envío; canje de 250 con el código | Total a pagar S/ 105.00; al confirmarse el pago, venta con «Canje de puntos» S/ 5.00 y gana 95 |
| PT-46 | Pedido de otra cuenta web                                                            | `404`                                                                                          |
| PT-47 | La tienda cancela el pedido con 250 reservados                                       | Reserva liberada; disponible otra vez                                                          |
| PT-48 | Dos pedidos web de la misma clienta piden 400 de 500 a la vez **(integración)**      | Uno reservado; el otro `puntos_saldo_insuficiente`                                             |
| PT-49 | Pago aprobado de un pedido vencido con canje, con puntos / sin puntos (PP-11)        | Se confirma con el canje / «pago a revisar»                                                    |

## 11. Revisión

- **2026-12-15:** Andrés aprueba la spec con los casos PT-01 a PT-38 y las propuestas PP-1 a PP-4 tal como están en la sección 9 («Ok continúa», tras pedirle el sí a PP-1..PP-4). Pendiente del contador (L2): el tratamiento contable del canje (regla 11).
- **2026-12-15:** Andrés aprueba PP-5 y PP-6 tal como están en la sección 9 («Ok fusiona», tras pedirle el sí a las dos).
- **2026-12-16:** Andrés aprueba PP-7 y PP-8 tal como están en la sección 9, con los casos PT-39 a PT-41.
- **2026-12-16:** Andrés aprueba PP-9 a PP-12 tal como están en la sección 10, con los casos PT-42 a PT-49 («Ok», tras la explicación de PP-11).
- **2026-12-25:** Andrés aprueba que los puntos de regalo duren al menos 30 días («Sí, 30 días»): regla 25-A, casos PT-50 a PT-54. El mismo día decide que se avise una vez con la fecha real a quien ya pasó los 365 días (regla 25-B, PT-55 y PT-56), que los 30 días queden fijos y que la última compra se lea con la cuenta ya bloqueada (PT-57).

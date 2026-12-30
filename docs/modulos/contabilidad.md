# Módulo: contabilidad (ola 9)

**Estado:** **nuevo alcance tras la reunión con el contador: sección 12, APROBADA por Andrés el 2026-12-30.** Las secciones 1 a 9 (asientos de partida doble) quedan como **referencia, sin programar**: en el RER el contador registra los asientos en su sistema.
**Roadmap:** `roadmap-maestro.md` §6.9 (ola 9, «después de L2») y carril local L2. Migraciones desde la **0060**, una por entrega. **Preguntas para la reunión:** `docs/reunion-contador.md` (12 preguntas) y `docs/respuestas-contador.md` (respuestas propuestas a las 47).
**Revisión manual: sí** (dinero, comprobantes y permisos).
**Relacionadas:** `facturacion.md` §11 (preguntas para el contador), `pos.md` pregunta 13 (saldo de nota vencido), `puntos.md` regla 11 y P3 (canje y pasivo), `compras.md` (factura del proveedor, percepción, diferencias), `inventario.md` (kardex y costo promedio), `pago-web.md` (pasarela), `.claude/rules/datos.md` (asientos en la misma transacción), ADR 0018.

## 1. Qué registra y qué decisión ayuda a tomar

Hoy el ERP guarda cada venta, nota, compra, movimiento de kardex y de caja con sus montos ya separados (base, IGV, total y costo por línea). Lo que falta es convertirlos en **asientos de partida doble** sobre el plan de cuentas, para que el contador no vuelva a digitar lo que el ERP ya sabe.

- **Registra:** un asiento por cada hecho con efecto contable (venta, nota de crédito, anulación, factura del proveedor, recepción, ajuste de inventario, movimiento y diferencia de caja, cobro por la pasarela), con su documento de origen, su periodo y su local.
- **Decisiones que ayuda a tomar:** cuánto se gana de verdad por mes y por tienda (después del costo y de los gastos de caja), cuánto IGV se pagará el mes (débito menos crédito, antes de que lo diga el contador), cuánto se debe a cada proveedor y cuándo vence, cuánta plata está «en camino» (Izipay, tarjeta) y si el arqueo cuadra con lo que llegó al banco.

## 2. Alcance de la ola 9

| Entrega | Qué                                                                                                                                                                       | Migración | Modelo        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------- |
| 9.1     | Esta spec, con el contador                                                                                                                                                | —         | Opus          |
| 9.2a    | Reglas puras en `core/contabilidad`: de un documento a su asiento (TDD con los casos de la sección 8)                                                                     | —         | Opus          |
| 9.2b    | Tablas (plan de cuentas, mapa de cuentas, periodo, asiento y sus líneas), servicios enganchados en cada operación y asientos de lo ya registrado desde la fecha de inicio | 0060      | Opus          |
| 9.2c    | Pantallas: libro diario, mayor por cuenta, balance de comprobación y exportación al contador                                                                              | —         | Sonnet        |
| 9.3     | Cuentas por cobrar y por pagar (vencimientos, pagos a proveedores)                                                                                                        | 0061      | Opus + Sonnet |
| 9.4     | Conciliación: Yape, Plin, tarjeta e importación de abonos de Izipay contra el arqueo y la web                                                                             | 0062      | Opus + Sonnet |
| 9.5     | Registros del SIRE (ventas y compras) y libros electrónicos (PLE)                                                                                                         | 0063      | Opus          |
| 9.6     | Cierre mensual y estados financieros                                                                                                                                      | 0064      | Opus + Sonnet |

El alcance de 9.3 a 9.6 depende de la pregunta CT-P1: si el contador lleva los libros en su propio programa, 9.5 y 9.6 se achican a exportar y cuadrar.

**Falta agregar (2026-12-25):** los hechos de la ola 10, posteriores a este borrador, aún no tienen asiento ni caso en las secciones 5 y 8: anticipo de personalización y su regularización, costo del taller, cambio y reposición por garantía, y liquidación de importaciones con su diferencia de cambio. Se escriben con las respuestas del contador (`respuestas-contador.md`, sección D) y se aprueban con la spec.

**No entra:** planilla, activos fijos y depreciación, impuesto a la renta y pagos a cuenta (los calcula el contador), moneda extranjera (hoy todo es en soles; si una compra llega en dólares se agrega con su caso), centros de costo más allá del local.

## 3. Reglas (propuesta)

**Asiento**

1. **Partida doble:** cada asiento tiene al menos dos líneas, cada línea va al debe **o** al haber (nunca a los dos, nunca cero) y la suma del debe es igual a la del haber, al céntimo. Uno descuadrado no se guarda (`ASIENTO_DESCUADRADO`).
2. **Montos en `numeric(14,2)`**, tomados de lo que el documento ya guarda. El asiento **no recalcula** IGV ni bases: usa la suma de las líneas del comprobante (que es lo que se envió a SUNAT), aunque el IGV recalculado sobre el total diera un céntimo distinto (caso CT-20).
3. **Mismo momento que la operación:** el asiento se crea en la misma transacción que el hecho que lo origina (`.claude/rules/datos.md`). Si la operación falla, no queda asiento; si el asiento no se puede armar (por ejemplo, falta una cuenta en el mapa), la operación **no** se cancela: el hecho queda «pendiente de contabilizar» con aviso al contador y al admin (ver CT-P11). Así una cuenta mal configurada no detiene la caja.
4. **Un asiento por hecho:** el par (documento de origen, hecho) es único. Repetir la llamada no crea otro (idempotente).
5. **Inmutable:** un asiento no se edita ni se borra. Una anulación, una nota de crédito o una corrección generan **otro** asiento (el inverso, o el que corresponda), que apunta al primero.
6. **Fecha y periodo:** la fecha contable es la del hecho en Lima (la venta, la emisión de la nota, la fecha de emisión de la factura del proveedor). El periodo es el mes de esa fecha. Un periodo cerrado no recibe asientos (ver CT-P10 para un documento con fecha de un mes ya cerrado).
7. **Local:** cada línea lleva el local (tienda, central, virtual, web) como dimensión, para tener resultado por tienda sin multiplicar las cuentas.
8. **Cuentas configurables:** el código no lleva números de cuenta. Un **mapa de cuentas** dice qué cuenta usa cada concepto (venta de mercadería, IGV débito, caja de tal caja, Yape, etc.). Solo `admin` y `contador` lo cambian, con auditoría; un cambio vale para los asientos nuevos, nunca reescribe los viejos.
9. **Fecha de inicio:** se contabiliza desde una fecha que define el contador (la de activación del RUC o el inicio del piloto). Lo anterior no tiene asiento, salvo el **asiento de apertura** que arma el contador (inventario inicial valorizado, caja, capital).

**Ventas** 10. La venta y su costo son **dos asientos** (ingreso y costo de ventas), los dos al emitir la venta. El costo usa `costo_total` de cada línea de producto (lo que guardó el kardex). Las líneas de servicio (envío) no tienen costo. 11. El cobro entra a la cuenta de cada medio de pago: efectivo a la caja de esa caja, Yape y Plin a su cuenta (CT-P4), tarjeta y pasarela a «cobros por liquidar» hasta la conciliación (9.4), nota de crédito al saldo a favor del cliente. 12. Una venta **anulada** (comunicación de baja) genera el asiento inverso de la venta y del costo con la fecha de la anulación. 13. Una **nota de crédito** de devolución revierte el ingreso y el IGV por lo devuelto y devuelve el costo al inventario (con el costo con que salió). El dinero va a la cuenta del medio de reembolso o, si queda saldo, al **saldo a favor del cliente** (pasivo).

**Compras e inventario** 14. La **factura del proveedor** registra la compra, el IGV como crédito fiscal, la percepción y la cuenta por pagar. 15. La **recepción** mueve el inventario (lo valoriza el kardex). Cómo se cruzan recepción y factura en el tiempo es la pregunta CT-P6. 16. Los **ajustes** de inventario (merma, dañado, robo, conteo, diferencia de transferencia) van a gasto si son salida y a ingreso si son entrada, al costo del kardex. 17. Las **transferencias** entre almacenes no generan asiento: el inventario sigue en la misma cuenta y solo cambia el local (regla 7). El faltante en tránsito se contabiliza con su ajuste.

**Caja** 18. Retiro a bóveda, ingreso de sencillo y pago menor generan asiento. Un pago menor necesita su **cuenta de gasto**: hoy solo tiene un motivo libre (CT-P8). 19. La **diferencia de arqueo** (faltante o sobrante por medio de pago) va a gasto o a ingreso al cerrar el turno.

## 4. Plan de cuentas propuesto (PCGE; el contador confirma las subcuentas)

| Concepto del ERP                                         | Cuenta propuesta                                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Efectivo de cada caja y bóveda                           | 101 Caja (una subcuenta por caja y una por bóveda, o una sola con el local como dimensión: CT-P5) |
| Cuenta bancaria donde llegan Yape, Plin y transferencias | 104 Cuentas corrientes                                                                            |
| Cobros con tarjeta y por Izipay aún no abonados          | 103 Efectivo en tránsito (o una 16x: CT-P4)                                                       |
| Facturas por cobrar (si algún día hay crédito)           | 121 Facturas, boletas y otros comprobantes por cobrar                                             |
| Saldo a favor del cliente por nota de crédito            | 122 Anticipos de clientes                                                                         |
| Mercadería                                               | 201 Mercaderías                                                                                   |
| IGV débito y crédito                                     | 40111 IGV cuenta propia                                                                           |
| Percepción del IGV que cobra el proveedor                | 40113 IGV régimen de percepciones                                                                 |
| Facturas por pagar a proveedores                         | 4212 Facturas por pagar emitidas                                                                  |
| Recepción sin factura del proveedor                      | 4211 No emitidas (CT-P6)                                                                          |
| Pasivo de puntos vivos                                   | 49x Pasivo diferido (CT-P9)                                                                       |
| Compra de mercadería                                     | 6011 Mercaderías                                                                                  |
| Variación de existencias                                 | 6111 Mercaderías                                                                                  |
| Comisión de Izipay y del POS de tarjeta                  | 639 Servicios prestados por terceros (gastos bancarios)                                           |
| Merma, robo, faltante de caja                            | 659 Otros gastos de gestión (CT-P7)                                                               |
| Costo de ventas                                          | 6912 Mercaderías, venta local                                                                     |
| Venta de mercadería                                      | 7012 Mercaderías, venta local                                                                     |
| Envío cobrado                                            | 7032 Servicios, venta local                                                                       |
| Devoluciones sobre ventas                                | 7092 Devoluciones de mercaderías, venta local (o directo en 7012: CT-P3)                          |
| Descuentos concedidos                                    | 74 Descuentos concedidos (o neto en 7012: CT-P2)                                                  |
| Sobrante de inventario o de caja, saldo de nota vencido  | 759 Otros ingresos de gestión (CT-P7, CT-P12)                                                     |

## 5. Qué hecho genera qué asiento (propuesta)

| Hecho (módulo)                             | Debe                                               | Haber                                     |
| ------------------------------------------ | -------------------------------------------------- | ----------------------------------------- |
| Venta emitida (caja, chat, web)            | Medio de cobro (101, 104, 103 o 122)               | 7012 y 7032 por la base; 40111 por el IGV |
| Costo de esa venta                         | 6912                                               | 201                                       |
| Nota de crédito por devolución             | 7092 (o 7012) y 7032 por la base; 40111 por el IGV | Medio de reembolso o 122                  |
| Reingreso al inventario de esa nota        | 201                                                | 6912                                      |
| Anulación de venta                         | Inverso de la venta y del costo                    |                                           |
| Saldo de nota que vence sin usarse         | 122                                                | 759 (CT-P12)                              |
| Factura del proveedor                      | 6011 base; 40111 IGV; 40113 percepción             | 4212 total                                |
| Recepción de mercadería                    | 201                                                | 6111 (destino; CT-P6)                     |
| Ajuste de salida (merma, robo, conteo)     | 659                                                | 201                                       |
| Ajuste de ingreso (sobrante)               | 201                                                | 759                                       |
| Retiro a bóveda                            | 101 bóveda                                         | 101 caja                                  |
| Ingreso de sencillo                        | 101 caja                                           | 101 bóveda (u origen)                     |
| Pago menor                                 | Cuenta de gasto (CT-P8)                            | 101 caja                                  |
| Faltante de arqueo                         | 659                                                | Cuenta del medio                          |
| Sobrante de arqueo                         | Cuenta del medio                                   | 759                                       |
| Canje de puntos                            | Según CT-P9                                        |                                           |
| Abono de Izipay o del POS de tarjeta (9.4) | 104 neto; 639 comisión; 40111 IGV de la comisión   | 103                                       |
| Pago a proveedor (9.3)                     | 4212                                               | 104                                       |

## 6. Permisos (nuevos; revisión manual)

| Acción                                                              | admin | contador | gerente | resto |
| ------------------------------------------------------------------- | ----- | -------- | ------- | ----- |
| `contabilidad.ver` (diario, mayor, balance)                         | ✔     | ✔        | ✔       | —     |
| `contabilidad.exportar`                                             | ✔     | ✔        | —       | —     |
| `contabilidad.configurar` (plan y mapa de cuentas, fecha de inicio) | ✔     | ✔        | —       | —     |
| `contabilidad.asiento_manual` (ajustes del contador)                | —     | ✔        | —       | —     |
| `contabilidad.cerrar_periodo`                                       | ✔     | ✔        | —       | —     |

El contador sigue sin ver precios de lista ni stock por SKU (`CLAUDE.md`): los asientos muestran montos por documento y cuenta, no por SKU. El asiento manual lo hace solo el contador para que las correcciones queden con un solo responsable (CT-P13).

## 7. Modelo de datos (borrador, migración 0060)

- `cuenta_contable`: código, nombre, naturaleza (deudora o acreedora), si recibe asientos (las de último nivel), activa.
- `mapa_cuenta`: concepto del ERP (lista fija en `core`) → cuenta, con vigencia desde; historial, nunca se sobreescribe.
- `periodo_contable`: año y mes, estado (abierto, cerrado), quién y cuándo lo cerró.
- `asiento`: fecha, periodo, glosa, origen (tipo y id del documento), hecho, asiento al que revierte, `created_by`; único por (origen, hecho).
- `asiento_linea`: asiento, cuenta, local, debe, haber (`numeric(14,2)`, uno de los dos en cero), documento de tercero (RUC o DNI) cuando la cuenta lo pide (121, 122, 4212).
- `contabilizacion_pendiente`: hecho que no se pudo contabilizar, con el motivo, hasta que se reintente.
- Un trigger diferido comprueba que cada asiento cuadre al terminar la transacción, como ya se hace con `existencia` y el kardex.

## 8. Casos de prueba (propuestos; se aprueban con la spec)

Las cuentas se escriben con la propuesta de la sección 4; si el contador cambia una cuenta, el caso cambia de cuenta, no de monto.

| Caso  | Entrada                                                                             | Asiento esperado                                                                                                                                                              |
| ----- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CT-01 | Boleta en caja: un polo a S/ 59.90, en efectivo. Costo del kardex 32.500000         | Debe 101 caja 59.90 · Haber 7012 50.76, 40111 9.14. Costo: Debe 6912 32.50 · Haber 201 32.50                                                                                  |
| CT-02 | Venta de S/ 150.00 pagada con 100.00 en efectivo y 50.00 por Yape                   | Debe 101 caja 100.00, 104 50.00 · Haber 7012 127.12, 40111 22.88                                                                                                              |
| CT-03 | Pedido por chat: zapatilla S/ 89.90 más envío S/ 10.00, por Yape                    | Debe 104 99.90 · Haber 7012 76.19, 7032 8.47, 40111 15.24                                                                                                                     |
| CT-04 | Línea de S/ 100.00 con 20% de descuento (cobrado 80.00 en efectivo)                 | Con CT-P2 = neto: Debe 101 80.00 · Haber 7012 67.80, 40111 12.20. Con CT-P2 = bruto: Debe 101 80.00, 74 16.95 · Haber 7012 84.75, 40111 12.20                                 |
| CT-05 | Devolución total de CT-01 con nota de crédito que queda como saldo                  | Debe 7092 50.76, 40111 9.14 · Haber 122 59.90. Reingreso: Debe 201 32.50 · Haber 6912 32.50                                                                                   |
| CT-06 | Ese saldo se usa entero en una venta de S/ 59.90                                    | Debe 122 59.90 · Haber 7012 50.76, 40111 9.14 (más su costo)                                                                                                                  |
| CT-07 | Ese saldo vence sin usarse                                                          | Debe 122 59.90 · Haber 759 59.90 (si CT-P12 lo confirma)                                                                                                                      |
| CT-08 | Devolución por falla de CT-02, reembolsada en efectivo                              | Debe 7092 127.12, 40111 22.88 · Haber 101 caja 150.00 (más el reingreso al costo)                                                                                             |
| CT-09 | Venta web de S/ 200.00 pagada por Izipay                                            | Debe 103 200.00 · Haber 7012 169.49, 40111 30.51                                                                                                                              |
| CT-10 | Factura del proveedor: base 1,000.00, IGV 180.00, percepción 2% de 1,180.00 = 23.60 | Debe 6011 1,000.00, 40111 180.00, 40113 23.60 · Haber 4212 1,203.60                                                                                                           |
| CT-11 | Recepción de esa compra, valorizada por el kardex en 1,000.00                       | Debe 201 1,000.00 · Haber 6111 1,000.00                                                                                                                                       |
| CT-12 | Ajuste por merma: 2 unidades a costo promedio 22.456789                             | Debe 659 44.91 · Haber 201 44.91 (el total redondeado que guardó el kardex)                                                                                                   |
| CT-13 | Transferencia de TDA1 a TDA2, recibida completa                                     | Sin asiento                                                                                                                                                                   |
| CT-14 | Retiro a bóveda de S/ 500.00 al cerrar el turno                                     | Debe 101 bóveda 500.00 · Haber 101 caja 500.00                                                                                                                                |
| CT-15 | Arqueo con faltante de 5.00 en efectivo y sobrante de 0.50 en Yape                  | Debe 659 5.00 · Haber 101 caja 5.00. Debe 104 0.50 · Haber 759 0.50                                                                                                           |
| CT-16 | Anulación de la venta de CT-01 por comunicación de baja                             | El inverso exacto de los dos asientos de CT-01, con la fecha de la baja y enlazado a ellos                                                                                    |
| CT-17 | Se pide contabilizar dos veces la misma venta                                       | Un solo asiento                                                                                                                                                               |
| CT-18 | Un asiento con debe 100.00 y haber 99.99                                            | Se rechaza con `ASIENTO_DESCUADRADO`                                                                                                                                          |
| CT-19 | La cuenta de Plin no está en el mapa y se cobra una venta por Plin                  | La venta se guarda; queda «pendiente de contabilizar» con aviso; al completar el mapa y reintentar, se crea el asiento con la fecha de la venta (si su periodo sigue abierto) |
| CT-20 | Venta de 3 medias a 12.90 con 10% y una camiseta a 59.90 con 5% (total 91.90)       | Haber 7012 **77.89** y 40111 **14.01**, la suma de las líneas del comprobante (91.90 ÷ 1.18 daría 77.88)                                                                      |
| CT-21 | Venta con canje de 500 puntos (S/ 10.00)                                            | Pendiente de CT-P9                                                                                                                                                            |
| CT-22 | Factura del proveedor con fecha de emisión de un mes ya cerrado                     | Pendiente de CT-P10                                                                                                                                                           |

## 9. Preguntas para el contador (CT-P1 a CT-P13) y propuesta

Cada una con un ejemplo, para llevarlas tal cual a la reunión.

1. **CT-P1 · ¿Dónde se llevan los libros?** ¿El contador usa su propio programa (Concar, Contasis, Siscont u otro) y solo quiere recibir los asientos, o los libros se llevan en el ERP? _Propuesta:_ el ERP genera los asientos y los exporta en el formato de su programa (Excel o el que pida); los libros oficiales los presenta él. Si dice que sí, 9.5 y 9.6 se reducen a exportar y cuadrar.
2. **CT-P2 · Descuentos.** Un polo de S/ 100 vendido en S/ 80: ¿se registra la venta neta (7012 por 67.80) o bruta con el descuento aparte (7012 por 84.75 y 74 por 16.95)? El comprobante ya sale neto. _Propuesta:_ neto, igual que el comprobante; el ERP ya reporta los descuentos en Análisis.
3. **CT-P3 · Devoluciones.** ¿Las notas de crédito van a 7092 o restan directo de 7012? _Propuesta:_ 7092, para ver cuánto se devuelve.
4. **CT-P4 · Yape, Plin y tarjeta.** ¿Yape y Plin llegan a una cuenta bancaria de la empresa (104) o a un celular personal? ¿La tarjeta del POS y la pasarela se registran como «por liquidar» hasta el abono? _Propuesta:_ Yape y Plin a 104 (una subcuenta por cuenta), tarjeta e Izipay a 103 hasta conciliar en 9.4.
5. **CT-P5 · Caja.** ¿Una subcuenta 101 por caja y por bóveda, o una sola con el local como dato? _Propuesta:_ una por caja y una bóveda por tienda (son pocas y ayudan a cuadrar).
6. **CT-P6 · Compras.** La mercadería suele llegar antes que la factura. ¿El inventario se registra al recibir (con una provisión 4211 hasta que llegue la factura) o todo al registrar la factura? ¿Usa el destino 60/61 o directo 201 contra 4212? _Propuesta:_ al registrar la factura, 6011/40111/4212; al recibir, el destino 201/6111. Las compras sin factura (`compras.md`) son su decisión.
7. **CT-P7 · Mermas, robos y diferencias.** ¿Qué subcuentas para merma, dañado, robo, faltante de caja y sobrantes? ¿Alguna necesita sustento para que sea gasto deducible (acta, denuncia)? _Propuesta:_ 659 y 759 con subcuenta por motivo; el ERP ya guarda quién aprobó y por qué.
8. **CT-P8 · Pagos menores de caja.** Hoy un egreso de caja solo tiene un motivo libre («agua», «taxi»). ¿Le sirve una lista corta de tipos de gasto (movilidad, útiles, limpieza, otros), cada uno con su cuenta, y que la vendedora pida comprobante? _Propuesta:_ sí, lista corta que configura el contador; pide un cambio chico en caja (se aprueba aparte).
9. **CT-P9 · Puntos.** Hoy el canje es un descuento «Canje de puntos» que baja el total y el IGV del comprobante (`puntos.md` P3). ¿Lo confirma? ¿Se registra un pasivo por los puntos vivos al darlos (ingreso diferido) o solo se reconoce al canjear? Ejemplo: se dan 1,000 puntos (S/ 20) en una venta de S/ 1,000; ¿se difieren S/ 20 del ingreso hasta el canje o el vencimiento? _Propuesta:_ descuento al canjear (como hoy) y el pasivo solo como dato de gestión en el reporte de puntos, sin asiento, mientras el programa sea chico; se revisa al primer cierre anual.
10. **CT-P10 · Periodo cerrado.** Llega en enero una factura de proveedor con fecha 28 de diciembre y diciembre ya está cerrado. ¿Se reabre diciembre o se registra en enero? _Propuesta:_ el ERP no deja registrarla en un periodo cerrado; el contador decide reabrirlo (queda auditado) o registrarla en el periodo abierto con su fecha de emisión real para el registro de compras.
11. **CT-P11 · Si falta una cuenta.** Si el mapa de cuentas está incompleto, ¿prefiere que la venta se detenga o que quede «pendiente de contabilizar» con aviso? _Propuesta:_ pendiente con aviso (regla 3); la caja nunca se detiene por la contabilidad.
12. **CT-P12 · Saldo de nota vencido** (es la pregunta 13 de `pos.md`). Un saldo a favor de S/ 59.90 vence sin usarse: ¿pasa a ingreso (759) o queda como pasivo hasta que prescriba? ¿Y le parece bien el cambio de talla como nota más venta nueva?
13. **CT-P13 · Asientos manuales.** ¿Necesita registrar asientos a mano en el ERP (provisiones, ajustes de cierre), o eso lo hace en su programa? _Propuesta:_ solo si CT-P1 dice que los libros se llevan en el ERP.

**Preguntas que ya estaban abiertas y se llevan a la misma reunión** (no son de esta spec, pero bloquean producción): régimen tributario y fecha de activación del RUC (`facturacion.md` §11 pregunta 5; hoy se supone RMT); plazos de envío y resumen diario de boletas; DNI desde S/ 700; motivos de nota de crédito; código de producto SUNAT; bolsas (ICBPER); SIRE: si acepta las propuestas de SUNAT o quiere reemplazarlas con lo del ERP. Recordatorio para la reunión: en el RMT, con ingresos de hasta 300 UIT al año se llevan registro de ventas, registro de compras y libro diario simplificado; por encima, contabilidad completa. El contador confirma cuál aplica.

## 10. Revisión

- **2026-12-16:** borrador escrito para la reunión L2. Nada aprobado aún.
- **2026-12-26:** cuentas corregidas contra el PCGE modificado 2019: venta local 7012 (la 7011 es exportación), costo de ventas local 6912 (la 6911 es exportación), servicios 7032 (la 704 es de subproductos) y devoluciones 7092. No cambia ningún monto. Las respuestas propuestas a CT-P1 a CT-P13 están en `respuestas-contador.md`; la de CT-P6 cambia el asiento de recepción (4211) y, si el contador la confirma, se reescriben CT-10 y CT-11. Sigue en borrador.
- **2026-12-25:** migraciones renumeradas de la 0060 a la 0064 (la ola 10 y la guía de remisión usaron la 0054 a la 0059). Corregido el valor de los puntos en CT-P9 y CT-21: 100 puntos = S/ 2 (`puntos.md`, regla 12), no S/ 1. Anotados los hechos de la ola 10 que faltan. Sigue en borrador.
- **2026-12-28:** las migraciones de esta spec empiezan en la **0062**: el recojo en tienda usó la 0060 y las bolsas toman la 0061. Los números de las secciones anteriores se corrigen al abrir la entrega.
- **2026-12-30, reunión con el contador (contada por Andrés):** la empresa está en el **RER** (no en el RMT, como suponían las secciones anteriores): para SUNAT bastan el registro de compras y el de ventas. **Los asientos los registra el contador en su sistema**; en el ERP la contabilidad queda solo como información de gestión. Con esto, los asientos oficiales, el libro diario, los PLE y los estados financieros (9.2 a 9.6) pierden sentido tal como están: **hay que volver a definir el alcance antes de programar**. Sigue en borrador.

## 11. Cuadro de movimientos de banco y efectivo (propuesta, 2026-12-30)

Recomendación del contador, pedida por Andrés. **Sin aprobar y sin programar:** faltan sus casos.

- **Registra:** cada entrada y salida de banco, Yape, Plin, tarjeta y efectivo, con su sustento.
- **Decisiones que ayuda a tomar:** cuánto dinero hay y dónde, qué cobros no llegaron al banco y qué gastos faltan sustentar antes de declarar.
- **Regla central:** un movimiento sin comprobante **se anota igual**, marcado «por sustentar», para ver con el contador cómo sustentarlo.

| Columna          | Contenido                             |
| ---------------- | ------------------------------------- |
| Fecha            | La del movimiento                     |
| Medio            | Banco, Yape, Plin, tarjeta o efectivo |
| N.º de operación | El del banco o la billetera, si tiene |
| Descripción      | Qué fue y con quién                   |
| Ingreso / Salida | Monto en soles                        |
| Saldo            | Por cuenta o por caja                 |
| Comprobante      | Tipo, serie y número                  |
| Sustento         | Sustentado / por sustentar            |
| Nota             | Cómo se piensa sustentar              |

**De dónde sale:** el ERP ya tiene los cobros de las ventas (medio y número de operación) y los movimientos de caja. No registra todos los pagos que salen del banco (proveedores, comisiones, alquiler), así que hace falta el estado de cuenta del banco, cargado a mano o importado. Mientras no exista, se puede llevar en Excel.

## 12. Nuevo alcance de la ola 9 en el RER (propuesta, 2026-12-30; por aprobar)

En el RER bastan el registro de ventas y el de compras, y el contador lleva los asientos en su sistema (sección 10). Por eso la ola 9 deja de construir contabilidad y pasa a **darle al contador lo que necesita y a Andrés lo que debe vigilar**. Ninguna entrega recalcula ni reemplaza lo que declara el contador: son estimados para planificar.

### 12.1 Entregas

| Entrega | Qué registra o muestra                                                                                                                                            | Qué decisión ayuda a tomar                                                                                                                                 | Migración |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 9.2     | **Impuestos del mes y límite del RER** (lectura): IGV estimado a pagar, cuota del RER (1.5 %) y lo vendido y comprado en el año frente al tope de S/ 525,000      | Cuánta plata separar para SUNAT cada mes y cuándo hay que cambiar de régimen antes de pasarse                                                              | —         |
| 9.3     | **Registros de ventas y de compras para el contador** (Excel mensual): un renglón por comprobante y nota, con las columnas del registro                           | Que el contador cargue el mes sin volver a digitar y que se vea qué falta antes de declarar (facturas de proveedor sin registrar, comprobantes rechazados) | —         |
| 9.4     | **Cuadro de movimientos de banco y efectivo** (sección 11): cuentas, cobros que el ERP ya tiene, carga del estado de cuenta, movimientos a mano y «por sustentar» | Cuánto dinero hay y dónde, qué cobros no llegaron al banco y qué gastos faltan sustentar                                                                   | 0065      |
| 9.5     | **Conciliación de cobros**: Yape, Plin, tarjeta e Izipay del ERP contra los abonos del estado de cuenta                                                           | Qué cobro no llegó o llegó con otro monto, y cuánto cobra de comisión cada medio                                                                           | — o 0066  |

**Sale de la ola 9:** asientos, plan y mapa de cuentas, libro diario y mayor, PLE, cierre y estados financieros (secciones 2 a 9). Cuentas por pagar a proveedores con vencimientos queda para cuando Andrés lo pida.
**No es de esta ola, pero sigue pendiente con el contador:** CONT-1 a CONT-4 (`reunion-contador.md`): cambio por uno más caro, flete gratis, guía de remitente en envíos y vencimiento de diciembre. Son de facturación y caja.

### 12.2 Reglas propuestas para 9.2 (dinero: TDD con los casos de 12.3)

1. **Mes:** calendario en Lima, por fecha de emisión del comprobante (ventas) y de la factura del proveedor (compras).
2. **Ventas del mes (base):** suma de la base imponible de boletas y facturas emitidas, **menos** la base de las notas de crédito emitidas en el mes. Comprobantes anulados (de baja) no cuentan. Los anticipos de personalización cuentan al emitirse; su regularización resta lo ya contado (no se cuenta dos veces).
3. **IGV de ventas:** igual, con el IGV de las líneas (la suma de líneas, como el comprobante).
4. **IGV de compras (crédito fiscal):** el IGV de las facturas de proveedor registradas en el mes y no anuladas.
5. **IGV estimado a pagar** = IGV de ventas − IGV de compras − saldo a favor del mes anterior − percepciones del mes. Si sale negativo, se paga 0 y la diferencia pasa como saldo a favor al mes siguiente.
6. **Cuota del RER** = 1.5 % de las ventas del mes (regla 2), redondeada al sol (por confirmar con el contador: RE-P2).
7. **Límite del RER:** ventas acumuladas del año (regla 2, enero a la fecha) frente a **S/ 525,000**; aviso al admin y al gerente al pasar el **70 %** y el **90 %**. Las compras del año se miden igual frente al mismo tope (por confirmar: RE-P3).
8. Todo dice «estimado»; la cifra oficial es la del contador.

**Agregadas al programar la 9.2b (2026-12-30); aprobadas por Andrés el mismo día** (tarjeta «Ok a las cuatro») (`pruebas.md`: casos de dinero que la spec no cubría): 9. Un comprobante **rechazado** por SUNAT no cuenta (nunca fue válido). Pendiente, enviado, aceptado y observado sí cuentan. Uno **por dar de baja** (venta anulada) no cuenta, igual que uno de baja. 10. **Crédito fiscal:** la factura de proveedor (tipo 01) registrada; la **DUA** de una importación, por su fecha de numeración: IGV más IPM, y su percepción; un **gasto de importación con factura**, real y no anulado: su IGV en soles (por el tipo de cambio, a 2 decimales). **Una boleta de proveedor no da crédito.** 11. **Compras del año** (tope, RE-P3): la base de las facturas y boletas de proveedor registradas y la base en soles de los gastos de importación reales. La factura comercial del exterior todavía no tiene un monto en soles registrado: se suma cuando el contador diga con qué tipo de cambio. 12. **Saldo a favor:** se arrastra mes a mes desde **diciembre de 2026** (primer mes declarado), que empieza en 0.

### 12.3 Casos propuestos (9.2)

| Caso  | Entrada                                                                                                      | Resultado esperado                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| RE-01 | Mes con ventas base 10,000.00 e IGV 1,800.00; compras con IGV 1,080.00; sin saldo ni percepción              | IGV a pagar 720.00; cuota RER 150                                          |
| RE-02 | Ventas base 10,000.00; nota de crédito del mes base 500.00, IGV 90.00                                        | Ventas 9,500.00; IGV de ventas 1,710.00; cuota RER 143 (142.50 redondeado) |
| RE-03 | IGV de ventas 900.00, de compras 1,300.00                                                                    | IGV a pagar 0.00; saldo a favor 400.00 al mes siguiente                    |
| RE-04 | Mes siguiente a RE-03: IGV de ventas 1,000.00, de compras 200.00                                             | IGV a pagar 400.00 (1,000 − 200 − 400)                                     |
| RE-05 | IGV de ventas 1,800.00, de compras 1,080.00, percepción del mes 23.60                                        | IGV a pagar 696.40                                                         |
| RE-06 | Una boleta del mes anulada (de baja) de base 100.00                                                          | No cuenta en ventas ni en IGV                                              |
| RE-07 | Nota de crédito emitida en enero sobre una venta de diciembre                                                | Resta en enero, no en diciembre                                            |
| RE-08 | Anticipo de personalización base 50.85 en marzo y venta final con regularización en abril, total base 101.69 | Marzo 50.85; abril 50.84                                                   |
| RE-09 | Ventas acumuladas del año 367,500.00 (70 % de 525,000)                                                       | Primer aviso «70 %»                                                        |
| RE-10 | Acumulado 367,499.99                                                                                         | Sin aviso                                                                  |
| RE-11 | Acumulado 472,500.00 (90 %)                                                                                  | Aviso «90 %»                                                               |
| RE-12 | Acumulado 525,000.01                                                                                         | Aviso «límite superado: hablar con el contador»                            |
| RE-13 | Factura de proveedor anulada                                                                                 | Su IGV no entra al crédito                                                 |
| RE-14 | Boleta rechazada por SUNAT de base 100.00 y una observada de base 50.00                                      | Cuenta solo la observada: 50.00                                            |
| RE-15 | Boleta de proveedor con IGV 18.00                                                                            | No da crédito: IGV de compras 0.00                                         |
| RE-16 | DUA con IGV 160.00, IPM 20.00 y percepción 35.00                                                             | Crédito 180.00; percepción 35.00                                           |
| RE-17 | Gasto de importación con factura en dólares: IGV 18.00 y tipo de cambio 3.756                                | Crédito 67.61                                                              |
| RE-18 | Diciembre deja saldo a favor 100.00; enero: IGV de ventas 300.00 y sin compras                               | Enero paga 200.00                                                          |

### 12.4 Preguntas (RE-P1 a RE-P5, con propuesta)

1. **RE-P1 · Alcance.** ¿Aprueba el nuevo alcance de 12.1? _Propuesta:_ sí, en el orden 9.2, 9.3, 9.4, 9.5.
2. **RE-P2 · Cuota RER redondeada al sol.** _Propuesta:_ sí, como en la declaración; confirmar con el contador.
3. **RE-P3 · Tope de compras.** El RER también pone tope a las adquisiciones del año. _Propuesta:_ medirlas igual que las ventas (regla 7); confirmar con el contador.
4. **RE-P4 · Formato de 9.3.** ¿Qué formato pide el contador para los registros (Excel con columnas del registro, o el de importación de su programa)? _Propuesta:_ Excel con las columnas del registro de ventas y de compras de SUNAT, hasta que pase un ejemplo.
5. **RE-P5 · Quién ve 9.2.** _Propuesta:_ `admin`, `gerente` y `contador` (permiso nuevo `impuestos.ver`).

**Revisión:** 2026-12-30 escrita para aprobar. **2026-12-30: Andrés aprueba la sección 12** (tarjeta «Ok a todo lo recomendado»): el alcance 12.1, las reglas 12.2, los casos RE-01 a RE-13 y las propuestas RE-P1 a RE-P5. RE-P2 (redondeo de la cuota), RE-P3 (tope de compras) y RE-P4 (formato) quedan como están hasta que el contador diga otra cosa.

### 12.5 Registros de ventas y de compras para el contador (9.3; agregado al programar, APROBADO por Andrés el 2026-12-30)

Un Excel por mes, desde Análisis → Impuestos del mes, con tres hojas. Usa las mismas reglas 9 y 10 que la 9.2, así las sumas cuadran con la pantalla.

- **Ventas:** un renglón por boleta, factura y nota de crédito emitida en el mes: fecha, tipo, serie, número, documento y nombre del cliente, base, IGV, ICBPER, total, estado ante SUNAT y, en una nota, el comprobante que modifica. Los que no cuentan (rechazados, de baja, por dar de baja) salen con su estado y montos en 0, para que el contador vea el correlativo completo.
- **Compras:** un renglón por factura y boleta de proveedor registrada, DUA y gasto de importación real con comprobante: fecha, tipo, serie y número, RUC y razón social, base, IGV, percepción, total, moneda y tipo de cambio.
- **Por revisar antes de declarar:** comprobantes del mes que siguen pendientes o rechazados ante SUNAT.
- **Permiso propuesto `impuestos.registros`** (admin y contador): el registro de ventas lleva DNI y nombres de clientes, así que el gerente no lo baja (Ley 29733: acceso solo a quien lo necesita).

### 12.6 Cuadro de movimientos de banco y efectivo (9.4): reglas, casos y preguntas (APROBADO por Andrés el 2026-12-30)
Desarrolla la sección 11. Migración **0065**. **Revisión manual: sí** (dinero y permisos).

**Reglas propuestas**
1. **Cuentas de dinero:** las configura el admin. Tipos: cuenta bancaria, billetera (Yape, Plin), efectivo de cada caja, bóveda de cada tienda, y «por liquidar» para tarjeta e Izipay (lo cobrado que el banco aún no abona). Cada medio de pago del ERP se asigna a una cuenta (CB-P1).
2. **Lo que el ERP ya sabe entra solo, sin copiarse:** el cuadro lee los cobros de las ventas (caja, chat y web), los reembolsos de devoluciones, los movimientos de caja (retiro a bóveda, ingreso de sencillo, pago menor) y las diferencias del arqueo. Cada uno con su número de operación y su comprobante cuando lo hay.
3. **Lo que el ERP no sabe se anota a mano:** pagos a proveedores, alquiler, comisiones del banco, depósitos de bóveda al banco, préstamos. Cada uno con fecha, cuenta, ingreso o salida, monto, número de operación, descripción y comprobante (tipo, serie y número) si lo hay.
4. **Sin comprobante se anota igual,** «por sustentar», con una nota de cómo se piensa sustentar (sección 11). Después se le puede poner el comprobante y pasa a «sustentado»: solo cambian el sustento y la nota, y queda auditado quién y cuándo.
5. **Un movimiento manual no se edita ni se borra:** se anula con motivo y se registra el correcto. El anulado se sigue viendo, tachado, y no suma.
6. **Movimiento entre cuentas propias** (retiro a bóveda, depósito al banco): salida de una y entrada en la otra, sin cambiar el total de dinero de la empresa.
7. **Saldo:** por cuenta, saldo inicial (lo anota el admin una vez, con su fecha) más ingresos menos salidas hasta el día elegido.
8. **No es dinero y no entra:** el pago con saldo de nota de crédito y el canje de puntos.
9. **Venta anulada en el mismo turno:** su cobro y su devolución no aparecen (se anulan entre sí). Una devolución posterior sí sale como salida.

**Casos propuestos**
| Caso | Entrada | Resultado esperado |
|---|---|---|
| CB-01 | Venta en TDA1 de S/ 59.90 en efectivo, boleta B001-123 | Ingreso «Caja TDA1» 59.90, comprobante B001-123, sustentado |
| CB-02 | Cobro por Yape de S/ 50.00, operación 123456 | Ingreso en la cuenta asignada a Yape 50.00, N.º 123456 |
| CB-03 | Cobro con tarjeta de S/ 100.00 | Ingreso «Tarjeta por liquidar» 100.00 |
| CB-04 | Venta web de S/ 200.00 por Izipay | Ingreso «Izipay por liquidar» 200.00 |
| CB-05 | Retiro a bóveda de S/ 500.00 | Salida «Caja TDA1» 500.00 y entrada «Bóveda TDA1» 500.00; el total no cambia |
| CB-06 | Pago menor de S/ 8.00 «taxi», sin comprobante | Salida «Caja TDA1» 8.00, por sustentar |
| CB-07 | Devolución por falla reembolsada en efectivo, S/ 150.00 | Salida «Caja TDA1» 150.00, sustentada con su nota de crédito |
| CB-08 | Faltante de arqueo de S/ 5.00 en efectivo | Salida «Caja TDA1» 5.00 «faltante de arqueo», por sustentar |
| CB-09 | Manual: alquiler S/ 2,000.00 desde el banco con factura F001-55 | Salida banco 2,000.00, sustentada |
| CB-10 | Manual: comisión del banco S/ 5.90 sin comprobante | Salida banco 5.90, por sustentar |
| CB-11 | Saldo inicial del banco 10,000.00 el 01/01; luego CB-02 (Yape al banco), CB-09 y CB-10 | Saldo del banco 8,044.10 |
| CB-12 | Depósito de bóveda al banco de S/ 1,000.00 | Salida «Bóveda TDA1» 1,000.00 y entrada banco 1,000.00 |
| CB-13 | A CB-10 se le pone después su comprobante | Pasa a sustentado; queda quién y cuándo |
| CB-14 | Se anula CB-09 por monto mal digitado y se registra 2,100.00 | El anulado se ve tachado y no suma; saldo del banco 7,944.10 |
| CB-15 | Venta pagada con saldo de nota de crédito | No aparece |
| CB-16 | Venta en efectivo anulada en el mismo turno | No aparece ni su cobro ni su devolución |
| CB-17 | Un movimiento manual de monto 0.00 o negativo | Se rechaza |

**Preguntas (CB-P1 a CB-P5, con propuesta)**
1. **CB-P1 · Cuentas.** ¿Qué cuentas bancarias tiene la empresa y adónde llegan Yape y Plin (a la cuenta del banco o a un celular)? *Propuesta:* el admin crea las cuentas y asigna cada medio; si Yape y Plin llegan al banco, se asignan a esa cuenta.
2. **CB-P2 · Efectivo.** *Propuesta:* una cuenta por caja y una bóveda por tienda, creadas solas al crear la caja o la tienda.
3. **CB-P3 · Permisos.** *Propuesta:* `dinero.ver` (admin, contador y gerente) y `dinero.registrar` (admin y contador): anotar, sustentar y anular movimientos manuales; `dinero.cuentas` (admin): cuentas y saldos iniciales.
4. **CB-P4 · Estado de cuenta.** *Propuesta:* cargarlo va en la 9.5, con el formato de tu banco (pásame un archivo de ejemplo sin datos sensibles). Hasta entonces, lo del banco se anota a mano.
5. **CB-P5 · Excel.** *Propuesta:* el cuadro baja a Excel con las columnas de la sección 11, para mandárselo al contador.

**Revisión (2026-12-30):** Andrés aprobó las reglas 1 a 9, los casos CB-01 a CB-17 y las propuestas CB-P1 a CB-P5 tal como están, junto con el permiso `impuestos.registros` de la 12.5 (tarjeta «Ok a todo lo recomendado»). Sigue sin respuesta qué cuentas bancarias hay y adónde llegan Yape y Plin: el admin las crea y asigna al configurar.

**Casos agregados al programar (APROBADOS por Andrés el 2026-12-30, tarjeta «Ok a los seis»).** El POS guarda hoy el egreso de caja con un motivo libre, sin decir si fue a bóveda, y el retiro del cierre no queda como movimiento: sin estos casos el saldo de la caja y de la bóveda no cuadra.

| Caso | Entrada | Resultado esperado |
|---|---|---|
| CB-18 | En el POS, egreso de S/ 300.00 marcado «retiro a bóveda» (casilla nueva, migración 0065) | Salida «Caja TDA1» y entrada «Bóveda TDA1» de 300.00. Un egreso sin marcar, y todos los de antes de la 0065, salen como pago menor por sustentar |
| CB-19 | Cierre con S/ 1,100.00 contados en efectivo y fondo de 100.00 | Salida «Caja TDA1» y entrada «Bóveda TDA1» de 1,000.00 |
| CB-20 | Diferencia de arqueo en Yape, Plin, tarjeta o transferencia | No entra: lo que llegó de verdad lo dice el banco y se ve en la conciliación (9.5). Solo entra la diferencia del efectivo |
| CB-21 | Sobrante de arqueo de S/ 2.00 en efectivo | Ingreso «Caja TDA1» 2.00 «sobrante de arqueo», por sustentar |
| CB-22 | Al abrir se cuentan S/ 95.00 y en el cierre anterior quedaron 100.00 | Salida «Caja TDA1» 5.00 «diferencia al abrir», por sustentar |
| CB-23 | Cobro con un medio que aún no tiene cuenta asignada | Sale en «Sin cuenta» con un aviso al admin; no se pierde |

# Módulo: comisiones de vendedoras

**Estado:** **aprobada por Andrés el 2026-12-18** (casos CM-01 a CM-26 y las recomendaciones CM-P1 a CM-P12, sección 12). Las preguntas marcadas «contador» tocan la planilla: se programan con la recomendación y se confirman con el contador (reunión L2, `roadmap-maestro.md`) antes de pagar una comisión calculada por el ERP.
**Roadmap:** `roadmap-maestro.md`, sección 6.10, entrega 10.3 (tercera de la ola 10). Migración **0056**.
**Relacionadas:** `pos.md` (la vendedora ya queda en cada venta), `pedidos-mensaje.md` (la vendedora online), `trabajador.md` (ficha, vínculo, asistencia y Análisis → Personal), `personalizacion.md` (anticipo y venta final), `analisis.md` (venta neta sin IGV), `acceso.md`.

## 1. Qué registra y qué decisión ayuda a tomar

**Registra:** el esquema de comisión vigente (porcentajes y tramos), la meta de venta de cada vendedora por mes y, al cerrar el mes, cuánto vendió cada una, cuánto le devolvieron y cuánto le corresponde de comisión. El cierre queda guardado y no se edita.

**Ayuda a decidir:**

- **Cuánto pagar de comisión**, con una regla escrita y la misma para todas, en vez de una cuenta a mano a fin de mes. El contador recibe un Excel para la planilla.
- **Qué meta poner** a cada vendedora y tienda: con la venta de meses anteriores y la venta por hora (Análisis → Personal).
- **Si el esquema funciona:** cuánto cuesta la comisión frente a la venta y si las que llegan a la meta venden más por hora.

**Y motiva:** cada vendedora ve en «Mi comisión» cuánto lleva en el mes y cuánto le falta para su meta.

## 2. Alcance

**Entra (10.3):**

- Esquema de comisión con vigencia (porcentajes por tramo de cumplimiento de la meta).
- Metas mensuales por vendedora.
- Cálculo del mes en curso (estimado) y cierre del mes (definitivo e inmutable).
- «Mi comisión», la vista de la encargada (su tienda) y la del admin, gerente y contador, con Excel para el contador.

**No entra:**

- Pagar la comisión: no sale de la caja. La paga la planilla (el contador), como remuneración.
- Comisión por equipo o por tienda repartida entre todas (CM-P2).
- Comisiones a terceros, a la web o a proveedores.
- Bonos que no dependan de la venta (puntualidad, campañas): se pueden sumar después con su aprobación.

## 3. Entregas propuestas

| Entrega   | Qué                                                                                                             | Modelo               | Migración |
| --------- | --------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| **10.3a** | Esta spec                                                                                                       | Opus                 | —         |
| **10.3b** | Reglas puras en `core/comisiones/` (base, devoluciones, tramos, cierre) con TDD sobre CM-01 a CM-26, y permisos | Opus                 | —         |
| **10.3c** | Migración **0056**: esquema, metas, cierre y sus líneas; servicios                                              | Opus                 | 0056      |
| **10.3d** | Pantallas: esquema y metas, comisión del mes y cierre, «Mi comisión», Excel; e2e                                | Sonnet (revisa Opus) | —         |

## 4. Quién gana comisión (CM-P3)

- Una persona con **ficha de trabajador** (`trabajador.md`) vinculada a su **usuario** del ERP, con vínculo `planilla` o `temporal`, y marcada como **«comisiona»** en su ficha. Así se excluye a quien vende de vez en cuando (la encargada que cubre la caja, el admin) sin cambiar su rol.
- Gana por las ventas donde figura como **vendedora** (`venta.vendedora_id`): las de la caja (canal tienda) y los pedidos por mensaje de la vendedora online (CM-P8). La venta web no tiene vendedora: no comisiona.
- Si su ficha **cesa** en el mes, gana lo vendido hasta su fecha de cese; las devoluciones posteriores de sus ventas ya no le restan (CM-P7).

## 5. Base de la comisión

- **Venta comisionable** de una vendedora en un mes = suma de la **base imponible (sin IGV)** de las **líneas de producto** de sus ventas **completadas** con fecha en ese mes (Lima).
  - Sin IGV, porque el IGV no es de la empresa.
  - Ya neta de descuentos, cupones y puntos: la base de la línea los descuenta.
  - **No entran:** líneas de servicio (envío, sublimado) ni de anticipo; ventas anuladas; la venta web.
  - **Personalización:** el adelanto no comisiona; la prenda comisiona al entregar el pedido, en la venta final, a la vendedora que figure en ella (PZ, sección 6.3).
  - **Venta bajo costo** (con aprobación del admin): su línea no comisiona (CM-P5).
  - **Liquidación** (producto «En liquidación»): comisiona al **50 %** de la tasa (CM-P4).
- **Devoluciones:** la base sin IGV de las líneas devueltas (nota de crédito o cambio) **resta** a la vendedora de la **venta original**, en el **mes de la devolución**, aunque la venta sea de un mes anterior. Si hubo cambio, la venta nueva comisiona a quien la atendió.
- **Venta neta del mes** = venta comisionable − devoluciones. Si da negativa, la comisión del mes es **cero** y la diferencia **no se arrastra** al mes siguiente (CM-P6).

## 6. Esquema y meta

- **Esquema** (lo define el admin, con fecha de vigencia desde el día 1 de un mes): una **tasa base** y hasta tres **tramos** por cumplimiento de la meta. Ejemplo recomendado (CM-P1): 1 % hasta el 99,99 % de la meta, 1,5 % desde el 100 % y 2 % desde el 120 %.
- **La tasa del tramo alcanzado se aplica a toda la venta neta del mes** (no solo al exceso): es lo más fácil de explicar a la vendedora («si llegas a la meta, todo tu mes paga 1,5 %»). El cumplimiento = venta neta ÷ meta en %, **truncado** a dos decimales (99,995 % queda en 99,99 % y no llega al 100 %).
- **Meta:** un monto en soles sin IGV por vendedora y mes. La cargan el admin (todas) o la encargada (su tienda) **hasta el último día del mes anterior**; después solo el admin, con motivo (CM-P9). Sin meta, la vendedora gana la tasa base.
- Un cambio de esquema vale desde el mes siguiente; los meses cerrados conservan el suyo.
- **Redondeo:** la comisión de cada vendedora se redondea a 2 decimales (half up) una sola vez, al final: tasa × venta neta (con liquidación al 50 % de la tasa sobre su parte).

## 7. Mes en curso, cierre y correcciones

- **Mes en curso:** el ERP muestra la comisión **estimada** (con lo vendido y devuelto hasta ahora). No es definitiva.
- **Cierre (CM-P10):** el admin cierra el mes **desde el día 1 del mes siguiente**; la recomendación es cerrarlo el día 5, junto con la asistencia. Al cerrar se guarda por vendedora: venta comisionable, liquidación, devoluciones, venta neta, meta, cumplimiento, tasa aplicada y comisión. **Un mes cerrado no se edita ni se reabre.**
- **Después del cierre:** una devolución tardía de una venta de ese mes resta en el mes en que ocurre (regla de la sección 5): no hace falta reabrir.
- **Corrección manual (CM-P11):** si se cerró con un error, el admin agrega un **ajuste** con monto y motivo al mes siguiente, a esa vendedora. Queda en la auditoría.
- El Excel del mes cerrado es lo que recibe el contador.

## 8. Lecturas

- **Mi comisión** (cada vendedora, solo la suya): venta neta del mes, meta, avance en %, tramo alcanzado, comisión estimada, cuánto falta para el siguiente tramo, y el detalle por día. Meses cerrados anteriores.
- **Comisiones del mes** (encargada: su tienda; admin, gerente y contador: todas): una fila por vendedora con las columnas del cierre; detalle por venta y por devolución; Excel.
- **En Análisis** (admin y gerente): comisión ÷ venta neta por tienda y mes, y si las que llegan a la meta venden más por hora (cruce con Análisis → Personal). Va en la 10.3d si cabe; si no, después.

## 9. Permisos (revisión manual)

| Acción                                                  | Quién                                                            |
| ------------------------------------------------------- | ---------------------------------------------------------------- |
| `comisiones.esquema` (esquema y tasas)                  | admin                                                            |
| `comisiones.metas` (metas del mes)                      | admin (todas); encargada (su tienda, hasta fin del mes anterior) |
| `comisiones.ver` (comisiones de otras, detalle y Excel) | admin, gerente y contador (todas); encargada (su tienda)         |
| `comisiones.cerrar` (cerrar el mes y ajustes)           | admin                                                            |
| Mi comisión                                             | cada usuario con ficha que comisiona, solo la suya               |

La vendedora no ve la comisión de otras (CM-P12). `operaciones`, `compras` y `ventas_online` (salvo la suya) no ven comisiones.

## 10. Decisiones para Andrés (recomendación primero)

| #                     | Pregunta                          | Recomendación                                                                                                                                                                                                              |
| --------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CM-P1**             | ¿Qué esquema y qué porcentajes?   | **Tasa base 1 % y tramos 1,5 % (desde 100 % de la meta) y 2 % (desde 120 %), sobre toda la venta neta del mes.** Los números los cambia el admin en pantalla; estos son de arranque. Si hoy pagan otra cosa, se carga esa. |
| **CM-P2**             | ¿Individual o por tienda?         | **Individual**, por la vendedora de cada venta. La de tienda (repartir entre todas) diluye el esfuerzo y no usa el dato que ya tenemos.                                                                                    |
| **CM-P3**             | ¿Quién comisiona?                 | **Planilla y temporal con la casilla «comisiona»** en su ficha. Prácticas y honorarios no. La encargada solo si se le marca la casilla.                                                                                    |
| **CM-P4**             | ¿Liquidación comisiona?           | **Sí, al 50 % de la tasa**: se quiere que la saquen, pero con margen bajo. Alternativa: igual que el resto o nada.                                                                                                         |
| **CM-P5**             | ¿Venta bajo costo comisiona?      | **No**: ya se vendió perdiendo dinero.                                                                                                                                                                                     |
| **CM-P6**             | ¿Mes negativo por devoluciones?   | **Comisión cero, sin arrastrar** la diferencia al mes siguiente. Arrastrar es más justo para la empresa, pero se le descontaría a alguien que ya no vendió eso.                                                            |
| **CM-P7**             | ¿Devolución después del cese?     | **Ya no resta.** La comisión del último mes se cierra con su planilla de liquidación.                                                                                                                                      |
| **CM-P8**             | ¿La vendedora online comisiona?   | **Sí, con el mismo esquema** sobre sus pedidos por mensaje (canal WhatsApp, Instagram o teléfono). La web no.                                                                                                              |
| **CM-P9**             | ¿Hasta cuándo se cambia una meta? | La encargada **hasta el último día del mes anterior**; después solo el admin con motivo. Así nadie baja una meta cuando ya ve que no llega.                                                                                |
| **CM-P10** (contador) | ¿Cuándo se cierra el mes?         | **Desde el día 1, recomendado el día 5** con la asistencia. El contador confirma la fecha que le sirve para la planilla.                                                                                                   |
| **CM-P11**            | ¿Cómo se corrige un mes cerrado?  | **Ajuste con motivo en el mes siguiente**, solo el admin. El mes cerrado no se reabre.                                                                                                                                     |
| **CM-P12**            | ¿Las vendedoras ven el ranking?   | **No**: cada una ve solo la suya. Un ranking público puede pelear clientas en el piso. Se puede sumar después.                                                                                                             |

## 10a. Datos (borrador de la migración 0056)

- `trabajador.comisiona` (boolean, por defecto falso).
- `comision_esquema` (vigente_desde = día 1 de un mes, tasa_base, tramos: hasta 3 pares cumplimiento % → tasa, factor_liquidacion; solo se anula uno que aún no empieza).
- `comision_meta` (trabajador, mes, monto sin IGV, motivo si la cambió el admin después del plazo; único por trabajador y mes).
- `comision_cierre` (mes, cerrado_por, cerrado_en; único por mes) y `comision_cierre_linea` (trabajador, venta comisionable, de ella liquidación, devoluciones, venta neta, meta, cumplimiento, tasa, comisión). Inmutables en la base.
- `comision_ajuste` (trabajador, mes, monto con signo, motivo, creado_por).
- Tasas en `numeric(7,4)` (porcentaje con 2 decimales); montos en `numeric(14,2)`.

## 11. Casos de prueba (los aprueba Andrés)

Con el esquema de ejemplo de CM-P1: base 1 %, 1,5 % desde 100 %, 2 % desde 120 %; liquidación al 50 % de la tasa. Montos sin IGV salvo que se diga.

### 11.1 Base

| #     | Caso                                                                    | Resultado                                                                                              |
| ----- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| CM-01 | Ana vende en diciembre una camiseta de S/ 118.00 con IGV (base 100.00)  | Venta comisionable 100.00                                                                              |
| CM-02 | Venta con descuento: S/ 118.00 menos S/ 11.80 de descuento (base 90.00) | Comisionable 90.00                                                                                     |
| CM-03 | Venta con envío S/ 11.80 (servicio) y una prenda de base 50.00          | Comisionable 50.00 (el envío no)                                                                       |
| CM-04 | Venta anulada de base 200.00                                            | No comisiona                                                                                           |
| CM-05 | Venta web de base 300.00                                                | No comisiona (sin vendedora)                                                                           |
| CM-06 | Adelanto de personalización de base 40.00                               | No comisiona; al entregar, la prenda de la venta final (base 60.00) comisiona 60.00 a quien la entregó |
| CM-07 | Línea vendida bajo costo con aprobación, base 30.00                     | No comisiona                                                                                           |
| CM-08 | Línea de liquidación de base 100.00, Ana en el tramo de 1 %             | Comisión de esa línea 0.50                                                                             |
| CM-09 | Pedido por mensaje de la vendedora online, base 250.00                  | Comisionable 250.00 para ella                                                                          |

### 11.2 Devoluciones

| #     | Caso                                                                                    | Resultado                                                 |
| ----- | --------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| CM-10 | Ana vendió en noviembre base 100.00; la clienta devuelve en diciembre                   | Diciembre de Ana: devoluciones 100.00                     |
| CM-11 | Cambio: Ana vendió base 100.00; en el cambio Bea atiende una venta nueva de base 120.00 | Ana −100.00 (devolución), Bea +120.00                     |
| CM-12 | Devolución parcial: 1 de 2 unidades de una línea de base 200.00                         | Devoluciones 100.00                                       |
| CM-13 | Ana vende 50.00 y le devuelven 300.00 en el mes                                         | Venta neta −250.00 → comisión 0.00; enero empieza en cero |
| CM-14 | Ana cesa el 15 de enero; el 20 le devuelven una venta de diciembre                      | No resta a nadie                                          |

### 11.3 Tramos y redondeo

| #     | Caso                                                                   | Resultado                                                            |
| ----- | ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| CM-15 | Meta 10 000.00; venta neta 9 999.00 (99,99 %)                          | Tasa 1 % → comisión 99.99                                            |
| CM-16 | Meta 10 000.00; venta neta 10 000.00 (100 %)                           | Tasa 1,5 % → 150.00                                                  |
| CM-17 | Meta 10 000.00; venta neta 11 999.00 (119,99 %)                        | 1,5 % → 179.99 (179.985 redondea a 179.99)                           |
| CM-18 | Meta 10 000.00; venta neta 12 000.00 (120 %)                           | 2 % → 240.00                                                         |
| CM-19 | Sin meta; venta neta 5 000.00                                          | Tasa base 1 % → 50.00                                                |
| CM-20 | Meta 10 000.00; venta neta 10 500.00 de la que 1 000.00 es liquidación | Tramo 1,5 %: 9 500 × 1,5 % + 1 000 × 0,75 % = 142.50 + 7.50 = 150.00 |
| CM-21 | Venta neta 3 333.33 con tasa 1,5 %                                     | 49.99995 → 50.00 (un solo redondeo al final)                         |

### 11.4 Metas, cierre y permisos

| #     | Caso                                                               | Resultado                                      |
| ----- | ------------------------------------------------------------------ | ---------------------------------------------- |
| CM-22 | La encargada cambia la meta de enero el 31 de diciembre            | Permitido                                      |
| CM-23 | La encargada cambia la meta de enero el 2 de enero                 | `META_FUERA_DE_PLAZO`; el admin sí, con motivo |
| CM-24 | El admin cierra diciembre el 31 de diciembre                       | `MES_EN_CURSO`: se cierra desde el 1 de enero  |
| CM-25 | Diciembre cerrado; se intenta cerrarlo otra vez o editar una línea | `MES_YA_CERRADO`; la base rechaza el cambio    |
| CM-26 | Una vendedora consulta la comisión de otra                         | `NO_AUTORIZADO`; la suya sí                    |

## 11b. Agregado al implementar la 10.3b (2026-12-18)

- Reglas en `packages/core/src/comisiones/reglas.ts`; permisos `comisiones.*` en la matriz de `acceso`.
- La tasa del tramo se aplica a la venta neta normal y, con el factor, a la de liquidación; si por devoluciones de una sola parte el resultado da negativo, la comisión es cero.
- El esquema admite hasta 3 tramos, en orden creciente de cumplimiento (mayor que 0 %), tasas de 0 % a 100 % y factor de liquidación de 0 a 1.
- Cambiar una meta ya empezada pide un motivo de al menos 3 caracteres (`MOTIVO_REQUERIDO`).
- CM-26 (ver la comisión de otra) necesita la base: se prueba en la integración de la 10.3c.

## 11c. Agregado al implementar la 10.3c, migración 0056 (2026-12-18)

- **Tablas:** `comision_esquema` y `comision_tramo`, `comision_meta`, `comision_ajuste`, `comision_cierre` y `comision_cierre_linea`; `trabajador.comisiona`. El cierre, sus líneas, los tramos y los ajustes no se editan ni se borran en la base; el esquema solo se anula (uno que aún no empieza). La API de la tienda y analytics no leen estas tablas.
- **Línea en liquidación** = línea vendida con descuento de motivo `liquidacion`: es el dato que el ERP guarda en la venta (el mismo que usa la regla de cambios de `pos.md`). La casilla «En liquidación» del producto cambia con el tiempo y no dice cómo se vendió.
- **Bajo costo** = línea con `bajo_costo_autorizado_por`.
- **Esquema:** el primero puede empezar en el mes en curso; los siguientes, desde el mes que viene. Sin esquema no hay cálculo ni cierre (`SIN_ESQUEMA`).
- **Metas:** solo para fichas que comisionan (`NO_COMISIONA`); no se cambian en un mes cerrado.
- **Ajustes:** solo en un mes abierto; suman al total del mes (comisión + ajustes = lo que va a la planilla).
- **Cierre:** guarda una línea por cada ficha que comisiona y estuvo activa en el mes (aunque no haya vendido), con el esquema del mes.

## 11d. Agregado al implementar la 10.3d, pantallas (2026-12-18)

- **Personal → Comisiones** (`comisiones.ver`): una fila por vendedora con las columnas del cierre, la meta editable (encargada: solo meses que aún no empiezan; admin: también el mes en curso, con motivo), «Agregar ajuste» y «Cerrar el mes» (admin, desde el mes siguiente) y Excel para el contador.
- **Esquema y tasas** (admin): lista de esquemas (anular solo uno que aún no empieza) y formulario con los números de arranque de CM-P1 sugeridos.
- **Casilla «Comisiona»** en la ficha (admin): solo se ofrece a planilla o temporal con usuario del ERP.
- **Mi comisión** (cada usuario con ficha que comisiona): venta neta, meta, avance, tasa alcanzada, comisión estimada y **cuánto falta para el siguiente tramo** = meta × % del tramo, redondeado hacia arriba al céntimo, menos la venta neta (con el cumplimiento truncado, un céntimo menos no llega). Se deriva de la regla aprobada de la sección 6; pruebas en `reglas.test.ts`.
- En el Excel el cumplimiento y la tasa van como texto: el formato de % de una cifra mostraría 99,99 % como 100,0 %.
- **Queda para después (10.3e, si Andrés lo pide):** el detalle por venta y por devolución, el detalle por día en «Mi comisión» y la lectura en Análisis (sección 8).

## 12. Revisión

- **2026-12-18 (Andrés, tarjeta «Ok a todo lo recomendado»):** aprobados los casos CM-01 a CM-26 y las decisiones CM-P1 a CM-P12 tal como están recomendadas (esquema de arranque 1 %, 1,5 % desde el 100 % y 2 % desde el 120 % de la meta, sobre toda la venta neta del mes). CM-P10 (fecha de cierre) se confirma con el contador antes de pagar con el cálculo del ERP.

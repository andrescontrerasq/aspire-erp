# Módulo: Análisis (reportes para decidir)

**Estado:** **aprobada por Andrés el 2026-12-11** (casos de la sección 7b y propuestas A1 a A5; borrador del 2026-11-27).
**Roadmap:** V1 (dashboard básico y reportes). **Decisión de origen:** ADR 0018. **Tablas:** `docs/modelo-datos.md`, secciones 5, 7, 8 y 9.

## 1. Objetivo
Que la familia decida con datos y no por intuición, en lo que más plata mueve en un retail deportivo: **no tener dinero dormido en inventario equivocado**, saber el **margen real** después de descuentos y **comprar la talla correcta**. Tres reportes, los que se pueden armar hoy con los datos que ya guarda el ERP (kardex, líneas de venta con su costo, categorías, marcas, tallas).

## 2. Alcance

**Entra en esta entrega**
1. **Stock parado a costo:** cuánto dinero tienen inmovilizado los SKUs que no se venden.
2. **Margen real:** margen por categoría, marca, producto y tienda, después de descuentos y devoluciones.
3. **Curva de tallas:** qué tallas se venden y qué tallas se quedan, por modelo.

**No entra**
- Rotación, estacionalidad y pronósticos: necesitan meses de historial real del piloto (Fase 3 para predicciones).
- Inicio por rol con contadores de pendientes e íconos del menú: entrega aparte, con su spec.
- Quiebres y sugerencias de compra: segunda entrega de análisis, cuando haya stock mínimo.
- Dashboards de caja y rendimiento por vendedora.
- Cualquier cosa de `analytics/` (Python) o aprendizaje automático. Las pantallas leen vía `packages/core`.

## 3. Reglas comunes
- **Una sola definición por indicador, en `packages/core`** (módulo `analisis`, funciones puras con TDD). Las pantallas, la exportación y, más adelante, `analytics/` usan esa misma definición.
- **Filtros comunes:** periodo (con comparación contra el periodo anterior de igual duración), tienda (o todas) y categoría o marca.
- **Exportación a Excel** de lo que se ve, con los mismos filtros y los mismos números.
- Dinero con `decimal.js` (ADR 0004). Los montos se muestran a 2 decimales; los cálculos usan el costo a 6.
- **Solo lectura:** ningún reporte modifica datos. Se consulta sobre el kardex y los documentos inmutables, así que una cifra de un periodo cerrado no cambia después.
- Fechas en America/Lima. Un periodo es de medianoche a medianoche en esa zona.
- Los montos de venta se miden **sin IGV** (`base_imponible`), porque el IGV no es ingreso de la empresa.

## 4. Reporte 1 — Stock parado a costo

**Pregunta que responde:** ¿cuánta plata tengo dormida y en qué?

**Definiciones**
- **Salida por venta:** un movimiento de kardex de tipo venta. Las transferencias, ajustes y mermas **no** cuentan como venta.
- **Días sin venta de un SKU en un almacén:** días desde su última salida por venta; si nunca vendió, días desde su primer ingreso.
- **Stock parado:** SKU con existencia mayor que cero, **sin venta en los últimos N días** y con el primer ingreso hace más de N días (lo recién llegado no se marca como parado). N por defecto **90**; se puede elegir 60, 90 o 120.
- **Valor inmovilizado** = `existencia × costo_promedio` del SKU en ese almacén.
- **Antigüedad:** días desde el último ingreso por compra, para distinguir lo viejo de lo parado.

**Qué muestra**
- Total inmovilizado y qué porcentaje es del valor total del inventario.
- Agrupado por categoría, marca y tienda; ordenable por valor.
- Detalle por SKU: producto, talla, color, existencia, costo promedio, valor, días sin venta, última venta y último ingreso.
- Comparación con el periodo anterior: si lo parado crece o baja.

**Casos de borde**
- Un SKU con stock en dos tiendas puede estar parado en una y vender en la otra: se evalúa por almacén y se muestra la sugerencia «hay demanda en la otra tienda» como dato, no como acción.
- Un producto nuevo (sin ingreso hace más de N días) no aparece.
- Existencia negativa no existe (el kardex la impide); si apareciera, se reporta como error de datos y no se suma.

## 5. Reporte 2 — Margen real

**Pregunta que responde:** ¿en qué gano de verdad y en qué estoy regalando margen?

**Definiciones (por línea de venta, sumadas por grupo)**
- **Venta neta** = `base_imponible` de las líneas del periodo, menos la base de lo devuelto (notas de crédito).
- **Costo** = `costo_total` de la línea (el costo promedio del momento de vender). Lo devuelto resta **al costo original de la venta**, no al promedio de hoy (regla de devoluciones).
- **Margen** = venta neta − costo. **Margen %** = margen ÷ venta neta (si la venta neta es 0, no se muestra el %).
- **Descuento otorgado** = `descuento` de la línea (guardado con IGV) ÷ 1.18, redondeado a 2 decimales, para medirlo sin IGV como la venta; y en % = `descuento` ÷ (`precio_lista` × cantidad). **Verificado el 2026-12-11:** `venta_linea` ya guarda `precio_lista`, `descuento`, su motivo, el cupón y quién autorizó; no hace falta migración.
- **Envío** (línea de servicio, sin costo): **no entra** en el margen de productos; se muestra aparte como «ingreso por envío» (propuesta A5).
- **GMROI** (segunda etapa de este reporte): margen del periodo ÷ valor promedio del inventario a costo en ese periodo. Dice cuánta ganancia produce cada sol invertido en inventario.

**Qué muestra**
- Por categoría, marca, producto y tienda: unidades, venta neta, costo, margen y margen %.
- Cuánto margen se fue en descuentos y de qué rol o persona vinieron (para encargada y gerente).
- Ventas bajo costo aprobadas por `admin`, con su motivo.
- Comparación con el periodo anterior.

**Casos de borde**
- Una devolución de un periodo anterior resta en el periodo en que se hace la nota de crédito, no en el de la venta (el reporte es por fecha del documento).
- Cambio de talla: es una devolución más una venta nueva; el margen neto sale de la suma.
- Líneas con costo 0 (inventario inicial sin costo) se marcan «costo no confiable» y no se mezclan en el margen %: se listan aparte.

## 6. Reporte 3 — Curva de tallas

**Pregunta que responde:** ¿compré las tallas que se venden?

**Definiciones (por producto, es decir por modelo)**
- **% de venta por talla** = unidades vendidas de la talla ÷ unidades vendidas del producto en el periodo.
- **% de stock por talla** = existencia de la talla ÷ existencia del producto (tienda elegida o todas).
- **Desajuste de la talla** = % de stock − % de venta. Positivo grande: sobra de esa talla. Negativo grande: falta.
- **Talla agotada con demanda:** existencia 0 y con ventas en el periodo.
- Solo se evalúan productos con **al menos 10 unidades vendidas** en el periodo; con menos, la muestra no dice nada y se muestra «pocos datos».

**Qué muestra**
- Por producto: barras lado a lado de % de venta y % de stock por talla, y las tallas con mayor desajuste.
- Resumen: cuánto dinero (a costo) está en tallas que casi no se venden (venta < 5 % del producto y stock > 15 %), y cuántas tallas con demanda están agotadas.
- Filtros por categoría, marca y tienda.

**Casos de borde**
- Ropa y calzado tienen tallas distintas; la curva se arma con las tallas que el producto realmente tiene.
- Un producto de talla única no entra al reporte.

## 7. Permisos
*Actualizado el 2026-12-11:* desde que se escribió esta spec la matriz ya tiene `reportes.margen` y `reportes.stock` (`acceso.md`); se usan esas, sin acción nueva.
- **Margen real:** `reportes.margen` → `admin`, `operaciones` y `gerente`.
- **Stock parado a costo:** `reportes.stock` + `costos.ver` → `admin`, `operaciones`, `compras` y `gerente`. Si se aprueba A3, la `encargada` (con `reportes.stock` de su tienda) ve la misma lista **sin costo ni valor**: unidades, días sin venta y la sugerencia de la otra tienda.
- **Curva de tallas:** `reportes.stock` + `reportes.ventas` → `admin`, `operaciones`, `gerente` y la `encargada` de su tienda (la curva no muestra costos salvo el resumen en soles, que solo ve quien tiene `costos.ver`).
- `vendedora`, `contador` y `ventas_online` no ven estos reportes. Cualquier cambio se pide primero y se registra con fecha.
- **Esta spec toca permisos y dinero:** va marcada para revisión manual en cada PR.

## 7b. Casos de prueba (agregados el 2026-12-11; funciones puras salvo los marcados **(integración)**)
Hoy = jueves 2026-12-10, hora de Lima. N = 90. Montos de venta sin IGV.

**Stock parado** (por SKU y almacén)
| # | Entrada | Resultado esperado |
|---|---|---|
| SP-01 | TDA1: primer ingreso 2026-08-01, última venta 2026-09-11 (hace **90** días), existencia 3, costo 33.333333 | **Parado**, 90 días sin venta, valor **100.00** (3 × 33.333333 redondeado). |
| SP-02 | Igual, última venta 2026-09-12 (hace **89** días) | No parado. |
| SP-03 | Nunca vendió, primer ingreso hace 120 días, existencia 5, costo 40.00 | Parado, **120** días sin venta (desde el primer ingreso), valor **200.00**. |
| SP-04 | Nunca vendió, primer ingreso hace 30 días | No aparece (recién llegado). |
| SP-05 | TDA1 sin venta hace 100 días; TDA2 vendió hace 10 | Parado en TDA1 con «Hay demanda en TDA2»; en TDA2 no. |
| SP-06 | Sin venta hace 100 días, con una salida por transferencia hace 5 | Parado: la transferencia no es venta. |
| SP-07 | Existencia 0 | No aparece. |
| SP-08 | Llegó a TDA2 por transferencia hace 20 días (en el central llevaba 200 sin venta) | En TDA2 no está parado (primer ingreso a ese almacén hace 20 días; propuesta A4). |
| SP-09 | Total: parado 300.00 de un inventario de 1 200.00 | **25.0 %** del inventario. |

**Margen real** (por línea; un grupo suma sus líneas sin volver a redondear)
| # | Entrada | Resultado esperado |
|---|---|---|
| MR-01 | 2 camisetas a 59.90 sin descuento: base 101.53; costo 25.000000 c/u | Venta neta **101.53**, costo **50.00**, margen **51.53**, margen **50.8 %**. |
| MR-02 | Las mismas con descuento de 11.90 (total 107.90, base 91.44) | Venta neta 91.44, margen **41.44** (45.3 %); descuento otorgado **10.08** sin IGV (11.90 ÷ 1.18), **9.9 %** del precio de lista. |
| MR-03 | En enero se devuelve 1 de las 2 de MR-02 (nota de base 45.72) | Enero: venta neta **−45.72**, costo **−25.00** (costo original de la venta), margen **−20.72**. Diciembre no cambia. |
| MR-04 | Línea con costo 0 (inventario inicial sin costo) | Fuera del margen %; listada aparte como «costo no confiable» con su venta. |
| MR-05 | Grupo con venta neta 0.00 (venta y devolución en el mismo periodo) | Margen en soles; **sin** %. |
| MR-06 | Venta anulada (comunicación de baja) | No cuenta. |
| MR-07 | Pedido por chat con envío de 15.00 (base 12.71) | El envío no entra en el margen; «ingreso por envío» **12.71**. |
| MR-08 | Cambio de talla: nota de 50.76 y venta nueva de 50.76 el mismo día, mismo costo | Margen neto del cambio **0.00**. |
| MR-09 | Venta bajo costo aprobada por `admin` | Margen negativo y aparece en «Ventas bajo costo» con quién aprobó y el motivo. |

**Curva de tallas** (unidades vendidas netas de devoluciones del periodo)
| # | Entrada | Resultado esperado |
|---|---|---|
| CT-01 | Producto con 9 unidades vendidas | «Pocos datos», sin curva. |
| CT-02 | Tallas S, M, L: ventas 2, 5, 3; stock 6, 2, 2 | Venta 20 / 50 / 30 %; stock 60 / 20 / 20 %; desajuste **+40 / −30 / −10**. |
| CT-03 | L con stock 0 y 3 vendidas | «Talla agotada con demanda». |
| CT-04 | Las 12 vendidas en M | M 100 % de venta; las demás 0 %. |
| CT-05 | Producto de talla única | No entra. |
| CT-06 | XL: 0 % de venta y 20 % del stock (4 unidades a costo 30.00) | Suma **120.00** al dinero en «tallas que casi no se venden» (venta < 5 % y stock > 15 %). |
| CT-07 | **(integración)** con el seed de historial | Cada reporte da el mismo total en pantalla y en Excel. |

## 8. Entregas (cada una con su rama y PR)
1. **Spec** (este documento), aprobada.
2. **Reglas puras en `core/analisis`, con TDD:** stock parado, margen real, curva de tallas. Primero las pruebas, aprobadas antes del código (ver `.claude/rules/pruebas.md`).
3. **Consultas y servicio** (lectura sobre kardex y ventas), con pruebas de integración. Si falta el precio de lista en `venta_linea`, aquí va la migración.
4. **Pantallas** bajo «Análisis»: una por reporte, con filtros y exportación a Excel.

**Pruebas que siempre se cubren (de esta spec)**
- Stock parado: justo N días y N+1; SKU recién ingresado; vendió en una tienda y no en la otra; transferencia que no cuenta como venta.
- Margen: línea con descuento exacto y un céntimo por encima; devolución parcial y total; cambio de talla; costo 0; redondeo (la suma de las líneas coincide con el total del grupo).
- Curva: producto con menos de 10 unidades; talla agotada con demanda; todas las ventas en una sola talla.

**Agregado al implementar las entregas 3 y 4 (2026-12-11):**
- Pantallas en «Análisis»: Margen real (`/analisis/margen`), Stock parado (`/analisis/stock-parado`) y Curva de tallas (`/analisis/curva-tallas`), con filtros en la URL y «Descargar Excel» con los mismos filtros. El Excel se arma con el mismo resultado que la pantalla (`excel-reportes.ts`; CT-07 lo prueba).
- Periodos por defecto: margen, del 1 del mes a hoy; curva, los últimos 90 días. El margen se compara con el periodo anterior de igual duración.
- Stock parado se mide **hoy** sobre los almacenes de tienda y el central (no el de tránsito). **Queda pendiente** la comparación de lo parado con el periodo anterior (pide reconstruir el kardex a otra fecha) y GMROI (segunda etapa).
- «Descuentos por persona» agrupa por quien vendió. Las ventas bajo costo muestran quién aprobó y el motivo del descuento de la línea.
- La curva suma colores y almacenes por talla; el costo de la talla es valor ÷ existencia (6 decimales).

## 9. Preguntas para Andrés (se responden en «Revisión»; propuestas del 2026-12-11)
1. **A1. Plazo de «parado» (N).** **Propuesta:** 90 días por defecto, con 60 y 120 para elegir en el filtro (SP-01, SP-02: con 90 días justos ya es parado).
2. **A2. ¿Una venta de remate cuenta como venta?** **Propuesta: sí**, cualquier salida por venta reinicia el contador, aunque luego se devuelva: el reporte pregunta si se mueve, no a qué precio (eso lo dice el margen).
3. **A3. ¿La encargada ve el stock parado de su tienda?** **Propuesta: sí, sin costos** (unidades, días y la sugerencia de la otra tienda): es quien puede exhibirlo mejor o pedir la transferencia.
4. **A4. Transferencia a otra tienda.** **Propuesta:** el «primer ingreso» es por almacén, así que mover un SKU parado a la otra tienda le da otros N días ahí (SP-08). Es una decisión deliberada de darle otra oportunidad.
5. **A5. Envío en el margen.** **Propuesta:** fuera del margen de productos, como «ingreso por envío» aparte (MR-07).
6. **Prioridad:** stock parado, margen real y curva de tallas, en ese orden.
7. **Precio de lista en la venta:** resuelto, ya se guarda (sección 5). GMROI queda para una segunda etapa.

## 10. Revisión
- 2026-12-11: casos de prueba (sección 7b), permisos con `reportes.margen` y `reportes.stock`, y propuestas A1 a A5 para la entrega 3.3. 
- 2026-12-11: **Andrés aprueba** los casos de la sección 7b y las propuestas A1 a A5 (orden: stock parado, margen real, curva de tallas). A3 abre a la `encargada` el stock parado de su tienda sin costos.

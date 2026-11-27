# Módulo: Análisis (reportes para decidir)

**Estado:** borrador, pendiente de aprobación de Andrés (2026-11-27).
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
- **Descuento otorgado** = (precio de lista × cantidad) − base de la línea, en soles y en % del precio de lista. *Por verificar al implementar:* que `venta_linea` guarde el precio de lista o que se pueda reconstruir de `precio`/`lista_precio` a la fecha de la venta. Si no, se agrega esa columna con una migración nueva (no se edita una aplicada).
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
- Reusa las acciones que existen: **margen y costos** con `costos.ver` + `reportes.ventas`; **stock parado** con `stock.ver` + `costos.ver`; **curva de tallas** con `stock.ver` + `reportes.ventas`. Hoy los tiene `admin` y `gerente`; el `contador` ve costos y ventas pero **no stock**, así que no ve la curva ni el detalle por SKU del stock parado (solo el total valorizado, como en Valorización).
- `vendedora` y `encargada` no ven costos ni margen. Ninguna acción nueva por ahora: si se pide algo distinto (por ejemplo que la encargada vea su tienda sin costos), se pide primero y se registra con fecha.
- **Esta spec toca permisos y dinero:** va marcada para revisión manual en cada PR.

## 8. Entregas (cada una con su rama y PR)
1. **Spec** (este documento), aprobada.
2. **Reglas puras en `core/analisis`, con TDD:** stock parado, margen real, curva de tallas. Primero las pruebas, aprobadas antes del código (ver `.claude/rules/pruebas.md`).
3. **Consultas y servicio** (lectura sobre kardex y ventas), con pruebas de integración. Si falta el precio de lista en `venta_linea`, aquí va la migración.
4. **Pantallas** bajo «Análisis»: una por reporte, con filtros y exportación a Excel.

**Pruebas que siempre se cubren (de esta spec)**
- Stock parado: justo N días y N+1; SKU recién ingresado; vendió en una tienda y no en la otra; transferencia que no cuenta como venta.
- Margen: línea con descuento exacto y un céntimo por encima; devolución parcial y total; cambio de talla; costo 0; redondeo (la suma de las líneas coincide con el total del grupo).
- Curva: producto con menos de 10 unidades; talla agotada con demanda; todas las ventas en una sola talla.

## 9. Preguntas para Andrés (se responden en «Revisión»)
1. **Plazo de «parado» (N):** ¿90 días es razonable para ropa y calzado deportivo, o más corto en temporada?
2. **Qué cuenta como venta** para el stock parado: ¿una venta con precio de remate cuenta igual?
3. **Quién debe ver qué:** ¿la encargada debe ver el stock parado de su tienda (sin costos)?
4. **Prioridad:** ¿cuál de los tres reportes se construye primero? Sugerencia: stock parado, margen real y curva de tallas, en ese orden.
5. **Precio de lista en la venta:** confirmar si hoy `venta_linea` lo guarda (lo verifico al empezar la entrega 3).

## 10. Revisión
*(Se completa con fecha cuando Andrés responda las preguntas de la sección 9.)*

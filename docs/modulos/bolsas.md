# Módulo: bolsas en la caja (ICBPER)

**Estado:** BORRADOR, 2026-12-26. Espera la aprobación de Andrés (casos BO-01 a BO-12 y preguntas BO-P1 a BO-P4). No se programa nada antes.
**Origen:** `facturacion.md` §11, pregunta 10. Andrés decidió el 2026-12-26 que las tiendas entregan **bolsas de plástico y de papel**.
**Relacionadas:** `pos.md`, `facturacion.md`, `puntos.md`, `comisiones.md`, `inventario.md`.

## 1. Objetivo
- **Registra:** cada bolsa plástica entregada, su precio, su impuesto y su stock.
- **Ayuda a decidir:** cuánto cuestan las bolsas y si conviene quedarse solo con papel.

## 2. Qué dice la norma
[Ley 30884](https://leyes.congreso.gob.pe/Documentos/2016_2021/ADLP/Texto_Consolidado/30884-TXM.pdf), arts. 2 y 12:

- El impuesto es de **S/ 0.50 por bolsa plástica**, aunque la bolsa se regale.
- Lo paga el cliente; la tienda lo cobra y lo declara cada mes.
- No forma parte de la base del IGV.
- El comprobante muestra la cantidad de bolsas y el total del impuesto.
- Además, la bolsa se cobra como mínimo a precio de mercado, y se le informa al cliente.

La bolsa de papel no es de plástico: no paga este impuesto.

## 3. Reglas propuestas
1. La bolsa plástica es un **producto del catálogo** marcado «paga ICBPER». Tiene precio, costo y stock por kardex, como cualquier otro.
2. En la caja hay un botón **«+ Bolsa plástica»**. La vendedora pregunta antes; nunca se agrega sola.
3. Cada bolsa suma su precio (con IGV) **más S/ 0.50**. El impuesto va aparte del IGV en la línea, la venta y el comprobante: `total = base + IGV + ICBPER`.
4. La tarifa se guarda con su fecha de vigencia. La venta copia la que rige ese día.
5. La línea de bolsa **no admite descuentos, cupones ni canje de puntos**, y no da puntos ni comisión.
6. El ICBPER sí cuenta para el total a cobrar y para el límite de S/ 700.00 que obliga a identificar al cliente.
7. La bolsa **no se devuelve**. Si el cliente devuelve todo lo demás, la nota de crédito es por ítem (`07`). Una venta **anulada** sí revierte el impuesto y devuelve la bolsa al stock.
8. La **bolsa de papel** se entrega sin cobrar y no aparece en el comprobante (BO-P2).
9. Los pedidos por chat y web se empacan **sin bolsa plástica** (BO-P3).
10. El ingreso por ICBPER no es venta: no entra en la venta neta ni en el margen.

## 4. Casos de prueba (se aprueban con la spec)
Bolsa plástica a S/ 0.20 con IGV (BO-P1). Tarifa S/ 0.50.

| Caso | Entrada | Resultado |
|---|---|---|
| BO-01 | Polo S/ 59.90 y 1 bolsa | Bolsa: base 0.17, IGV 0.03, ICBPER 0.50. Venta: base 50.93, IGV 9.17, ICBPER 0.50, total **S/ 60.60** |
| BO-02 | 3 bolsas en una venta | Línea: base 0.51, IGV 0.09, ICBPER 1.50, total S/ 2.10 |
| BO-03 | Polo S/ 59.90 sin bolsa, o con bolsa de papel | Total S/ 59.90; el comprobante no muestra ICBPER |
| BO-04 | Descuento de 10 % a la venta de un polo de S/ 100.00 con 1 bolsa | Polo S/ 90.00; la bolsa sigue en S/ 0.70; total S/ 90.70 |
| BO-05 | Cupón o canje de puntos sobre una venta con bolsa | El descuento se reparte solo entre los demás productos |
| BO-06 | Cliente con puntos compra un polo de S/ 59.90 y 1 bolsa | Gana 59 puntos, no 60 |
| BO-07 | Producto S/ 699.29 más 1 bolsa; y S/ 699.30 más 1 bolsa | Total 699.99: no pide documento. Total 700.00: lo pide |
| BO-08 | Devuelve el polo de BO-01 | Nota de crédito `07` por S/ 59.90; la bolsa y su impuesto no se devuelven |
| BO-09 | Se anula la venta de BO-01 | Se revierte todo, también S/ 0.50 de ICBPER; la bolsa vuelve al stock |
| BO-10 | Se intenta devolver la línea de bolsa | Se rechaza |
| BO-11 | Un mes con 120 bolsas vendidas y 2 en ventas anuladas | Reporte: 118 bolsas, ICBPER **S/ 59.00** |
| BO-12 | Documento de BO-01 hacia Nubefact | `impuesto_bolsas` 0.50 en la línea y `total_impuestos_bolsas` 0.50; el IGV sigue en 9.17 |

## 5. Preguntas para Andrés
- **BO-P1. ¿A cuánto se cobra la bolsa plástica, sin contar el impuesto?** Ejemplo: a S/ 0.20, el cliente paga S/ 0.70. *Propuesta:* S/ 0.20, si cubre lo que te cuesta.
- **BO-P2. ¿La bolsa de papel se regala?** *Propuesta:* sí, sin línea en el comprobante. Su compra se registra como gasto de empaque.
- **BO-P3. ¿Los pedidos por chat y web salen sin bolsa plástica?** *Propuesta:* sí, en caja o papel. Así el cambio queda solo en la caja.
- **BO-P4. ¿Cuándo se programa?** *Propuesta:* antes del primer comprobante real si van a entregar plástico desde el primer día. Si abren solo con papel, puede esperar.

## 6. Entregas (después de aprobar)
| Entrega | Qué | Quién |
|---|---|---|
| B1 | Reglas puras en `core` con TDD (BO-01 a BO-11) | Opus |
| B2 | Migración (columna de ICBPER en venta, línea y comprobante; marca en el producto; tarifa), servicios y documento de Nubefact (BO-12) | Opus |
| B3 | Botón en la caja, ticket y reporte mensual para el formulario 1670 | Sonnet, revisa Opus |

La migración toma el siguiente número libre al empezar; hoy la 0060 está reservada para contabilidad y habría que correrla. No está en el roadmap maestro: se agrega si se aprueba.

**Revisión manual:** sí, toca dinero, stock y comprobantes.

**Por probar en la demo de Nubefact:** si `total` de la línea incluye el ICBPER. Su manual no lo dice.

## 7. Revisión
- **2026-12-26, Andrés:** «plástico y papel». Lo demás está sin aprobar.

# Módulo: bolsas en la caja (ICBPER)

**Estado:** aprobada por Andrés el 2026-12-28 (casos BO-01 a BO-12 y propuestas BO-P1 a BO-P4). **Construida:** B1 (reglas puras), B2 (migración 0061, servicios y Nubefact) y B3 (pantallas y reporte). Probada en la demo de Nubefact el 2026-12-28 (sección 6).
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

## 3. Reglas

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

## 4. Casos de prueba (aprobados el 2026-12-28)

Bolsa plástica a S/ 0.20 con IGV (BO-P1). Tarifa S/ 0.50.

| Caso  | Entrada                                                          | Resultado                                                                                             |
| ----- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| BO-01 | Polo S/ 59.90 y 1 bolsa                                          | Bolsa: base 0.17, IGV 0.03, ICBPER 0.50. Venta: base 50.93, IGV 9.17, ICBPER 0.50, total **S/ 60.60** |
| BO-02 | 3 bolsas en una venta                                            | Línea: base 0.51, IGV 0.09, ICBPER 1.50, total S/ 2.10                                                |
| BO-03 | Polo S/ 59.90 sin bolsa, o con bolsa de papel                    | Total S/ 59.90; el comprobante no muestra ICBPER                                                      |
| BO-04 | Descuento de 10 % a la venta de un polo de S/ 100.00 con 1 bolsa | Polo S/ 90.00; la bolsa sigue en S/ 0.70; total S/ 90.70                                              |
| BO-05 | Cupón o canje de puntos sobre una venta con bolsa                | El descuento se reparte solo entre los demás productos                                                |
| BO-06 | Cliente con puntos compra un polo de S/ 59.90 y 1 bolsa          | Gana 59 puntos, no 60                                                                                 |
| BO-07 | Producto S/ 699.29 más 1 bolsa; y S/ 699.30 más 1 bolsa          | Total 699.99: no pide documento. Total 700.00: lo pide                                                |
| BO-08 | Devuelve el polo de BO-01                                        | Nota de crédito `07` por S/ 59.90; la bolsa y su impuesto no se devuelven                             |
| BO-09 | Se anula la venta de BO-01                                       | Se revierte todo, también S/ 0.50 de ICBPER; la bolsa vuelve al stock                                 |
| BO-10 | Se intenta devolver la línea de bolsa                            | Se rechaza                                                                                            |
| BO-11 | Un mes con 120 bolsas vendidas y 2 en ventas anuladas            | Reporte: 118 bolsas, ICBPER **S/ 59.00**                                                              |
| BO-12 | Documento de BO-01 hacia Nubefact                                | `impuesto_bolsas` 0.50 en la línea y `total_impuestos_bolsas` 0.50; el IGV sigue en 9.17              |

## 5. Decisiones (Andrés aprobó las cuatro propuestas el 2026-12-28)

- **BO-P1. ¿A cuánto se cobra la bolsa plástica, sin contar el impuesto?** Ejemplo: a S/ 0.20, el cliente paga S/ 0.70. _Propuesta:_ S/ 0.20, si cubre lo que te cuesta.
- **BO-P2. ¿La bolsa de papel se regala?** _Propuesta:_ sí, sin línea en el comprobante. Su compra se registra como gasto de empaque.
- **BO-P3. ¿Los pedidos por chat y web salen sin bolsa plástica?** _Propuesta:_ sí, en caja o papel. Así el cambio queda solo en la caja.
- **BO-P4. ¿Cuándo se programa?** _Propuesta:_ antes del primer comprobante real si van a entregar plástico desde el primer día. Si abren solo con papel, puede esperar.

## 6. Entregas

| Entrega | Qué                                                                                                                                               | Quién               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| B1      | Reglas puras en `core` con TDD (BO-01 a BO-11)                                                                                                    | Opus                |
| B2      | Migración (columna de ICBPER en venta, línea y comprobante; marca en el producto; tarifa), servicios y documento de Nubefact (BO-12)              | Opus                |
| B3      | Casilla «paga ICBPER» en el producto, botón en la caja, ticket y detalle del comprobante con el ICBPER, y reporte mensual para el formulario 1670 | Sonnet, revisa Opus |

La migración de la B2 es la **0061** (la 0060 la usó el recojo en tienda); contabilidad pasa a la 0062. Está en `roadmap-maestro.md` §4 y §6.12.

**Revisión manual:** sí, toca dinero, stock y comprobantes.

**Probado en la demo de Nubefact (2026-12-28):** el `total` de la línea lleva el ICBPER (S/ 0.70), como ya lo manda `armarItem`; no hubo que cambiar código. Tres facturas de prueba, aceptadas con código `0` por el SUNAT de pruebas:

| Factura | Bolsas | `total` de la línea               | Resultado                                                                                 |
| ------- | ------ | --------------------------------- | ----------------------------------------------------------------------------------------- |
| F001-6  | 1      | S/ 0.70 (con ICBPER, como el ERP) | Aceptada; en el PDF los importes suman S/ 60.60                                           |
| F001-7  | 1      | S/ 0.20 (sin ICBPER)              | Aceptada con el mismo XML; en el PDF los importes suman S/ 60.10 y el total dice S/ 60.60 |
| F001-8  | 3      | S/ 2.10 (con ICBPER)              | Aceptada; ICBPER S/ 1.50 (3 × S/ 0.50) y total S/ 62.00                                   |

Ese campo no llega a SUNAT: el XML declara la base (S/ 0.17), el IGV (S/ 0.03) y el ICBPER (S/ 0.50, tributo 7152) por separado, y solo cambia el «Importe» del PDF. Falta ver una **boleta** con bolsa aceptada: depende del resumen diario, como las demás boletas (`facturacion.md` §12).

### Agregado al implementar la B3 (2026-12-28, sin migración ni permisos nuevos)

- **Producto:** la ficha tiene la tarjeta «Bolsa plástica» para marcar o quitar «paga ICBPER» (`catalogo.gestionar`). No está en el alta ni en el Excel: son pocos productos.
- **Caja:** «+ Bolsa plástica», bajo el lector, dice el precio y el impuesto. Con una sola bolsa la agrega; con varios tamaños, muestra la lista. Sin bolsas marcadas, el botón no sale. La línea muestra «+ ICBPER» y no admite descuento, tampoco con F3.
- **Ticket:** cada línea de bolsa dice «Incluye ICBPER», y los totales, «ICBPER (n bolsas)». El detalle del comprobante también lo muestra.
- **Reporte:** Análisis → «Bolsas (ICBPER)», con Excel. Abre en el mes pasado, el que toca declarar. Lo ve quien tiene `reportes.ventas` (la encargada, solo su tienda); el costo y el margen, quien tiene `costos.ver`. El mes es el de la venta, en hora de Lima.
- **Para usarlo:** crear la bolsa como producto nuevo a S/ 0.20, marcarla y cargarle stock.

### Agregado al implementar la B2 (2026-12-28, migración 0061)

- **Tablas:** `impuesto_bolsas` en `venta`, `venta_linea`, `comprobante` y `comprobante_linea` (S/ 0.00 en lo ya emitido), con `total = base + IGV + ICBPER` en la base. `producto.paga_icbper`. `icbper_tarifa` con S/ 0.50 desde el 2023-01-01: la aplicación solo la lee; una tarifa nueva entra con otra migración.
- **La marca** (`marcarPagaIcbper`, permiso `catalogo.gestionar`, con auditoría) exige un producto gravado, por unidad, sin serie y no publicado en la web. La base también lo exige.
- **Descuento sobre el total:** lo que se escribe sigue siendo lo que paga el cliente (`pos.md` §5), con la bolsa. Un polo de S/ 100.00 y 1 bolsa con total S/ 90.70 deja el polo en S/ 90.00 (BO-04).
- **Bajo costo:** si la bolsa cuesta más que su precio sin IGV (S/ 0.17), la venta pide la aprobación del admin, como cualquier producto. Con S/ 0.20 de precio, la bolsa debe costar S/ 0.169 o menos.
- **Chat, web y personalización** rechazan la bolsa con `BOLSA_SOLO_EN_CAJA`.
- **Devolución:** la bolsa no se ofrece en la pantalla y, si se pide, se rechaza (`BOLSA_SIN_DEVOLUCION`). Se reconoce por el impuesto que guardó la venta, no por la marca de hoy.
- **Regla 10:** Inicio, los reportes de Análisis y la ficha comercial restan el ICBPER del total. La caja y el arqueo lo mantienen, porque el dinero sí entra.
- **Límite conocido:** si se marca como bolsa un producto que ya está en un pedido por chat sin pagar, ese pedido se cobra sin ICBPER. Conviene crear la bolsa como producto nuevo.

## 7. Revisión

- **2026-12-26, Andrés:** «plástico y papel». Lo demás quedó por aprobar.
- **2026-12-28, Andrés:** aprueba los casos BO-01 a BO-12 y las propuestas BO-P1 a BO-P4 (S/ 0.20 más el impuesto, papel regalado y fuera del comprobante, chat y web sin bolsa plástica, y programarlo antes del primer comprobante real).
- **2026-12-28, B1:** el producto de S/ 699.29 de BO-07 no puede darse en la caja, porque sus precios son múltiplos de S/ 0.10 (`pos.md` §5). El caso se prueba sobre el total del comprobante, que es lo que decide si se pide documento.

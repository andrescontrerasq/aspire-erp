# 0006. Código de barras interno EAN-13 con prefijo 29

**Estado:** Aceptada (2026-11-12) · **Módulo:** catálogo

## Contexto

Muchos productos traen EAN de fábrica; el resto necesita un código propio que lean los mismos lectores e imprima la etiquetadora (Xprinter XP-TT426B).

## Decisión

- El ERP genera **EAN-13 de circulación restringida**: `29` + correlativo de 10 dígitos + dígito de control (el primero es `2900000000018`).
- El correlativo sale de la secuencia `erp.codigo_interno_seq` (nunca se repite, aunque se quite un código).
- GS1 reserva los prefijos 20–29 para uso interno; se eligió **29** porque las balanzas suelen usar 20–28 para productos por peso.
- La base exige que los códigos `interno` empiecen con `29` y tengan 13 dígitos; `core` impide cargar a mano un código `29…` (solo los genera el ERP).
- Los EAN de fábrica se validan con su dígito de control. Cada código es único en toda la empresa.

## Alternativas descartadas

- **Code128 con el código del SKU:** algunos lectores y POS esperan EAN; además el código del SKU es largo para la etiqueta.
- **Códigos GS1 Perú (prefijo 775) desde ya:** requieren membresía y solo hacen falta si se vende marca propia a terceros.

## Consecuencias

- Si en el futuro venden marca propia a otras tiendas o marketplaces, necesitarán códigos GS1 oficiales; se cargan como un código más del SKU.

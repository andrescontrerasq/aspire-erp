# Módulo: catálogo (productos, SKUs, códigos de barras y precios)

**Estado:** aprobado por Andrés el 2026-11-12.
**Roadmap:** V1, paso 4. **Tablas:** `docs/modelo-datos.md`, sección 5.

## 1. Objetivo
Tener el catálogo bien cargado desde el día 1: cada artículo que se vende es un **SKU** (modelo + talla + color), con su código de barras para escanear en caja y su precio con IGV, escalas por volumen y listas especiales para clubes, colegios y ligas. De aquí sale todo lo demás: stock, compras, ventas y reportes por talla y color.

## 2. Alcance

**Entra en V1**
- Categorías (dos niveles: Fútbol → Pelotas), marcas, tallas y colores.
- Productos (el modelo) y sus SKUs, creados de una vez eligiendo tallas × colores.
- Códigos de barras: EAN de fábrica y código interno generado por el ERP.
- Lista base de precios, listas por cliente y escalas por volumen, con historial (los precios nunca se editan).
- La función de `core` que elige el precio de una línea de venta.
- Búsqueda por nombre, código o código de barras (la usará el POS).
- Carga masiva desde Excel (sección 7) e impresión de etiquetas (sección 8).
- Aritmética decimal para dinero (sección 10).

**No entra**
- Fotos y catálogo web (Fase 2). Cambio del 2026-11-28: la **foto principal por producto y color** y la casilla «Publicar en la web» entran con la tienda virtual (`tienda.md`, secciones 4.1 y 4.7; punto 15 de la revisión).
- Número de serie y garantía (Fase 2; el campo `controla_serie` existe y queda en `false`).
- Costos: los da inventario y compras (pasos 5 y 6). Aquí no se ve ni se edita costo.
- Topes de descuento por rol: van con el POS (paso 7).
- Promociones, combos y precios distintos por tienda (decidido: mismo precio en todas).

## 3. Estructura

### Categorías y marcas
- Árbol de dos niveles: categoría y subcategoría. Un producto va en una subcategoría (o en una categoría sin hijas).
- Marca opcional (hay productos sin marca).
- Se desactivan, no se borran. Una categoría con productos activos no se desactiva.

### Tallas y colores
- **Tallas por grupo**, con orden propio para que se listen bien. Referencia: la forma de tallar de las marcas deportivas en retail.

  | Grupo | Valores iniciales (seed) |
  | --- | --- |
  | Ropa | XS, S, M, L, XL, XXL, 3XL |
  | Ropa niño | 4, 6, 8, 10, 12, 14, 16 |
  | Accesorios (rodilleras, tobilleras, taloneras) | S, M, L, XL |
  | Calzado | 34 a 45, con medias tallas (34, 34.5, 35…) |
  | Pelota | 3, 4, 5 |
  | Guante de box | 8 oz, 10 oz, 12 oz, 14 oz, 16 oz |
  | Única | Única |

- **Colores**: nombre, abreviatura de 3 letras para el código del SKU (`AZU`, `NEG`) y color en pantalla opcional.
- El admin y operaciones pueden agregar tallas y colores.

### Producto (el modelo)
- `codigo` interno corto (`CAM014`), nombre, descripción, subcategoría, marca, grupo de tallas.
- Unidad SUNAT (`NIU` = unidad) y afectación del IGV (`10` = gravado). Por defecto: unidad y gravado.
- Se desactiva, no se borra. Desactivar un producto desactiva sus SKUs.
- **Deportes** (uno o varios) y **público** (`hombre | mujer | nino | nina | unisex`, por defecto `unisex`) — cambio 2026-11-29. Los deportes salen de una lista que mantiene `admin`, como las marcas (nombre, orden, activo; se desactivan, no se borran). Son un **atributo del producto y no una categoría**: un deporte cruza categorías y la categoría es un árbol con un solo padre. Detalle y motivo en `tienda.md`, sección 4.1b.
- `publicado_desde`: la fija el ERP la primera vez que se marca «Publicar en la web»; no se edita.
- **«Oferta»** es un precio rebajado de lista: el ERP calcula `precio_anterior` del historial (sección 4); nunca se escribe a mano.

### SKU (lo que se vende y se cuenta)
- Al crear o editar un producto se marcan las tallas (de su grupo) y los colores: el ERP crea un SKU por combinación. Se pueden agregar combinaciones después; las que ya no se venden se desactivan.
- **Código de SKU automático:** `<código del producto>-<talla>-<color>`, por ejemplo `CAM014-M-AZU`. Sin talla o sin color se omite esa parte. No cambia después de crearse.
- La base de datos impide dos SKUs con el mismo producto, talla y color.
- El stock, el precio y los códigos de barras son por SKU.

### Códigos de barras
- Un SKU puede tener varios. Cada código es **único en toda la empresa**.
- **EAN-13 de fábrica:** se escanea o se escribe; el ERP verifica el dígito de control.
- **Código interno:** para lo que no trae EAN. El ERP lo genera como **EAN-13 de circulación restringida**, la práctica estándar del retail:
  - Formato: `29` + correlativo de 10 dígitos + dígito de control (por ejemplo `2900000000018`).
  - Por qué EAN-13: lo leen los mismos lectores y lo imprime cualquier etiquetadora, igual que un código de fábrica.
  - Por qué empieza con `2`: GS1 reserva los prefijos 20 a 29 para uso dentro de la propia empresa; nunca chocan con un código de fábrica.
  - Por qué `29`: los prefijos 20 a 28 suelen usarlos las balanzas para productos por peso. Con `29` no hay choque si algún día se agrega una.
  - Límite: sirve solo dentro de Aspire. Si en el futuro venden productos de marca propia a otras tiendas o marketplaces, necesitarán códigos oficiales de GS1 Perú (prefijo 775), que se obtienen con una membresía. Se cargan como un código más del SKU.
- Uno es el principal (el que sale en la etiqueta).

## 4. Precios

### Listas
- **Lista base**: una sola, la de tienda. Todos los SKUs que se venden tienen precio en ella.
- **Listas por cliente**: "Club Los Halcones", "Colegio San José". Un cliente tiene como mucho una lista. Una lista puede tener precio solo para algunos SKUs.

### Precio y escalas
- El precio **incluye IGV** (como se muestra en tienda) y se guarda con 2 decimales.
- Las escalas son precios con distinta **cantidad mínima**: 1 → S/ 59.90, 6 → S/ 52.00, 12 → S/ 47.00.
- La escala cuenta **unidades del mismo SKU en la misma venta** (misma talla y color), como se decidió.
- Reglas al guardar:
  - Toda lista base con precio para un SKU tiene la escala de cantidad 1.
  - Una escala mayor nunca tiene un precio más alto que una menor.
  - El precio es mayor que cero.
  - El precio es **múltiplo de S/ 0.10** (S/ 59.90 sí; S/ 59.95 no), en todas las listas y escalas, también en la carga por Excel (punto 13 de la revisión).

### Historial
- Un precio **nunca se edita**. Cambiarlo cierra el vigente (`vigente_hasta = ahora`) y crea uno nuevo desde ahora. Así se sabe qué precio tenía cada SKU en cualquier fecha.
- Cada cambio queda en la auditoría: quién, cuándo, antes y después.
- Cambio masivo: subir o bajar un porcentaje a una categoría o marca, con vista previa antes de confirmar y redondeo a `.90` opcional. Sin esa opción, el resultado se redondea hacia arriba a S/ 0.10.

### Cómo se elige el precio de una línea (función pura de `core`, con TDD)
Entrada: SKU, cantidad de la línea, lista del cliente (si tiene) y fecha.
1. Se toman los precios vigentes en esa fecha.
2. En cada lista se elige la escala con la mayor cantidad mínima que no supere la cantidad.
3. Si el cliente tiene lista y esa lista da un precio para el SKU y la cantidad, se cobra **el menor** entre ese y el de la lista base (con su escala). Así, tener precio especial nunca le sale más caro al cliente que a uno común que compra lo mismo. Si su lista no tiene precio para ese SKU, se usa la base.
4. Si no hay precio en la lista base, el SKU no se puede vender y el POS lo avisa.

Devuelve el precio unitario con IGV, de dónde salió (`base`, `escala` o `lista_cliente`) y el precio de lista base de cantidad 1, para guardar en la línea de venta.

Ejemplo: camiseta a S/ 59.90; desde 12 unidades, S/ 47 para todos. El Club Los Halcones tiene S/ 50. Si el club lleva 3 → S/ 50 (su lista). Si lleva 12 → S/ 47 (la escala general es menor).

## 5. Permisos (matriz aprobada en `acceso.md`)
| Acción | Quién |
|---|---|
| Ver catálogo y precios de venta | admin, operaciones, encargada, vendedora |
| Crear y editar productos, SKUs, códigos, categorías, marcas, tallas y colores | admin, operaciones |
| Cambiar precios y listas | admin |
| Asignar la lista a un cliente | admin |
| Imprimir etiquetas | admin, operaciones, encargada (su tienda) |

El contador no ve el catálogo ni los precios de lista.

## 6. Búsqueda
- Un solo campo: nombre, código de producto, código de SKU o código de barras.
- El código de barras exacto va directo al SKU (es lo que hace el lector en caja).
- Solo SKUs activos, salvo que se pidan también los inactivos.

## 7. Carga inicial y masiva
Dos formas, con las mismas reglas:
- **Desde las pantallas:** con la creación por tallas × colores, un modelo con 5 tallas y 3 colores son 15 SKUs en un formulario.
- **Desde Excel:**
  1. Se descarga una **plantilla** `.xlsx` con una fila por SKU. La hoja «Productos» trae solo los encabezados; la hoja «Ayuda» trae un ejemplo y los valores válidos del día (categorías, marcas, tallas y colores). Columnas: código de producto, nombre, categoría (`Fútbol > Pelotas`), marca, grupo de tallas, talla, color, código de barras (vacío = se genera), precio (con IGV, desde 1 unidad) y dos escalas (`desde_2` + `precio_2`, `desde_3` + `precio_3`).
  2. Se sube el archivo y el ERP muestra una **vista previa**: qué productos y SKUs se crean, cuáles ya existen y los errores por fila ("fila 14: la talla XXXL no existe en el grupo Ropa").
  3. Solo con cero errores se confirma, y se carga **todo o nada** en una sola transacción. Cada producto y cada SKU agregado quedan en la auditoría.
  - Es para altas de productos y de SKUs nuevos. Un SKU que ya existe se **omite y se avisa** (no cambia su precio ni sus códigos). Si el producto existe y la fila trae una combinación nueva (un color nuevo del mismo modelo), se agrega ese SKU; si el nombre, la categoría, la marca o el grupo del archivo no coinciden con los del ERP, se avisa y se mantiene lo del ERP. Nunca modifica datos existentes: eso va por las pantallas.
  - Importan admin y operaciones. Solo quien puede cambiar precios puede subir filas con precio; sin precio, el SKU se crea sin precio (no se vende hasta tenerlo).
  - Nombres de categoría, marca, grupo, talla y color se reconocen sin importar mayúsculas ni tildes. El precio acepta coma o punto decimal y hasta 2 decimales.
  - Máximo 2 000 filas por archivo. Las filas en blanco se ignoran.
  - El recuento de inventario **no** va por aquí: el stock cambia solo por kardex (toma de inventario en el paso 5).

## 8. Etiquetas
- Impresora: **Xprinter XP-TT426B** (térmica de 4"), con su driver de Windows.
- El ERP arma cada **fila del rollo** como una página de su tamaño exacto y se imprime desde el navegador. No hace falta instalar nada más en la caja.
- **Formato del rollo configurable en Empresa:** ancho y alto de cada etiqueta (mm enteros), **columnas** (etiquetas una al lado de la otra, de 1 a 4), **margen izquierdo** y **separación entre columnas** (mm, con un decimal). Por defecto 50 × 25 mm, 1 columna, sin margen ni separación.
  - Ancho de la fila = 2 × margen + columnas × ancho + (columnas − 1) × separación. Debe ser como mucho 118 mm (el ancho máximo de papel de la XP-TT426B). Ejemplo, rollo de Aspire: 3 + 50 + 4 + 50 + 3 = 110 mm.
  - Las etiquetas llenan las filas de izquierda a derecha; si el total no completa la última fila, las posiciones que sobran quedan en blanco (la fila avanza entera).
- Contenido: nombre corto, talla, color, precio con IGV (lista base, desde 1 unidad) y código de barras principal (EAN-13; un código «otro» sale como Code 128).
- **Nombre corto:** el nombre del producto recortado sin partir palabras, en hasta dos líneas según el tamaño de la etiqueta. No hay un campo aparte.
- No se imprime un SKU desactivado, sin precio base o sin código de barras: se avisa cuál y por qué, y se imprimen los demás. De 1 a 100 copias por SKU y hasta 500 etiquetas por impresión.
- En Empresa, un botón imprime una **fila de prueba**: una etiqueta con marco en cada columna, para calibrar el margen y la separación con el rollo real.
- Se imprimen desde la ficha del producto (uno o todos sus SKUs, con cantidad de copias) o desde una búsqueda.
- Más adelante, desde una recepción de compra: una etiqueta por unidad recibida (paso 6).

## 9. Pantallas
1. **Productos:** lista con búsqueda y filtros (categoría, marca, activos), ficha con datos, SKUs, códigos de barras y precios.
2. **Nuevo producto:** datos, tallas y colores (crea los SKUs), código de barras de cada SKU (escanear o generar) y precio base, todo en un flujo.
3. **Precios:** por lista; edición de escalas por SKU; cambio masivo por porcentaje con vista previa.
4. **Listas de precio:** crear, renombrar, desactivar.
5. **Categorías, marcas, tallas y colores:** mantenimiento simple.
6. **Importar desde Excel:** plantilla, subida, vista previa y confirmación.
7. **Etiquetas:** elegir SKUs y copias, vista previa e imprimir.

## 10. Dinero en el código
- **Librería: `decimal.js`** (nueva dependencia de `packages/core`).
  - Por qué: precisión exacta, redondeo configurable (se usa *half up*, el de SUNAT), objetos inmutables, tipos de TypeScript incluidos, lee directo el texto que devuelve PostgreSQL para `numeric`. Muy usada y estable.
  - Descartadas: **big.js** (más liviana, pero necesita un paquete aparte de tipos), **dinero.js** (pensada para montos en céntimos enteros; complica los costos de 6 decimales) y **decimal.js-light** (sin cambios desde 2022).
- **Otras dependencias nuevas**, con su alternativa descartada:
  - `read-excel-file` y `write-excel-file` (ERP, servidor): leer el Excel subido y generar la plantilla. Livianas y mantenidas. Descartadas: `exceljs` (sin versión nueva desde 2023 y con 9 dependencias) y CSV (Excel en español guarda con `;` y suele romper las tildes).
  - `bwip-js` (ERP, servidor): dibuja el código de barras como SVG, sin dependencias y con tipos. Descartada: `jsbarcode` (sin tipos incluidos y pensada para el navegador).
- Se envuelve en un módulo `core/dinero` (`Monto`, `sumar`, `multiplicar`, `redondear`, `aTexto`), con pruebas. El resto del código no usa `decimal.js` directo ni `number` para dinero.
- Entre la base y el código el dinero viaja como texto (`"59.90"`), nunca como `number`. Una regla de lint prohíbe `parseFloat` y `Number.parseFloat`; el tipo `monto()` solo acepta texto, así un `number` no puede convertirse en dinero.

## 11. Pruebas
**Unitarias (TDD, se aprueban antes del código):**
- Selección de precio con escalas 1, 6 y 12 en el límite: 5, 6, 11 y 12 unidades.
- Lista de cliente con precio para el SKU, sin precio para el SKU, y con precio pero solo desde cierta cantidad.
- Precio vigente en una fecha pasada (historial) y SKU sin precio base.
- Validación de escalas: precio creciente rechazado; falta la escala 1 en la lista base.
- Dígito de control EAN-13 (válidos e inválidos) y generación del código interno.
- Código de SKU automático con y sin talla o color.
- `core/dinero`: sumas que con `float` darían error (0.1 + 0.2), redondeo *half up* en .xx5 y conversión texto ↔ monto.
- Precio del cliente frente a la escala: gana el menor (3 y 12 unidades del ejemplo de la sección 4).
- Lectura del Excel: fila válida, talla inexistente, código de barras repetido dentro del archivo y contra la base, precio con coma decimal, SKU existente omitido, combinación nueva en un producto existente, filas con precio sin permiso y límite de 2 000 filas.

**Extremo a extremo:**
- Crear un producto con 3 tallas × 2 colores, generar sus códigos y poner precio con escalas.
- Cambiar un precio y ver el historial.
- Una vendedora ve precios pero no puede editarlos ni por URL.
- Importar un Excel con un error (no carga nada) y luego corregido (carga todo).

## 12. Revisión

Respuestas de Andrés (2026-11-12):
1. Tallas: las de referencia retail, con 3XL, accesorios en S/M/L/XL y calzado con medias tallas: **aplicado** (sección 3).
2. Lista del cliente frente a la escala: **se cobra el menor** (sección 4).
3. Carga: **desde las pantallas y masiva por Excel** (sección 7).
4. Etiquetas: Xprinter XP-TT426B; el tamaño del rollo se confirma al probar, por eso es configurable (sección 8).
5. Código interno: EAN-13 de circulación restringida con prefijo `29`, según la práctica del retail (sección 3).

Cambio 2026-11-29 (Andrés): deportes y público en el producto, y carga por Excel con columnas opcionales «Deportes» (separados por coma) y «Público» (sección 7).

Spec completa: **aprobada** (2026-11-12).

Cambios a la carga por Excel, aprobados por Andrés (2026-11-11), sección 7:
6. La plantilla lleva la columna **grupo de tallas**: la misma talla (S, M, L, XL) existe en Ropa y en Accesorios.
7. Lo que ya existe se **omite y se avisa**; una combinación nueva de un producto existente **se agrega** (antes: solo altas de productos).
8. Importan **admin y operaciones**; las filas con precio solo las sube quien puede cambiar precios.
9. Cada fila trae el precio desde 1 unidad y **hasta dos escalas**.

Aprobado por Andrés (2026-11-12), sección 7:
10. La fila de ejemplo va en la hoja «Ayuda», no en «Productos»: así un ejemplo olvidado nunca se importa.

Etiquetas, aprobado por Andrés (2026-11-12), sección 8:
11. **Nombre corto = nombre del producto recortado** (sin campo nuevo en el producto).

Rollos de varias columnas, aprobado por Andrés (2026-11-12), sección 8:
12. El rollo de Aspire trae **dos etiquetas de 50 × 38 mm por fila** en 110 mm de ancho. Se imprime por filas: columnas, margen izquierdo y separación en Empresa (antes: una etiqueta por página).

Cambio aprobado por Andrés (2026-11-15), al revisar la spec del POS (`pos.md`, revisión, puntos 3 y 4), sección 4:
13. **Precios en múltiplos de S/ 0.10:** antes se aceptaba cualquier céntimo. Como el POS redondea hacia arriba a S/ 0.10 el total con descuento, un precio como S/ 59.95 volvería a dejar céntimos sueltos en una venta sin descuento. Se valida en `core` al guardar y en la carga por Excel, y en la base con un `CHECK` (migración nueva, después de revisar que ningún precio vigente lo incumpla).
14. **Productos sin cambio** (2026-11-15, `pos.md`, revisión, punto 15): el producto tiene `admite_cambio` (por defecto sí). Se desmarca en medias, ropa interior y personalizados; se edita en la ficha y en la carga por Excel (columna opcional). Lo usa la devolución del POS; la falla de fábrica se acepta igual.

Cambio aprobado por Andrés (2026-11-28), al revisar la spec de la tienda (`tienda.md`, revisión, puntos 2 y 7), sección 2:
15. **Foto principal y publicación en la web:** el producto tiene `publicado_web` (desmarcado por defecto) y una foto principal por color, guardada en almacenamiento de archivos (no en la base). Las fotos extra viven en la tienda. Se construye con la W1 de la tienda, no antes.

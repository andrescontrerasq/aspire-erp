# Módulo: catálogo (productos, SKUs, códigos de barras y precios)

**Estado:** aprobado por Andrés el 2026-11-12. Sección 13 (fotos): aprobada el 2026-12-09.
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

- Fotos y catálogo web (Fase 2). Cambio del 2026-11-28: la **foto principal por producto y color** y la casilla «Publicar en la web» entran con la tienda virtual (`tienda.md`, secciones 4.1 y 4.7; punto 15 de la revisión). La foto se especifica en la sección 13.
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

  | Grupo                                          | Valores iniciales (seed)                   |
  | ---------------------------------------------- | ------------------------------------------ |
  | Ropa                                           | XS, S, M, L, XL, XXL, 3XL                  |
  | Ropa niño                                      | 4, 6, 8, 10, 12, 14, 16                    |
  | Accesorios (rodilleras, tobilleras, taloneras) | S, M, L, XL                                |
  | Calzado                                        | 34 a 45, con medias tallas (34, 34.5, 35…) |
  | Pelota                                         | 3, 4, 5                                    |
  | Guante de box                                  | 8 oz, 10 oz, 12 oz, 14 oz, 16 oz           |
  | Única                                          | Única                                      |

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

| Acción                                                                        | Quién                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------- |
| Ver catálogo y precios de venta                                               | admin, operaciones, encargada, vendedora  |
| Crear y editar productos, SKUs, códigos, categorías, marcas, tallas y colores | admin, operaciones                        |
| Cambiar precios y listas                                                      | admin                                     |
| Asignar la lista a un cliente                                                 | admin                                     |
| Imprimir etiquetas                                                            | admin, operaciones, encargada (su tienda) |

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
  - Columna opcional **«Publicar»** (`Sí` o `No`; vacío = No; entrega 1.4, punto 16 de la revisión): `Sí` publica en la web el producto nuevo al cargarlo, en la misma transacción. Todas las filas del producto dicen lo mismo y cada una trae precio (sin precio no se publica, así que quien no puede poner precios no puede marcarla). En un producto que ya existe no cambia nada: se avisa y se publica o retira desde su ficha.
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

1. **Productos:** lista con búsqueda y filtros (categoría, marca, activos), ficha con datos, SKUs, códigos de barras y precios. Los productos publicados en la web llevan la insignia «Web» (entrega 1.4).
2. **Nuevo producto:** datos, tallas y colores (crea los SKUs), código de barras de cada SKU (escanear o generar) y precio base, todo en un flujo. Con la casilla **«Publicar en la web»** (desmarcada por defecto), visible solo para quien pone el precio base: marcada sin precio, no se crea nada y se pide el precio.
3. **Precios:** por lista; edición de escalas por SKU; cambio masivo por porcentaje con vista previa.
4. **Listas de precio:** crear, renombrar, desactivar.
5. **Categorías, marcas, tallas y colores:** mantenimiento simple.
6. **Importar desde Excel:** plantilla, subida, vista previa y confirmación.
7. **Etiquetas:** elegir SKUs y copias, vista previa e imprimir.

## 10. Dinero en el código

- **Librería: `decimal.js`** (nueva dependencia de `packages/core`).
  - Por qué: precisión exacta, redondeo configurable (se usa _half up_, el de SUNAT), objetos inmutables, tipos de TypeScript incluidos, lee directo el texto que devuelve PostgreSQL para `numeric`. Muy usada y estable.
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
- `core/dinero`: sumas que con `float` darían error (0.1 + 0.2), redondeo _half up_ en .xx5 y conversión texto ↔ monto.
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

Cambios a la carga por Excel, aprobados por Andrés (2026-11-11), sección 7: 6. La plantilla lleva la columna **grupo de tallas**: la misma talla (S, M, L, XL) existe en Ropa y en Accesorios. 7. Lo que ya existe se **omite y se avisa**; una combinación nueva de un producto existente **se agrega** (antes: solo altas de productos). 8. Importan **admin y operaciones**; las filas con precio solo las sube quien puede cambiar precios. 9. Cada fila trae el precio desde 1 unidad y **hasta dos escalas**.

Aprobado por Andrés (2026-11-12), sección 7: 10. La fila de ejemplo va en la hoja «Ayuda», no en «Productos»: así un ejemplo olvidado nunca se importa.

Etiquetas, aprobado por Andrés (2026-11-12), sección 8: 11. **Nombre corto = nombre del producto recortado** (sin campo nuevo en el producto).

Rollos de varias columnas, aprobado por Andrés (2026-11-12), sección 8: 12. El rollo de Aspire trae **dos etiquetas de 50 × 38 mm por fila** en 110 mm de ancho. Se imprime por filas: columnas, margen izquierdo y separación en Empresa (antes: una etiqueta por página).

Cambio aprobado por Andrés (2026-11-15), al revisar la spec del POS (`pos.md`, revisión, puntos 3 y 4), sección 4: 13. **Precios en múltiplos de S/ 0.10:** antes se aceptaba cualquier céntimo. Como el POS redondea hacia arriba a S/ 0.10 el total con descuento, un precio como S/ 59.95 volvería a dejar céntimos sueltos en una venta sin descuento. Se valida en `core` al guardar y en la carga por Excel, y en la base con un `CHECK` (migración nueva, después de revisar que ningún precio vigente lo incumpla). 14. **Productos sin cambio** (2026-11-15, `pos.md`, revisión, punto 15): el producto tiene `admite_cambio` (por defecto sí). Se desmarca en medias, ropa interior y personalizados; se edita en la ficha y en la carga por Excel (columna opcional). Lo usa la devolución del POS; la falla de fábrica se acepta igual.

Cambio aprobado por Andrés (2026-11-28), al revisar la spec de la tienda (`tienda.md`, revisión, puntos 2 y 7), sección 2: 15. **Foto principal y publicación en la web:** el producto tiene `publicado_web` (desmarcado por defecto) y una foto principal por color, guardada en almacenamiento de archivos (no en la base). Las fotos extra viven en la tienda. Se construye con la W1 de la tienda, no antes.

Cambio aprobado por Andrés (2026-12-09), entrega 1.4 del roadmap maestro: 16. **«Publicar» sin entrar a la ficha:** casilla en el alta (solo para quien pone precio base; marcada exige precio, si no no se crea nada), columna opcional «Publicar» en el Excel (sección 7; solo productos nuevos, cada fila con precio) e insignia «Web» en la lista. Publicar en el alta o en el Excel hace lo mismo que el botón de la ficha (eventos de producto, precio y disponibilidad, `publicado_desde` y auditoría), en la misma transacción que crea el producto.

## 13. Fotos de producto

**Estado:** escrita el 2026-12-09 (entrega 1.5 de `roadmap-maestro.md`). Parte de lo decidido en `tienda.md`, sección 4.7, y en la decisión 1 del roadmap maestro. Andrés aprobó las decisiones nuevas (13.9) y los casos de prueba (13.10) el 2026-12-09.

### 13.1 Qué registra y qué decisión ayuda a tomar (ADR 0018)

- **Registra** la foto principal de cada producto y color, con su historial (quién la subió, cuándo y cuál reemplazó).
- **Ayuda a decidir** qué está listo para publicar: un producto publicado sin foto en alguno de sus colores se ve mal en la web. La lista de productos muestra cuáles no tienen foto (filtro «sin foto»), para que operaciones sepa qué fotografiar primero.
- Más adelante la misma foto sirve en la búsqueda del POS, la hoja de despacho y el chat de la vendedora online; esos usos se construyen con su entrega.

### 13.2 Qué se guarda

- **Una foto principal por producto y color.** La zapatilla roja y la azul tienen cada una la suya; todas las tallas de un color comparten la foto.
- **Producto sin color** (un balón, cuyos SKUs no tienen color): tiene **una sola foto**, la del producto. En la base se guarda con `color_id` nulo.
- Solo se puede poner foto a un color que el producto usa en al menos un SKU (activo o no).
- Las **fotos extra** (otros ángulos, modelo puesto) y los textos de la web viven solo en `Aspire-Shop`.
- La foto es **opcional**: un producto sin foto se vende igual en tienda y se puede publicar (la web decide cómo mostrarlo).

### 13.3 Al subir una foto (reglas puras en `core/catalogo`, con TDD)

1. **Tamaño del archivo:** hasta **5 MB** (5 × 1024 × 1024 = 5 242 880 bytes). Uno más se rechaza: «La foto pesa más de 5 MB».
2. **Formato por el contenido, no por la extensión:** se leen los primeros bytes del archivo. Se aceptan **JPG, PNG y WebP**. Un archivo que se llama `.jpg` pero es un PDF se rechaza: «El archivo no es una foto JPG, PNG o WebP». Un PNG llamado `.jpg` se acepta como PNG. HEIC (foto de iPhone sin convertir) se rechaza con la pista «Guárdala como JPG y vuelve a subirla».
3. **Medidas:** el lado menor debe medir **al menos 800 px** («La foto es muy chica: mínimo 800 px por lado»). Para no colgar el servidor con un archivo trucado, se rechaza antes de procesar si pasa de **40 millones de píxeles** o de **10 000 px** en un lado.
4. **Se endereza:** si el celular marcó la foto como girada (orientación EXIF), se gira de verdad antes de borrar los metadatos; el ancho y el alto guardados son los de la foto ya derecha.
5. **Se borran todos los metadatos** (EXIF, GPS, modelo del celular, perfil ICC se convierte a sRGB): pueden traer la ubicación de quien tomó la foto (Ley 29733).
6. **Se guarda una versión reducida, no el original:** JPG de calidad 85, con el lado mayor en **2000 px como máximo** (una foto más chica no se agranda). El ERP **no recorta** la foto a cuadrado: guarda la proporción que trae. Un PNG o WebP con transparencia se pone sobre **fondo blanco**. El original no se guarda: es más pesado y es el que trae los metadatos.
7. **Miniatura:** se guarda también una copia de **240 px** de lado mayor, solo para las listas del ERP (no viaja a la tienda).
8. **Hash:** SHA-256 de la versión reducida, en hexadecimal (64 caracteres). Es lo que viaja a la tienda: si cambia, la tienda la vuelve a descargar.
9. **Misma foto otra vez:** si la versión reducida da el mismo hash que la vigente de ese color, no se crea nada ni se emite evento; se avisa «Es la misma foto que ya está».

Errores de negocio con tipo propio (`FotoInvalida` con código `archivo_muy_grande`, `formato_no_admitido`, `foto_muy_chica`, `foto_demasiado_grande`, `color_no_pertenece`), como el resto de `core`.

### 13.4 Dónde y cómo se guarda el archivo (decisión 1)

- **Interfaz de almacenamiento** en `core` con tres operaciones: guardar, leer y borrar por clave. Dos implementaciones: **carpeta en local** (desarrollo y pruebas) y **Cloudflare R2** en producción (bucket `aspire-fotos`, privado, aparte del de backups, con su propia llave solo para el ERP). La llave vive en variables de entorno.
- **Clave del archivo:** `productos/<producto_id>/<color_id o sin-color>/<hash>.jpg` y `…/<hash>-min.jpg` para la miniatura. En la base va la clave, **nunca una URL**.
- **Archivos inmutables:** un archivo no se sobrescribe; una foto nueva es un archivo nuevo, con su hash en el nombre.
- **Orden al subir:** primero se guarda el archivo y después, en una sola transacción, el registro, el evento y la auditoría. Si la base falla, queda un archivo sin registro; es inofensivo (nadie lo referencia) y se acepta.
- **Limpieza a los 90 días:** una tarea diaria del worker borra los archivos (foto y miniatura) de las fotos **reemplazadas o quitadas** hace más de 90 días y llena `archivo_borrado_en`. Solo borra lo que la base conoce y ya no está vigente; nunca recorre el bucket. Reemplaza la regla del bucket de la decisión 1 (13.9, punto 4).

### 13.5 Tabla `producto_foto` (migración 0033)

`id` (UUID), `producto_id`, `color_id` (nulo = producto sin color), `clave`, `clave_miniatura`, `hash`, `ancho`, `alto`, `bytes`, `created_at`, `created_by`, `reemplazada_en` (nulo = vigente), `reemplazada_por`, `archivo_borrado_en`.

- **Una vigente por producto y color**, garantizado en la base con un índice único parcial sobre `producto_id, color_id` donde `reemplazada_en` es nulo, con `NULLS NOT DISTINCT` (así tampoco hay dos vigentes «sin color»). Dos subidas simultáneas del mismo color: una gana y la otra reintenta sobre la nueva vigente.
- Las filas no se borran: reemplazar o quitar llena `reemplazada_en` y `reemplazada_por`. Es el historial.
- Subir, reemplazar y quitar (con su aviso si el producto estaba publicado) quedan en la **auditoría** (quién, cuándo, producto, color, hash anterior y nuevo).

### 13.6 Evento a la tienda (`tienda.md`, 4.1 y 4.7)

- Subir, reemplazar o quitar la foto de un producto **publicado** emite el evento `producto` con su estado completo; `fotos_principales` lleva `{ color_id, id, hash, ancho, alto }` de cada foto vigente. Un producto no publicado no emite nada (al publicarlo, el evento ya lleva sus fotos).
- Solo viajan las fotos de colores con al menos un SKU activo.
- El esquema de `packages/contratos` ya existe; cambia en un punto: `color_id` admite `null`, que significa «foto del producto» (sin color; 13.9, punto 1). No cambia la versión del contrato porque la tienda aún no está publicada; se avisa en `Aspire-Shop`.

### 13.7 `GET /v1/fotos/{id}` (`apps/api`)

- Con el **token de servicio** de la tienda, como el resto de la API. Sin token o con uno desactivado: `401 no_autorizado`. Un `id` que no es UUID: `400 solicitud_invalida`.
- Responde los bytes de la versión reducida con `Content-Type: image/jpeg`, `ETag` igual al hash y `Cache-Control: private, max-age=31536000, immutable` (el archivo nunca cambia).
- Sirve una foto **solo si su producto está publicado** y el archivo aún existe (vigente, o reemplazada o quitada hace menos de 90 días: así la tienda no falla si procesa un evento atrasado). Si no: `404 no_encontrado`, sin decir por qué.
- **Límite:** 120 descargas por minuto por token (la carga inicial de unas 500 fotos tarda unos 5 minutos). La miniatura no se sirve por la API.

### 13.8 Pantallas y permisos

- **Subir, reemplazar y quitar:** `catalogo.gestionar` (admin y operaciones), verificado en el servidor. **Ver:** `catalogo.ver`. No hay permisos nuevos.
- **Ficha del producto:** una tarjeta por color con su foto, o un espacio vacío con «Subir foto». Reemplazar pide confirmación. Quitar deja el color sin foto.
- **Lista de productos:** miniatura del primer color con foto y filtro «sin foto».
- El ERP muestra las fotos a través de una ruta propia que pide sesión con `catalogo.ver`: el bucket nunca queda abierto.
- La subida va por una acción del servidor con un tope de cuerpo de 6 MB (el de Next.js por defecto es 1 MB).
- **Quitar la foto de un producto publicado:** el ERP avisa «En la web este color quedará sin foto», pero no lo bloquea.

### 13.9 Revisión

Respuestas de Andrés (2026-12-09) a lo que no estaba decidido en `tienda.md` 4.7 ni en la decisión 1:

1. **Producto sin color (un balón): una sola foto.** En el contrato, `color_id` queda nulo y significa «foto del producto». No cambia la versión del contrato: la tienda aún no está publicada.
2. **Formatos:** se aceptan JPG, PNG y WebP (como `tienda.md` 4.7; el brief del roadmap decía solo JPG o PNG) y todo se guarda como JPG. Un fondo transparente se rellena de blanco.
3. **Medidas:** al menos 800 px por lado; se reduce a 2000 px en el lado mayor; miniatura de 240 px, solo para el ERP. El ERP **no recorta** a cuadrado. Tope técnico de 40 millones de píxeles y 10 000 px por lado.
4. **Limpieza: tarea diaria del worker a los 90 días**, para las fotos reemplazadas o quitadas que el ERP conoce. **Reemplaza la regla del bucket** de la decisión 1: las reglas de ciclo de vida de R2 filtran por prefijo y antigüedad del archivo ([documentación de R2](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)) y una regla de 90 días también borraría las vigentes. Funciona igual con la carpeta local, así que se prueba sin R2.
5. **`sharp`** (leer, enderezar, reducir, quitar metadatos y volver a codificar): ya viene con Next.js, así que solo se declara en el paquete que lo usa. Descartadas: **jimp** (JavaScript puro, lenta) y **procesar en el navegador** (el servidor no puede confiar en lo que manda el navegador). El cliente de R2 se elige y se justifica en la tanda B.
6. **Quitar la foto:** permitido. Si el producto está publicado, el ERP avisa que en la web el color quedará sin foto, pero no lo bloquea. Queda en la auditoría.

### 13.10 Casos de prueba (aprobados el 2026-12-09)

**Reglas puras (`core/catalogo`, TDD; las imágenes de prueba se generan en la propia prueba):**

1. JPG real de 1600 × 1600 px y 3 MB → aceptado; se guarda JPG de 1600 × 1600.
2. Archivo `foto.jpg` que en realidad es un PDF → `formato_no_admitido`.
3. PNG llamado `foto.jpg` → aceptado como PNG, guardado como JPG.
4. HEIC → `formato_no_admitido` con la pista de guardarlo como JPG.
5. 5 242 880 bytes exactos → aceptado; 5 242 881 bytes → `archivo_muy_grande`.
6. 800 × 800 px → aceptado; 799 × 1200 px → `foto_muy_chica`.
7. 10 001 × 900 px, y 8000 × 6000 px (48 millones de píxeles) → `foto_demasiado_grande`, sin llegar a procesarla.
8. JPG con GPS y modelo de cámara en el EXIF → el archivo guardado no tiene ningún metadato.
9. JPG de 3000 × 2000 con orientación EXIF 6 (girada 90°) → se guarda derecha, 1333 × 2000.
10. 4000 × 3000 → 2000 × 1500; 1200 × 900 → queda 1200 × 900 (no se agranda).
11. PNG con transparencia → los píxeles transparentes quedan blancos.
12. Miniatura de una foto de 2000 × 1500 → 240 × 180.
13. El hash es el SHA-256 de los bytes guardados; la misma foto procesada dos veces da el mismo hash.
14. Clave con color y sin color: `productos/<p>/<c>/<hash>.jpg` y `productos/<p>/sin-color/<hash>.jpg`.

**Servicio (integración, con el almacenamiento en carpeta):** 15. Primera foto de un color → una fila vigente, el archivo y su miniatura existen, queda en la auditoría. 16. Reemplazo → la anterior queda con `reemplazada_en` y `reemplazada_por`; hay una sola vigente. 17. Dos subidas simultáneas al mismo color → una sola vigente al final. 18. La misma foto otra vez → no hay fila nueva ni evento. 19. Color que el producto no usa → `color_no_pertenece`. 20. Producto publicado: subir, reemplazar y quitar emiten cada uno un evento `producto` con las fotos vigentes; no publicado: ningún evento. 21. Foto de un color cuyos SKUs están todos inactivos → no viaja en el evento. 22. Producto sin color → foto con `color_id` nulo; viaja con `color_id: null`. 23. Vendedora o encargada intentan subir llamando directo a la acción → rechazado; operaciones → aceptado. 24. Limpieza: reemplazada hace 89 días queda; reemplazada hace 91 días y quitada hace 91 días: se borran su archivo y su miniatura y se llena `archivo_borrado_en`; una vigente de hace un año nunca se borra; un archivo del bucket que la base no conoce no se toca. 25. Quitar la foto de un producto publicado → devuelve el aviso de que la web quedará sin foto, la quita igual y queda en la auditoría; en uno no publicado, sin aviso. 26. Una foto de 2400 × 1000 → se guarda 2000 × 833, sin recortar.

**Contrato y API:** 27. El esquema `producto` acepta `color_id: null` y sigue rechazando un campo de más. 28. `GET /v1/fotos/{id}`: sin token → 401; id que no es UUID → 400; foto vigente de producto publicado → 200, `image/jpeg`, `ETag` = hash y los mismos bytes guardados; producto no publicado → 404; reemplazada o quitada hace 10 días → 200; archivo ya borrado → 404; id inexistente → 404; la llamada 121 del minuto → 429.

**Extremo a extremo (tanda B, Sonnet):** 29. Operaciones sube la foto de un color en la ficha, la ve en la ficha y su miniatura en la lista; la reemplaza y ve la nueva. 30. Una vendedora ve la foto pero no el botón de subir, ni puede subir por la URL.

Sección 13 completa: **aprobada** (2026-12-09).

### 13.11 Agregado al implementar (2026-12-10, entrega 1.5)

Decisiones técnicas que no cambian ningún caso aprobado:

- **Columnas `archivo` y `archivo_miniatura`** en vez de `clave` y `clave_miniatura`: la prueba de permisos del rol `aspire_api` prohíbe leer cualquier columna que diga «clave» (contraseñas), y esta no es un secreto. El contenido es el mismo (la clave del archivo, 13.4).
- **Auditoría:** subir = `crear`, reemplazar = `modificar`, quitar = `desactivar`, entidad `producto_foto`. El hash va como `sha256` porque la auditoría descarta las claves que dicen «hash».
- **Misma foto vuelta a subir tras reemplazarla:** la fila vieja y la nueva comparten archivo. La limpieza no borra un archivo que otra fila aún usa; solo marca la vieja.
- **`GET /v1/fotos/{id}`:** `ETag` va entre comillas (`"<hash>"`, como pide HTTP) y con `If-None-Match` igual responde `304`.
- **Variables:** `FOTOS_ALMACEN` (`carpeta` o `r2`), `FOTOS_CARPETA`, `R2_CUENTA_ID`, `R2_FOTOS_BUCKET`, `R2_FOTOS_LLAVE_ID` y `R2_FOTOS_LLAVE_SECRETA` (`.env.example`). Sin `FOTOS_ALMACEN`, fuera de producción se usa la carpeta `.fotos` de la raíz; con `NODE_ENV=production` hay que elegirlo. Las e2e fuerzan la carpeta.
- **Cliente de R2:** `aws4fetch` (firma SigV4 sobre `fetch`, sin dependencias); descartado `@aws-sdk/client-s3` por su tamaño.
- **Limpieza:** cola `limpiar_fotos_reemplazadas` del worker, cada día a las 3 a. m. de Lima.
- **Lista de productos:** la miniatura es la del primer color con foto (por nombre); «Sin foto» = algún color con SKU activo (o el producto sin color) sin foto vigente.

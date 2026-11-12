# Módulo: catálogo (productos, SKUs, códigos de barras y precios)

**Estado:** borrador para revisión. No se programa hasta que esté aprobado.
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
- Aritmética decimal para dinero (sección 9).

**No entra**
- Fotos y catálogo web (Fase 2).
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
- **Tallas por grupo**, con orden propio para que se listen bien:

  | Grupo | Valores iniciales (seed) |
  |---|---|
  | Ropa | XS, S, M, L, XL, XXL |
  | Ropa niño | 4, 6, 8, 10, 12, 14, 16 |
  | Calzado | 34 a 45 |
  | Pelota | 3, 4, 5 |
  | Guante de box | 8 oz, 10 oz, 12 oz, 14 oz, 16 oz |
  | Única | Única |

- **Colores**: nombre, abreviatura de 3 letras para el código del SKU (`AZU`, `NEG`) y color en pantalla opcional.
- El admin y operaciones pueden agregar tallas y colores.

### Producto (el modelo)
- `codigo` interno corto (`CAM014`), nombre, descripción, subcategoría, marca, grupo de tallas.
- Unidad SUNAT (`NIU` = unidad) y afectación del IGV (`10` = gravado). Por defecto: unidad y gravado.
- Se desactiva, no se borra. Desactivar un producto desactiva sus SKUs.

### SKU (lo que se vende y se cuenta)
- Al crear o editar un producto se marcan las tallas (de su grupo) y los colores: el ERP crea un SKU por combinación. Se pueden agregar combinaciones después; las que ya no se venden se desactivan.
- **Código de SKU automático:** `<código del producto>-<talla>-<color>`, por ejemplo `CAM014-M-AZU`. Sin talla o sin color se omite esa parte. No cambia después de crearse.
- La base de datos impide dos SKUs con el mismo producto, talla y color.
- El stock, el precio y los códigos de barras son por SKU.

### Códigos de barras
- Un SKU puede tener varios. Cada código es **único en toda la empresa**.
- **EAN-13 de fábrica:** se escanea o se escribe; el ERP verifica el dígito de control.
- **Código interno:** para lo que no trae EAN. El ERP lo genera como **EAN-13 de uso interno** (empieza con `2`, rango que GS1 reserva para uso dentro de la tienda), con un correlativo y su dígito de control. Así lo leen los mismos lectores y se imprime igual en etiqueta.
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

### Historial
- Un precio **nunca se edita**. Cambiarlo cierra el vigente (`vigente_hasta = ahora`) y crea uno nuevo desde ahora. Así se sabe qué precio tenía cada SKU en cualquier fecha.
- Cada cambio queda en la auditoría: quién, cuándo, antes y después.
- Cambio masivo: subir o bajar un porcentaje a una categoría o marca, con vista previa antes de confirmar y redondeo a `.90` opcional.

### Cómo se elige el precio de una línea (función pura de `core`, con TDD)
Entrada: SKU, cantidad de la línea, lista del cliente (si tiene) y fecha.
1. Se toman los precios vigentes en esa fecha.
2. En cada lista se elige la escala con la mayor cantidad mínima que no supere la cantidad.
3. Si el cliente tiene lista y esa lista da un precio para el SKU y la cantidad, se usa ese; si no, el de la lista base. *(Ver pregunta 2.)*
4. Si no hay precio en la lista base, el SKU no se puede vender y el POS lo avisa.

Devuelve el precio unitario con IGV, de qué lista y escala salió (`base`, `escala`, `lista_cliente`) y el precio de lista base de cantidad 1, para guardar en la línea de venta.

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

## 7. Carga inicial
- Son 30 a 80 SKUs. Se cargan desde las pantallas; con la creación por tallas × colores, un modelo con 5 tallas y 3 colores son 15 SKUs en un formulario.
- *(Ver pregunta 3 sobre importar desde Excel.)*

## 8. Pantallas
1. **Productos:** lista con búsqueda y filtros (categoría, marca, activos), ficha con datos, SKUs, códigos de barras y precios.
2. **Nuevo producto:** datos, tallas y colores (crea los SKUs), código de barras de cada SKU (escanear o generar) y precio base, todo en un flujo.
3. **Precios:** por lista; edición de escalas por SKU; cambio masivo por porcentaje con vista previa.
4. **Listas de precio:** crear, renombrar, desactivar.
5. **Categorías, marcas, tallas y colores:** mantenimiento simple.

## 9. Dinero en el código
- **Librería: `decimal.js`** (nueva dependencia de `packages/core`).
  - Por qué: precisión exacta, redondeo configurable (se usa *half up*, el de SUNAT), objetos inmutables, tipos de TypeScript incluidos, lee directo el texto que devuelve PostgreSQL para `numeric`. Muy usada y estable.
  - Descartadas: **big.js** (más liviana, pero necesita un paquete aparte de tipos), **dinero.js** (pensada para montos en céntimos enteros; complica los costos de 6 decimales) y **decimal.js-light** (sin cambios desde 2022).
- Se envuelve en un módulo `core/dinero` (`Monto`, `sumar`, `multiplicar`, `redondear`, `aTexto`), con pruebas. El resto del código no usa `decimal.js` directo ni `number` para dinero.
- Entre la base y el código el dinero viaja como texto (`"59.90"`), nunca como `number`. Una regla de lint prohíbe `parseFloat` y `Number()` sobre campos de dinero.

## 10. Pruebas
**Unitarias (TDD, se aprueban antes del código):**
- Selección de precio con escalas 1, 6 y 12 en el límite: 5, 6, 11 y 12 unidades.
- Lista de cliente con precio para el SKU, sin precio para el SKU, y con precio pero solo desde cierta cantidad.
- Precio vigente en una fecha pasada (historial) y SKU sin precio base.
- Validación de escalas: precio creciente rechazado; falta la escala 1 en la lista base.
- Dígito de control EAN-13 (válidos e inválidos) y generación del código interno.
- Código de SKU automático con y sin talla o color.
- `core/dinero`: sumas que con `float` darían error (0.1 + 0.2), redondeo *half up* en .xx5 y conversión texto ↔ monto.

**Extremo a extremo:**
- Crear un producto con 3 tallas × 2 colores, generar sus códigos y poner precio con escalas.
- Cambiar un precio y ver el historial.
- Una vendedora ve precios pero no puede editarlos ni por URL.

## 11. Preguntas para la revisión
1. **Tallas iniciales:** ¿la tabla de la sección 3 cubre lo que venden? ¿Falta algún grupo (por ejemplo tallas de rodilleras o tobilleras: S/M/L)?
2. **Lista del cliente vs. escala:** si un club tiene precio especial de S/ 50, pero por cantidad la escala de la lista base ya da S/ 47, ¿cuál se cobra? Propuesta: **el menor de los dos**, para que tener lista especial nunca le salga más caro al cliente.
3. **Carga inicial:** ¿cargar los 30 a 80 SKUs a mano desde las pantallas es suficiente, o quieres importar desde un Excel que ya tengas?
4. **Etiquetas:** ¿qué impresora de etiquetas tienen (marca y modelo) y de qué tamaño son las etiquetas? Con eso se define si la impresión entra en este paso o en uno aparte.
5. **Código interno:** ¿apruebas generar los códigos internos como EAN-13 que empiezan con `2`?

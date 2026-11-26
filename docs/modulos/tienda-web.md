# Módulo: tienda web (catálogo con botón de WhatsApp)

**Estado:** borrador para revisión de Andrés (2026-11-26). No se programa hasta aprobarlo.
**Roadmap:** V1, paso 8b (adelantado de Fase 2 el 2026-11-26; se hace después de la facturación SUNAT). **Arquitectura:** ADR 0016. **Tablas:** `docs/modelo-datos.md`, sección 5, con los cambios de la sección 10 de esta spec.

## 1. Objetivo
Que cualquiera pueda ver en internet qué vende Aspire, en qué tallas y colores, a qué precio y si hay, y que escriba por WhatsApp con el producto ya elegido. La vendedora recibe el mensaje sabiendo exactamente qué SKU quiere el cliente.

Los datos salen del mismo catálogo y del mismo kardex del ERP: no hay nada que cargar dos veces. Un producto se publica desde su ficha en el ERP.

## 2. Alcance

**Entra (paso 8b)**
- **Fotos de producto**, por producto y por color, subidas desde el ERP (sección 4).
- **Publicar o despublicar** un producto en la web desde su ficha del ERP (sección 5).
- La web `apps/shop` (ADR 0016): inicio, listado por categoría, búsqueda, ficha de producto, tiendas y políticas (sección 7).
- Precio con IGV y disponibilidad sin cantidades (sección 6).
- **Botón de WhatsApp** con el mensaje armado: producto, talla, color y código del SKU (sección 8).
- SEO básico y vista previa al compartir el enlace (sección 7).

**No entra**
- Carrito, pedidos, pagos, despacho y cuentas de cliente: la tienda virtual completa sigue en Fase 2.
- Formularios que recojan datos personales (contacto, boletín, registro). La web no guarda nada del visitante.
- La API oficial de WhatsApp Business: se usa el enlace `wa.me`, como dice `negocio.md`.
- Analítica con cookies o scripts de terceros (Google Analytics, píxel de Meta). Ver la pregunta 9.
- Precios distintos para la web: se muestra la lista base, la misma de las tiendas.
- Promociones, cupones, reseñas y favoritos.
- Desplegarla en internet: va con el paso 10 (VPS). Hasta entonces se ve en local.

## 3. Quién hace qué
| Acción | Quién |
|---|---|
| Subir, ordenar y borrar fotos de un producto | admin, operaciones (`catalogo.gestionar`, el permiso que ya edita productos) |
| Publicar o despublicar un producto en la web | admin, operaciones (`catalogo.gestionar`) |
| Cambiar el número de WhatsApp, horarios y textos de la web | admin (`maestros.gestionar`, el mismo permiso que edita Empresa y los locales) |
| Ver la web | cualquiera, sin cuenta |

No se crea un permiso nuevo (pregunta 8).

## 4. Fotos de producto
- **Por producto y, opcionalmente, por color.** Una foto sin color se muestra con todos los colores; una con color, solo cuando el cliente elige ese color. Así la camiseta azul se ve azul y la roja se ve roja, sin repetir las fotos de detalle comunes.
- **Orden:** la primera foto (del color elegido, o la primera general) es la portada del producto en los listados. Se reordena en la ficha.
- **Formatos:** JPEG, PNG o WebP; hasta 8 MB por foto; mínimo 800 px en el lado más corto (por debajo se rechaza con el motivo). El ERP revisa el tipo real del archivo, no solo la extensión.
- **Máximo 12 fotos por producto.**
- **Texto alternativo** automático: «<nombre del producto>, color <color>». Sirve para accesibilidad y para Google.
- Se guardan en un almacenamiento de objetos compatible con S3, en un bucket solo para fotos (ADR 0016). La web las sirve en el tamaño de cada pantalla (miniatura, listado, ficha) con el optimizador de imágenes de Next.
- **Borrar una foto sí se permite** (no es un documento emitido ni un dato contable). Queda en la auditoría quién la subió y quién la borró.
- El detalle técnico (librería para S3, cómo se guardan en local y en las pruebas) se decide en la entrega de fotos, con las dependencias justificadas.
- Al aprobar esta spec, esta sección se registra también en `catalogo.md` (antes decía «Fotos y catálogo web: Fase 2»).

## 5. Publicar un producto
- Cada producto tiene **«Publicado en la web»**, por defecto **no**. Los productos actuales no aparecen hasta que alguien los publique.
- Solo se puede publicar si el producto:
  1. está activo;
  2. tiene **al menos una foto**;
  3. tiene **al menos un SKU activo con precio** en la lista base.

  Si falta algo, el ERP dice qué falta («Sube al menos una foto para publicarlo»).
- Si después el producto se desactiva, se queda sin fotos o sin precio, **deja de mostrarse solo**, sin despublicarlo. Al volver a cumplir, reaparece.
- **Dirección en la web (slug):** se arma sola con el nombre y el código, por ejemplo `camiseta-dry-fit-cam014`. No cambia después de publicar, aunque cambie el nombre, para no romper los enlaces ya compartidos.
- **Descripción:** se usa la `descripcion` del producto que ya existe. Si está vacía, la ficha muestra solo los datos (marca, categoría, tallas).
- **Destacados:** marcar hasta 8 productos para el inicio de la web. Si no hay ninguno, el inicio muestra los publicados más recientes.
- Publicar, despublicar y destacar quedan en la auditoría.

## 6. Precio y disponibilidad

### Precio
- Se muestra el precio **con IGV de la lista base, desde 1 unidad**, el mismo de la etiqueta. Se calcula con la función de `core` que ya elige el precio (catálogo, sección 4); la web no hace cuentas propias.
- **Varios precios en un producto** (tallas grandes más caras, por ejemplo): en el listado se muestra **«Desde S/ 49.90»**; en la ficha, el precio exacto al elegir talla y color.
- **Escalas por volumen:** en la ficha, debajo del precio, «Desde 6 unidades: S/ 52.00 c/u». Sirve a clubes y colegios (pregunta 5).
- Nunca se muestran las listas por cliente.

### Disponibilidad
- Por cada **talla y color** (SKU) se suma el stock de los almacenes que cuentan para la web (pregunta 3). Nunca se muestra la cantidad.

  | Unidades | Se muestra |
  | --- | --- |
  | 0 | **Agotado** (la talla se ve tachada y no se puede elegir) |
  | 1 a 2 | **Últimas unidades** |
  | 3 o más | **Disponible** |

  El umbral (2) es una constante en `core` (pregunta 4).
- Un producto con todos sus SKUs agotados se sigue mostrando, con la etiqueta «Agotado», al final de los listados (pregunta 6).
- SKUs inactivos o sin precio base no se muestran.
- **La web puede ir hasta 5 minutos atrasada** (caché, ADR 0016). Por eso el botón de WhatsApp siempre dice que se confirma la disponibilidad, y la vendedora la revisa en el ERP antes de responder.

## 7. Pantallas de la web
Todas en español, con trato de tú y la marca de `docs/marca/marca.md` (Montserrat, Ubuntu para títulos, Azul y Verde Aspire). Pensadas primero para el celular: casi todo el tráfico llegará desde Instagram y WhatsApp.

1. **Inicio:** logo, slogan «Desafía los límites», productos destacados, accesos a las categorías y botón de WhatsApp general.
2. **Categoría** (`/c/futbol`, `/c/futbol/pelotas`): grilla de productos con foto de portada, nombre, marca y precio. Filtros por talla, color y marca; orden por novedad o por precio. 24 productos por página.
3. **Búsqueda** (`/buscar?q=`): por nombre, marca o código. Los parámetros se validan con Zod.
4. **Ficha de producto** (`/p/camiseta-dry-fit-cam014`): fotos (cambian al elegir color), nombre, marca, precio, escalas, colores, tallas con su disponibilidad, descripción y el botón **«Pedir por WhatsApp»**, que se activa al elegir talla y color. Un enlace directo a un color: `?color=azul`.
5. **Tiendas** (`/tiendas`): dirección de cada tienda, horario, enlace a Google Maps y su WhatsApp. Sale de los locales del ERP (`local`, tipo `tienda`) más el horario (sección 10).
6. **Cambios y devoluciones** (`/politicas`): el texto de la política, el mismo que el del ticket cuando el contador lo apruebe (`pos.md`, pregunta 13).
7. **Página no encontrada:** con búsqueda y un enlace a WhatsApp.

**Siempre visibles:** botón flotante de WhatsApp en el celular, y en el pie el RUC, la razón social, las tiendas y el enlace a las políticas.

**SEO y compartir:**
- Título y descripción por página; `sitemap.xml` con las fichas publicadas; `robots.txt`.
- Vista previa al compartir (Open Graph): foto de portada, nombre y precio. Es lo que se ve cuando la vendedora pega el enlace en WhatsApp o Instagram.
- Datos estructurados de producto (`schema.org/Product`) con precio en PEN y disponibilidad, para que Google los muestre.

## 8. Mensaje de WhatsApp
- El botón abre `https://wa.me/<número>?text=<mensaje>`, con el mensaje ya escrito. El cliente lo envía desde su propio WhatsApp; la web no envía nada.
- Mensaje (función pura de `core`, con pruebas):

  > Hola, me interesa este producto:
  > Camiseta Dry Fit, talla M, color Azul (CAM014-M-AZU), S/ 59.90.
  > https://<dominio>/p/camiseta-dry-fit-cam014?color=azul
  > ¿Tienen disponible?

- Sin talla o color elegidos (botón general o producto de talla única): el mensaje omite lo que falta.
- **Número:** uno para toda la web, configurable en Empresa (pregunta 2). En la página de tiendas, el de cada tienda si se carga.
- El mensaje no lleva datos del cliente: la web no los conoce.

## 9. Seguridad y datos personales
- La web es de **solo lectura** (ADR 0016): sin login, sin formularios, sin cookies, sin Server Actions que escriban.
- Lo que devuelve `core/catalogo-web` tiene campos fijos y una prueba los verifica: **nunca** costos, cantidades de stock, proveedores, listas por cliente, productos no publicados ni SKUs inactivos.
- PostgreSQL con un usuario de solo lectura para la web (ADR 0016, punto 5).
- CSP con nonce y cabeceras propias, sin scripts de terceros (ADR 0016, punto 8).
- **Ley 29733:** la web no recoge datos personales, así que no necesita formulario de consentimiento. Igual lleva un aviso corto de privacidad en el pie que explica que no se guardan datos y que WhatsApp es un servicio de Meta.
- **Libro de reclamaciones virtual:** confirmar con el contador si es obligatorio desde ya, aunque no se venda en línea (pregunta 10). Si lo es, se resuelve antes de publicar la web en internet.

## 10. Datos (migración nueva)
Cambios al modelo, para la sección 5 de `modelo-datos.md`:
- `producto`: `publicado_web` (booleano, por defecto `false`), `slug` (único, nulo hasta la primera publicación; no cambia después), `destacado_web` (booleano, por defecto `false`; como mucho 8 en `true`, validado en `core`), `publicado_web_en` (para «más recientes»).
- **`producto_foto`** (nueva): `producto_id`, `color_id` (nulo = todos los colores), `clave` (ruta del archivo en el bucket), `ancho`, `alto`, `bytes`, `tipo` (`image/jpeg` | `image/png` | `image/webp`), `orden`, `created_at`, `created_by`. Se borra la fila al borrar la foto (con registro en la auditoría).
- `empresa`: `whatsapp_web` (número en formato internacional, `51` + 9 dígitos, validado), `texto_politica_web` (opcional).
- `local`: `whatsapp` y `horario` (texto), opcionales.
- **Disponibilidad:** no hay tabla nueva. Se lee de `existencia` (resumen del kardex) por SKU, sumando los almacenes que cuentan para la web.
- La migración no toca datos existentes: todo nace en `false` o nulo.
- Si en paralelo avanza el paso 8 con su propia migración, se acuerda el número antes (`CLAUDE.md`, trabajo en paralelo).

## 11. Pruebas
**Unitarias en `core` (TDD, se aprueban antes del código), porque hay precio y stock:**
- Disponibilidad en el límite: 0, 1, 2, 3 unidades; suma de varios almacenes; almacén que no cuenta (tránsito, y el central si la pregunta 3 lo excluye).
- Precio mostrado: un solo precio; varios precios («Desde» con el menor); SKU sin precio base no cuenta; escalas 1, 6 y 12 en el texto de la ficha.
- Publicable: activo, sin foto, sin precio, sin SKU activo; deja de mostrarse al desactivar y vuelve al reactivar.
- Slug: tildes, ñ, signos y espacios dobles; dos productos con el mismo nombre (el código lo hace único); no cambia al renombrar.
- Mensaje de WhatsApp: con talla y color, sin talla, sin color, nombre con `&` y tildes bien codificado en el enlace; número inválido rechazado.
- Destacados: el noveno se rechaza.
- **Campos de `catalogo-web`:** las claves exactas que devuelve cada función; un campo nuevo hace fallar la prueba.

**Integración (PostgreSQL local):** un producto publicado con stock en dos tiendas y en tránsito se lee con la disponibilidad correcta; uno no publicado no sale por ningún camino (listado, búsqueda, ficha por slug).

**Extremo a extremo:**
- ERP: operaciones sube dos fotos, intenta publicar sin precio (lo rechaza), le pone precio y publica; una vendedora no ve los botones ni puede publicar por URL.
- Web: el producto aparece en su categoría y en la búsqueda; en la ficha se elige color (cambian las fotos) y talla (se activa el botón); el enlace de WhatsApp lleva el mensaje correcto; una talla agotada no se puede elegir; un producto despublicado da «no encontrado».
- Web: las cabeceras de seguridad están en todas las páginas y ninguna respuesta pone cookies.

## 12. Entregas
Cada una con su rama y su PR, como el resto (`CLAUDE.md`):
- **A.** Esta spec, la ADR 0016 y el cambio de orden del roadmap.
- **B.** Reglas puras en `core/catalogo-web` con TDD (sección 11).
- **C.** Migración y fotos: tablas, almacenamiento S3 (y su equivalente en local), servicios de `core` para subir, ordenar, borrar y publicar, seed demo con fotos.
- **D1.** ERP: sección «Web» en la ficha del producto (fotos, publicar, destacar) y número de WhatsApp en Empresa.
- **D2.** `apps/shop`: esqueleto, CSP y cabeceras, conexión de solo lectura, tokens de marca y el primer e2e.
- **D3.** Web: pantallas de la sección 7, SEO y WhatsApp.
- **Despliegue:** con el paso 10 (Caddy, dominio, usuario `aspire_shop`).

## 13. Revisión
Preguntas para Andrés (si alguna no se entiende, se explica con un ejemplo):
1. **Dominio:** ¿qué dominio tienen o quieren para la web (por ejemplo `aspire.pe`) y cuál para el ERP (`erp.aspire.pe`)?
2. **WhatsApp:** ¿un solo número para la web o uno por tienda? Propuesta: uno para la web (el que atiende pedidos) y el de cada tienda solo en la página de tiendas.
3. **Qué almacenes cuentan para «Disponible»:** propuesta: **las dos tiendas y el almacén central**; tránsito no. ¿O solo las tiendas, porque lo del central no se puede recoger al momento?
4. **«Últimas unidades»:** propuesta: con 1 o 2 unidades en total. ¿Otro número?
5. **Escalas en la web:** propuesta: mostrar «Desde 6 unidades: S/ 52.00 c/u» en la ficha. ¿O prefieres no mostrar precios por mayor en internet?
6. **Productos agotados:** propuesta: se muestran al final con «Agotado» (el cliente igual puede preguntar si llegará). ¿O se esconden?
7. **Fotos:** ¿quién las tomará y cuántas por color, más o menos? Define si el límite de 12 alcanza. ¿Hay ya fotos del estudio o de proveedores?
8. **Permisos:** propuesta: suben fotos y publican **admin y operaciones**, con el permiso que ya edita productos. ¿La encargada también debería poder subir fotos?
9. **Analítica:** propuesta: ninguna al inicio (sin cookies ni scripts de terceros). Si quieres saber cuántas visitas hay, se puede agregar después una sin cookies, alojada por nosotros. ¿Te sirve así?
10. **Con el contador:** ¿hace falta el libro de reclamaciones virtual en una web que solo muestra productos y deriva a WhatsApp? Y el texto de la política de cambios (el mismo pendiente del ticket).

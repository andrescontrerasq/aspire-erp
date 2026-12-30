# Módulo: inventario (kardex, ajustes, tomas de inventario y transferencias)

**Estado:** aprobado por Andrés el 2026-11-12. La sección 16 (stock mínimo) fue aprobada por Andrés el 2026-12-11.
**Roadmap:** V1, paso 5. **Tablas:** `docs/modelo-datos.md`, sección 7 (con los cambios de la sección 13 de esta spec).

## 1. Objetivo

Saber en todo momento cuántas unidades de cada SKU hay en cada almacén y cuánto valen, sin que nadie pueda tocar un saldo a mano. Todo cambio de stock es un **movimiento de kardex** con su documento de origen: inventario inicial, ajuste, transferencia y, después, compra y venta. Del kardex salen el costo de cada venta (margen real) y la valorización del inventario.

## 2. Alcance

**Entra en V1 (este paso)**

- La función de kardex de `core`: única puerta para mover stock, con costo promedio ponderado por SKU y almacén.
- Inventario inicial de cada almacén.
- Ajustes (merma, dañado, robo, conteo, otro) con aprobación de otra persona.
- **Tomas de inventario:** conteo ciego por zona, escaneando con lector o celular, recuento de diferencias y ajuste aprobado. Tomas completas y cíclicas (una parte del catálogo).
- Transferencias entre almacenes: enviada → en tránsito → recibida, con faltantes resueltos por ajuste.
- Consultas: stock por SKU en todos los almacenes, kardex por SKU, stock en tránsito y valorización.

**No entra**

- Ingresos por compra: paso 6 (usa la misma función de kardex con `ingreso_compra`).
- Salidas por venta e ingresos por devolución: paso 7.
- Guía de remisión electrónica de las transferencias: [`facturacion.md`, sección 13](facturacion.md#13-guía-de-remisión-electrónica-de-las-transferencias-motivo-04) (aprobada el 2026-12-25). Aquí la transferencia deja el hueco para ligarla.
- Stock mínimo y sugerencias de reposición: sección 16 (spec en la Ola 2, construcción en la Ola 6 con la migración 0042). Pedidos de la tienda al central: después.
- Lotes, vencimientos y número de serie.

## 3. Almacenes y stock

- Almacenes del seed: uno por local (dos tiendas y el central) y el de **tránsito** (sin local). Ya existen desde el paso 3.
- `existencia` (almacén, SKU) es el resumen del kardex: cantidad y costo promedio. Solo la escribe la función de kardex, en la misma transacción que el movimiento. `CHECK (cantidad >= 0)`.
- **Cantidades enteras.** El stock nunca queda negativo: una salida mayor al saldo se rechaza con «stock insuficiente» (SKU, almacén, saldo y lo pedido).
- **Costos sin IGV.** En Régimen General el IGV de compra es crédito fiscal, no costo: el kardex guarda valor unitario sin IGV en `numeric(14,6)` y el costo total redondeado a 2.

## 4. Kardex y costo promedio (funciones puras de `core`, con TDD)

- **Ingreso** (inicial, compra, devolución, transferencia, ajuste de ingreso): `nuevo_promedio = (saldo × promedio + cantidad × costo) / (saldo + cantidad)`, con 6 decimales (_half up_).
- **Salida** (venta, transferencia, ajuste de salida): sale al promedio vigente y no lo cambia. `costo_total = cantidad × promedio`, redondeado a 2.
- **Saldo cero:** el promedio se conserva como referencia; el siguiente ingreso lo reemplaza por completo (la fórmula da su propio costo).
- **Costo de un ingreso sin documento de costo** (sobrante de conteo, ajuste de ingreso, devolución): entra al promedio vigente del almacén. Si el SKU nunca tuvo costo en ese almacén, se toma su promedio en otro almacén; si nunca tuvo costo en ninguno, la línea pide costo.
- **Transferencia:** sale del origen a su promedio y entra a tránsito y al destino a ese mismo costo. El promedio del destino se recalcula con la fórmula de ingreso.
- Cada movimiento guarda el saldo y el promedio resultantes (foto para reconstruir cualquier fecha). El orden es `fecha` y luego `id` (`uuidv7`).
- **Concurrencia:** el servicio bloquea las filas de `existencia` con `SELECT … FOR UPDATE`, siempre en orden de `sku_id`, para que dos documentos simultáneos no crucen bloqueos ni vendan dos veces la última unidad.

## 5. Inventario inicial

Se carga una vez por almacén, antes de empezar a vender ahí.

- **Cantidades:** con una **toma de inventario inicial** (sección 7): se cuenta físicamente escaneando, así los datos del día 1 son reales y no los de una hoja vieja.
- **Costos:** una pantalla lista los productos contados y pide el **costo unitario sin IGV por producto** (vale para todas sus tallas y colores), con opción a corregirlo por SKU (hay tallas que se compraron a otro costo, por ejemplo en una promoción del mayorista). También se puede subir en Excel (una fila por producto o por SKU), con la misma librería de la carga del catálogo.
- **Costos por Excel** (agregado al implementar; aprobado por Andrés el 2026-11-28):
  - La pantalla de costos ofrece **«Descargar plantilla»**: una hoja con los productos y SKUs contados en esa toma y los costos que ya tengan. Columnas: `Código de producto`, `Código de SKU`, `Descripción`, `Unidades`, `Costo sin IGV`, `Estimado`. Las columnas de descripción y unidades son solo de guía: se ignoran al subir.
  - Una fila **sin código de SKU** es el costo del producto (vale para todas sus tallas y colores). Una fila **con código de SKU** corrige ese SKU; si además trae el código de producto, debe ser el de ese SKU.
  - Una fila sin costo ni «Estimado» se salta (así se puede dejar la plantilla a medias). «Estimado» acepta `sí`, `si`, `no` o vacío.
  - El costo se lee como en el catálogo (`30.50`, `30,50` y `S/ 30.50`), debe ser mayor que cero y se redondea a 6 decimales, igual que en la pantalla (un costo calculado en Excel como `=35.40/1.18` no se rechaza).
  - **Todo o nada:** si alguna fila tiene un error (código que no está en la toma, fila repetida, costo inválido), no se aplica ninguna y se listan los errores por fila.
  - Subir el Excel **llena los campos de la pantalla sin guardar**: se revisa y se guarda con «Guardar costos». Lo que no viene en el archivo queda como estaba. Mismos límites del archivo que la carga del catálogo (1 MB, 2 000 filas, revisión del zip) y mismo permiso que la pantalla (`costos.ver`), verificado antes de abrir el archivo.
- **Costo desconocido:** sin costo no se puede calcular el margen, así que ninguna línea entra al kardex sin costo. Si no se sabe, se pone un **costo estimado** (por ejemplo, lo que cobra hoy el mayorista) y la línea queda marcada como `estimado`. Un reporte lista los SKUs que aún tienen costo estimado; ese costo no se corrige a mano: se diluye con las compras siguientes por el promedio ponderado.
- Al cerrar se genera un ajuste de motivo `inventario_inicial` (con costo en cada línea) que aprueba otra persona; recién ahí entra al kardex como `inventario_inicial`.
- Un SKU con movimientos en ese almacén ya no admite inventario inicial ahí: lo que aparezca después es un ajuste de conteo.

## 6. Ajustes

- Motivos: `conteo` (sale de una toma), `merma`, `dañado`, `robo`, `diferencia_transferencia` (lo genera una transferencia), `inventario_inicial` (lo genera la toma inicial) y `otro` (con observación obligatoria).
- Estados: `borrador` → `aprobado` o `rechazado`. El kardex se mueve **solo al aprobar**, con la cantidad del sistema leída en ese momento.
- Para merma, dañado, robo y otro se ingresa la cantidad que sale o entra por SKU (escaneando o buscando) y una observación.
- **Separación de funciones:** lo crea quien tiene `inventario.ajustar` (encargada en su tienda, operaciones, admin) y lo aprueba `admin` u `operaciones`, **nunca quien lo creó**. Lo verifica `core`.
- Al aprobar se muestra el efecto en unidades y, a quien tiene `costos.ver`, en soles.
- Auditoría: crear, aprobar y rechazar.

## 7. Tomas de inventario (conteo ciego)

**Para qué:** contar sin ver lo que dice el sistema (así no se «cuadra» a ojo), con un recuento solo de lo que no coincide.

**Recorrido**

1. **Abrir la toma:** almacén, tipo (`inicial`, `completa` o `ciclica`) y, en la cíclica, el alcance (categorías o marcas). Se crean las **zonas** (por ejemplo «Pared fútbol», «Vitrina», «Trastienda»).
2. **Contar por zona:** quien cuenta abre una zona en la laptop o en el celular y escanea. Cada lectura suma 1; también puede escribir la cantidad (por ejemplo, una caja cerrada de 12). Ve lo que lleva contado en la zona, **nunca el stock del sistema**. Puede borrar su última lectura. Al terminar, marca la zona como contada.
3. **Cerrar el conteo:** cuando todas las zonas están contadas, el sistema compara con el stock. Un SKU del alcance que **no se escaneó en ninguna zona cuenta como 0**. Los SKUs con diferencia pasan a **recuento**.
4. **Recuento:** se cuentan de nuevo solo esos SKUs, también a ciegas y de preferencia por otra persona. **Manda el recuento.**
5. **Cerrar la toma:** genera un ajuste `conteo` en borrador con las diferencias (o `inventario_inicial` con todo lo contado en la toma inicial). Lo aprueba admin u operaciones (sección 6).

**Ventas durante la toma**

- La toma **completa** se hace con la tienda cerrada (antes de abrir o después de cerrar).
- La **cíclica** puede hacerse con la tienda abierta. Si un SKU del alcance tuvo movimientos entre la apertura de la toma y su cierre, el sistema no adivina: lo manda a recuento al final, y la cantidad del sistema se toma al aprobar el ajuste.
- Un almacén tiene a lo más **una toma abierta** a la vez.

**Escaneo**

- **Lector** USB o Bluetooth: escribe el código como un teclado, sin instalar nada.
- **Cámara del celular, en Android y en iPhone.** Android (Chrome) trae la API `BarcodeDetector`; Safari en iPhone no. Por eso hace falta una librería que lea códigos con la cámara en los dos:
  - Candidata: **`barcode-detector`**, que da la misma API `BarcodeDetector` en todos los navegadores (por dentro usa ZXing compilado a WebAssembly) y usa la nativa donde existe. Descartadas por ahora: `html5-qrcode` (sin mantenimiento activo) y `@zxing/browser` (más código propio para manejar la cámara).
  - Toca la **CSP** (ADR 0007): WebAssembly necesita `'wasm-unsafe-eval'`, y el archivo `.wasm` se sirve desde el propio ERP, nunca desde un CDN. Se decide y se documenta en una ADR nueva en la entrega C3, con la versión revisada en ese momento.
  - La cámara solo funciona con HTTPS: en producción lo da Caddy; para probar con el celular en local hace falta un túnel o un certificado local.
- Código desconocido o de un SKU fuera del alcance: pitido y aviso en pantalla; no se suma.
- La pantalla de conteo es para celular: botones grandes, la última lectura bien visible y sonido distinto para acierto y error.

## 8. Transferencias

- Estados: `borrador` → `enviada` → `recibida` o `recibida_con_diferencias`; `anulada` solo antes de enviar.
- **Crear y enviar** (`transferencias.gestionar`): origen, destino y líneas (escaneando o buscando). Al enviar se verifica el stock del origen y en una sola transacción sale del origen y entra a **tránsito**.
- **Recibir** (`transferencias.recibir`, en el local de destino, **nunca quien la envió**): se escanea lo que llega, **sin ver la cantidad enviada** (recepción ciega). Al confirmar, sale de tránsito y entra al destino por lo recibido.
- **Faltante:** lo que no llegó queda en tránsito y se genera un ajuste `diferencia_transferencia` en borrador; al aprobarlo sale de tránsito. Mientras tanto se ve como «faltante por resolver».
- **Sobrante** (llegó más de lo enviado o un SKU que no venía): no entra por la transferencia; se avisa y se registra con un ajuste aparte en el destino, para que alguien lo revise.
- La encargada envía desde su tienda y recibe en su tienda; operaciones y admin, en cualquier almacén.
- Se imprime una **hoja de transferencia** (A4, con número, origen, destino, líneas y firmas). La guía de remisión electrónica (motivo `04`, entre establecimientos de la misma empresa) se especifica en [`facturacion.md`, sección 13](facturacion.md#13-guía-de-remisión-electrónica-de-las-transferencias-motivo-04), **aprobada el 2026-12-25**. Cuando se active será obligatoria para enviar: se emite con la transferencia en borrador y «Enviar» espera a que SUNAT la acepte. La recepción, los faltantes y los sobrantes no cambian.

## 9. Consultas

- **Stock por SKU:** cantidad en cada almacén y en tránsito. La vendedora ve las otras tiendas, solo cantidades.
- **Kardex de un SKU** en un almacén y rango de fechas: movimientos, documento de origen y saldos. Costos y valores solo con `costos.ver`.
- **Valorización** por almacén a una fecha (cantidad × promedio de la foto del kardex): solo `costos.ver`.
- **Transferencias en tránsito** y **faltantes por resolver**.
- **Ajustes y tomas** con su estado y quién los creó y aprobó.

## 10. Permisos (matriz aprobada en `acceso.md`, sin cambios)

| Acción                                           | Quién                                                        |
| ------------------------------------------------ | ------------------------------------------------------------ |
| Ver stock (cantidades)                           | admin, operaciones, encargada, vendedora (todas las tiendas) |
| Contar en una toma                               | admin, operaciones; encargada y vendedora en su tienda       |
| Abrir y cerrar tomas, crear ajustes              | admin, operaciones; encargada en su tienda                   |
| Aprobar ajustes (distinto de quien lo creó)      | admin, operaciones                                           |
| Crear y enviar transferencias                    | admin, operaciones; encargada desde su tienda                |
| Recibir transferencias (distinto de quien envió) | admin, operaciones; encargada en su tienda                   |
| Ver costos, kardex valorizado y valorización     | admin, operaciones                                           |

El contador no ve stock ni costos por SKU.

## 11. Pantallas

1. **Stock:** búsqueda por nombre o código; stock por almacén y en tránsito.
2. **Kardex:** por SKU y almacén, con filtro de fechas.
3. **Ajustes:** lista, nuevo ajuste, aprobar o rechazar.
4. **Tomas de inventario:** abrir, zonas y avance, cierre, recuento y resultado.
5. **Contar (celular):** escaneo por zona.
6. **Costos del inventario inicial:** costo por producto o SKU, o por Excel.
7. **Transferencias:** lista, nueva, enviar, recibir e imprimir la hoja.
8. **Valorización:** por almacén y fecha.

## 12. Pruebas

**Unitarias (TDD, se aprueban antes del código):**

- Costo promedio tras varios ingresos a distinto costo y salidas intercaladas; resultados con 6 decimales y totales con 2.
- Salida mayor al saldo (stock insuficiente) y salida del saldo exacto.
- Saldo en cero y nuevo ingreso a otro costo.
- Ingreso sin costo: promedio del almacén, de otro almacén, o se exige costo.
- Transferencia: costo de salida, tránsito y promedio del destino; recepción completa, con faltante y con sobrante.
- Ajuste: aprobado por quien lo creó (rechazado), diferencia positiva y negativa, cantidad del sistema leída al aprobar.
- Toma: SKU no escaneado = 0, el recuento manda, SKU con movimientos durante una cíclica va a recuento, código fuera del alcance, segunda toma abierta en el mismo almacén.
- Inventario inicial: SKU sin costo (no se aprueba), costo estimado marcado, costo por producto con corrección por SKU, SKU con movimientos previos.

**Integración (contra PostgreSQL):**

- `existencia` siempre coincide con la suma del kardex.
- Dos salidas simultáneas de la última unidad: una pasa y la otra recibe «stock insuficiente».
- El kardex rechaza `UPDATE` y `DELETE`.

**Extremo a extremo:**

- Toma inicial con dos zonas, costos por producto, aprobación y stock visible.
- Transferencia con faltante: envío, recepción ciega y ajuste aprobado.
- Toma cíclica con recuento.
- Una vendedora ve el stock de la otra tienda pero no puede ajustar ni por URL.

## 13. Cambios al modelo de datos

Requieren aprobación (nueva versión de `docs/modelo-datos.md` y migración nueva):

- **Nuevas:** `toma_inventario` (número `TI-…`, almacén, tipo, alcance, estado `abierta` → `en_recuento` → `cerrada` | `anulada`, `ajuste_id`), `toma_zona` (nombre, estado, contada por), `toma_lectura` (zona, SKU, cantidad, ronda `conteo` | `recuento`, quién y cuándo; solo se inserta, salvo borrar la última lectura propia antes de cerrar la zona) y `toma_resultado` (SKU, cantidad del sistema, conteo, recuento, final).
- **`ajuste_inventario`:** estado `rechazado`, `aprobado_en`, `toma_id` y `transferencia_id` (opcionales).
- **`ajuste_linea`:** `costo_estimado` (booleano, solo en inventario inicial).
- **`transferencia`:** `guia_remision_id` (nulo hasta que exista la guía: [`facturacion.md`, sección 13](facturacion.md#13-guía-de-remisión-electrónica-de-las-transferencias-motivo-04)).
- **Números legibles:** `AJ-000001`, `TR-000001`, `TI-000001`.

## 14. Entregas

- **A:** reglas puras en `core` (kardex, costo promedio, ajustes, transferencias, tomas), con TDD.
- **B:** migración 0006, servicio de kardex con bloqueo, pruebas de integración y seed demo con stock.
- **C1:** stock, kardex y valorización. **C2:** ajustes. **C3:** tomas, conteo en celular e inventario inicial. **C4:** transferencias.

## 15. Revisión

Respuestas de Andrés (2026-11-12):

1. Inventario inicial: **se cuenta físicamente** con una toma inicial (sección 5).
2. Costos iniciales: **se conoce el costo sin IGV de algunos productos**, y hay tallas con costo distinto, sobre todo por promociones del mayorista. Se aplica costo por producto con corrección por SKU (sección 5). Para los que no tienen costo se usa un **costo estimado marcado** (sección 5): **aprobado**.
3. Celulares: **Android y iPhone**. Hace falta una librería para leer con la cámara en iPhone, y eso toca la CSP (sección 7, ADR nueva en C3).
4. Toma completa: **se hace con la tienda cerrada** (sección 7).
5. Faltante en transferencia: **queda «por resolver» hasta que se apruebe el ajuste** (sección 8).
6. Fotos de producto: Andrés quiere irlas trabajando. Van **fuera de este paso**, como una entrega aparte del catálogo con su propia sección en `catalogo.md`, que se aprueba antes de programarla.

Spec completa, con los cambios al modelo de la sección 13: **aprobada** (2026-11-12).

## 16. Stock mínimo y reposición (aprobada el 2026-12-11)

**Roadmap:** spec en la Ola 2 (entrega 2.5 de `docs/roadmap-maestro.md`); se construye en la Ola 6 (entrega 6.1, migración **0042**). Spec y casos de 16.9 aprobados por Andrés el 2026-12-11 (sección 16.11); se programa en la Ola 6.

### 16.1 Qué registra y qué decisión ayuda a tomar (ADR 0018)

- **Registra** cuántas unidades de cada SKU deben quedar, como mínimo, en cada almacén (y, si se quiere, hasta cuántas reponer). Es el único dato nuevo: el stock, las reservas, lo que viene en camino y la última compra ya están en el kardex, en los pedidos y en compras.
- **Decisiones que ayuda a tomar:**
  1. **Qué reponer:** qué SKU están por debajo de lo que cada tienda necesita para no perder una venta (la talla 5 de la pelota que se acabó en una tienda).
  2. **Qué transferir:** si otro almacén tiene de sobra, mover antes de comprar. No se inmoviliza dinero nuevo y la mercadería llega en el día (las tiendas están cerca, `negocio.md`).
  3. **Qué comprar y a quién:** lo que ningún almacén puede cubrir, agrupado por el proveedor de la última compra, con la cantidad sugerida y el último costo como referencia.
- La sugerencia **nunca mueve stock ni crea documentos sola**: arma un borrador de transferencia o de orden de compra que una persona revisa, cambia y envía por el flujo de siempre (sección 8 y `compras.md`, con su liberación por monto).
- Se conecta con Análisis: el «stock parado» dice qué sobra; esto dice qué falta. La lectura de quiebres de `analisis.md` (sección 2, «No entra») usará esta misma definición.

### 16.2 Definiciones (una sola, en `core/inventario`, funciones puras con TDD)

- **Mínimo:** entero mayor que 0, por SKU y almacén. Es el **punto de pedido**: cuando lo disponible queda por debajo, hay que reponer.
- **Máximo** (opcional): entero mayor o igual al mínimo. Es hasta dónde se repone.
- **Objetivo** = máximo si existe; si no, **2 × mínimo** (aprobado, 16.11 punto 2).
- **Disponible** = existencia del kardex − reservas activas de ese SKU en ese almacén (`disponibleDeSku` de `core/pedidos`: una reserva vencida ya no cuenta) − lo apartado por guías de remisión vivas (`facturacion.md` 13.5, desde 2026-12-25). Es lo que hoy ve el POS.
- **En camino** hacia el almacén = unidades en **transferencias enviadas** con ese destino que aún no se reciben + unidades **pendientes de recibir en órdenes de compra** `emitida` o `recibida_parcial` con ese almacén de destino (aprobado, 16.11 punto 6). Se leen con funciones públicas de transferencias y de `compras`, sin tocar sus tablas.
- **Bajo mínimo:** `disponible < mínimo`. Justo en el mínimo **no** alerta.
- **Faltante** = `max(0, objetivo − disponible − en camino)`. Un SKU puede estar bajo mínimo con faltante 0: lo que viene en camino ya lo cubre. Se muestra como «bajo mínimo, en camino» y no se sugiere nada.
- **Sobrante de un almacén donante** = `max(0, disponible − mínimo del donante)`; si el donante no tiene mínimo, su mínimo cuenta como 0: el donante se queda con su mínimo (aprobado, 16.11 punto 3). El almacén de tránsito nunca dona ni tiene mínimo.
- **SKU sin mínimo** en un almacén: no alerta ni recibe sugerencia ahí. Sí puede donar (todo su disponible).
- **SKU inactivo:** no alerta aunque tenga mínimo; el mínimo se conserva por si se reactiva.

### 16.3 Sugerencia de reposición (función pura)

Entrada: por SKU, el mínimo, máximo, disponible y en camino de cada almacén, y la última compra del SKU (proveedor y costo sin IGV), si existe. Salida: líneas de transferencia y de compra. Para cada SKU:

1. Se listan los almacenes con faltante > 0 y se ordenan del **más necesitado** al menos: menor cobertura (`disponible ÷ mínimo`); con empate, mayor faltante; con empate, el central primero y luego por nombre (para que el resultado sea siempre el mismo). Cuando el sobrante no alcanza para todos, recibe primero el más vacío respecto de su mínimo (aprobado, 16.11 punto 5).
2. **Transferir antes de comprar.** Para cada almacén con faltante, se toma del sobrante de los otros almacenes: **primero el central**, luego la tienda con más sobrante (la misma preferencia que el origen de un pedido web, `tienda.md` sección 5). Cada donante da como máximo su sobrante; el sobrante que da a uno ya no lo tiene para el siguiente.
3. **El central no se repone desde las tiendas:** si el central está bajo su mínimo, su faltante va directo a compra (aprobado, 16.11 punto 4).
4. **Comprar** lo que quede, con destino el almacén al que le falta (aprobado, 16.11 punto 4): proveedor y costo de la **última compra recibida** de ese SKU (cualquier almacén). Las líneas de compra se agrupan por proveedor, para que salga una orden por proveedor. Un SKU nunca comprado sale como «comprar — sin proveedor» y la persona elige.
5. Cantidades enteras. No se redondea a cajas ni docenas en esta entrega (aprobado, 16.11 punto 7).

La sugerencia se calcula al abrir la pantalla con los datos de ese momento; no se guarda. Lo que sí queda es el documento que la persona crea con ella.

### 16.4 Quién lo define y cómo se carga

- **Permiso nuevo `stock_minimo.gestionar`:** `admin` y `operaciones` en todos los almacenes; la encargada no los define (aprobado, 16.11 punto 1). Lo verifica el servidor.
- **Pantalla «Stock mínimo»** (Inventario): se busca un producto y se ve una grilla **tallas/colores × almacenes** con mínimo y máximo por celda; «aplicar a todas las tallas» copia un valor a la fila del producto. Dejar el mínimo vacío borra el mínimo de esa celda.
- **Excel** (misma librería y límites que la carga del catálogo: 1 MB, 2 000 filas, revisión del zip; permiso verificado antes de abrir el archivo):
  - «Descargar plantilla» con una fila por SKU activo y almacén elegido, y los valores actuales. Columnas: `Código de SKU`, `Descripción` (guía, se ignora), `Almacén` (código del local), `Mínimo`, `Máximo`. El código del local se lee como su almacén normal, aunque el local tenga también el de personalización (que no lleva mínimo; corrección del 2026-12-18, aprobada por Andrés).
  - `Mínimo` vacío = sin cambio; `0` = quitar el mínimo (y el máximo). `Máximo` vacío = sin máximo.
  - **Todo o nada:** un SKU o almacén desconocido, el almacén de tránsito, una fila repetida, un número no entero o negativo, o un máximo menor que el mínimo rechazan el archivo con los errores por fila. Subir llena la pantalla sin guardar; se revisa y se guarda.
- **Auditoría:** cada alta, cambio y baja de un mínimo (antes y después, quién y cuándo), como el resto de cambios de stock y precios.

### 16.5 Alerta: dónde se ve y quién la ve

- **Pantalla «Reposición»** (Inventario), con permiso `reportes.stock` (ya existe: admin, operaciones, compras, gerente en todos; encargada solo su tienda):
  - Lista de SKU bajo mínimo por almacén: producto, talla, color, disponible, reservado, en camino, mínimo, objetivo y faltante. Marca «agotado» si el disponible es 0 y «en camino» si el faltante es 0.
  - La sugerencia de la sección 16.3 con dos botones: **«Crear transferencia»** (borrador con origen, destino y líneas; necesita `transferencias.gestionar`) y **«Crear orden de compra»** (un borrador por proveedor; necesita `compras.gestionar`). El costo de referencia solo se ve con `costos.ver`.
  - Filtro **«Sin mínimo con ventas»**: SKU que vendieron en los últimos 90 días en ese almacén y no tienen mínimo. Ayuda a decidir dónde falta definirlo.
  - Exportación a Excel con los mismos filtros y números.
- **Pantalla «Stock»** (sección 9): una marca «bajo mínimo» junto a la cantidad del almacén. La ve quien ya ve el stock, sin costos.
- **Contador en el inicio** («N SKU bajo mínimo») cuando exista el inicio por rol (`analisis.md`, «No entra»). Sin aviso por correo en esta entrega (aprobado, 16.11 punto 8). Los cambios de temporada se hacen subiendo un Excel nuevo (punto 9).
- El `contador` no ve esto (no ve stock por SKU). La `vendedora` solo ve la marca en «Stock».

### 16.6 Borrador de la tabla (migración 0042; no se escribe ahora)

```
stock_minimo
  id           uuid PK (uuidv7)
  almacen_id   uuid NOT NULL FK almacen
  sku_id       uuid NOT NULL FK sku
  minimo       integer NOT NULL CHECK (minimo > 0)
  maximo       integer NULL     CHECK (maximo IS NULL OR maximo >= minimo)
  created_at, updated_at timestamptz NOT NULL
  created_by, updated_by FK usuario
  UNIQUE (almacen_id, sku_id)
  INDEX (sku_id)
```

- Quitar un mínimo borra la fila (queda en la auditoría). No es un saldo ni un documento: es un parámetro, así que se edita.
- Que el almacén no sea el de tránsito lo verifica `core` (un `CHECK` no puede mirar otra tabla); se puede añadir un trigger si se ve necesario al revisar la migración.
- `aspire_app` lee y escribe; `aspire_analytics` lo lee en la vista del esquema `analytics` cuando haga falta.
- El permiso `stock_minimo.gestionar` vive en la matriz de `core/acceso` (sin tabla) y se agrega a `acceso.md`.

### 16.7 Pantallas y entregas (Ola 6)

- **6.1a** (Opus): reglas puras de 16.2 y 16.3 con TDD sobre los casos aprobados de 16.9; migración 0042; servicio de lectura y de guardado con integración. **6.1b** (Sonnet): pantallas «Stock mínimo» (con Excel) y «Reposición», marca en «Stock» y e2e. Revisión manual: permisos (permiso nuevo) y costos en la sugerencia.

### 16.8 Pruebas que siempre se cubren

Unitarias (TDD), las de 16.9. Integración: el disponible y el en camino coinciden con el kardex, las reservas, las transferencias y las órdenes; una vendedora y un contador no guardan mínimos ni por la acción del servidor. E2e: definir un mínimo, ver la alerta tras una venta y crear la transferencia sugerida.

### 16.9 Casos de prueba (aprobados el 2026-12-11)

Salvo que se diga otra cosa: SKU «Pelota fútbol talla 5», **Tienda 1** con mínimo 5 y máximo 10 (objetivo 10), nada en camino, sin reservas, el **central sin mínimo**, la **Tienda 2 sin mínimo** y con 0 unidades, y última compra al proveedor «Mayorista A» a S/ 25.000000 sin IGV.

| #   | Caso                        | Entrada                                                                                                                                                              | Resultado esperado                                                                                                                    |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Justo en el mínimo          | Tienda 1: existencia 5                                                                                                                                               | No está bajo mínimo. Sin sugerencia.                                                                                                  |
| 2   | Una unidad debajo           | Tienda 1: existencia 4; central 0                                                                                                                                    | Bajo mínimo. Faltante 10 − 4 = 6. Comprar 6 a «Mayorista A» (ref. S/ 25.000000).                                                      |
| 3   | Con reserva activa          | Tienda 1: existencia 6, reserva activa de 2                                                                                                                          | Disponible 4: bajo mínimo. Faltante 6.                                                                                                |
| 4   | Con reserva vencida         | Tienda 1: existencia 6, reserva de 2 con `vence_en` pasado (estado aún `activa`)                                                                                     | Disponible 6: no está bajo mínimo.                                                                                                    |
| 5   | En tránsito que cubre       | Tienda 1: existencia 3; transferencia enviada central → Tienda 1 con 7, sin recibir                                                                                  | Bajo mínimo (3 < 5), faltante 10 − 3 − 7 = 0: «en camino», sin sugerencia.                                                            |
| 6   | En tránsito que no cubre    | Tienda 1: existencia 3; en camino 4                                                                                                                                  | Bajo mínimo. Faltante 3. Comprar 3.                                                                                                   |
| 7   | Orden de compra pendiente   | Tienda 1: existencia 2; OC `emitida` a Tienda 1 con 10, recibidas 6                                                                                                  | En camino 4. Faltante 10 − 2 − 4 = 4.                                                                                                 |
| 8   | Transferir antes de comprar | Tienda 1: existencia 2 (faltante 8); central disponible 6                                                                                                            | Transferir 6 central → Tienda 1; comprar 2 a «Mayorista A».                                                                           |
| 9   | Donante con mínimo          | Caso 8, pero el central tiene mínimo 4                                                                                                                               | El central dona 6 − 4 = 2. Transferir 2; comprar 6.                                                                                   |
| 10  | Donante con reservas        | Caso 8, pero el central tiene 6 en existencia y 6 reservadas                                                                                                         | Disponible del central 0: no dona. Comprar 8.                                                                                         |
| 11  | Tienda donante              | Tienda 1: existencia 2 (faltante 8); central 0; Tienda 2 con mínimo 5 y disponible 9                                                                                 | Tienda 2 dona 4. Transferir 4 Tienda 2 → Tienda 1; comprar 4.                                                                         |
| 12  | Central primero             | Caso 11, y además el central tiene disponible 5                                                                                                                      | Transferir 5 central → Tienda 1 y 3 Tienda 2 → Tienda 1; comprar 0.                                                                   |
| 13  | Dos tiendas, poco sobrante  | Tienda 1: mínimo 5, máximo 8, disponible 4 (faltante 4, cobertura 0,8). Tienda 2: mínimo 5, máximo 8, disponible 1 (faltante 7, cobertura 0,2). Central disponible 5 | Tienda 2 primero: 5 del central. Tienda 1: 0 transferido. Comprar 2 para Tienda 2 y 4 para Tienda 1 (una sola orden a «Mayorista A»). |
| 14  | SKU sin mínimo              | Tienda 2 (sin mínimo): existencia 0, vendió 3 en los últimos 90 días                                                                                                 | Sin alerta ni sugerencia en Tienda 2. Aparece en «Sin mínimo con ventas».                                                             |
| 15  | Sin máximo                  | Tienda 1: mínimo 5, sin máximo, existencia 4                                                                                                                         | Objetivo 2 × 5 = 10. Faltante 6.                                                                                                      |
| 16  | Nunca comprado              | Caso 2, pero el SKU no tiene compras                                                                                                                                 | Comprar 6 «sin proveedor».                                                                                                            |
| 17  | Central bajo mínimo         | Central: mínimo 10, sin máximo, disponible 3; Tienda 1 con disponible 9                                                                                              | Las tiendas no reponen al central: comprar 17 para el central.                                                                        |
| 18  | Agotado                     | Tienda 1: existencia 0                                                                                                                                               | Bajo mínimo y «agotado». Faltante 10.                                                                                                 |
| 19  | SKU inactivo                | Tienda 1: existencia 0, SKU desactivado                                                                                                                              | Sin alerta.                                                                                                                           |
| 20  | Validación                  | Mínimo 0, −1 o 2,5; máximo 4 con mínimo 5; mínimo en el almacén de tránsito                                                                                          | Rechazados con error de negocio (en pantalla y por fila en el Excel).                                                                 |

### 16.10 Preguntas para Andrés (respondidas en 16.11)

1. **¿Quién define los mínimos?** Propuesta: solo `admin` y `operaciones`. Ejemplo: tu mamá ve que en la Tienda 1 la pelota talla 5 se acaba cada sábado y quiere subir el mínimo de 5 a 8. ¿Lo cambia ella en su tienda, o se lo pide a tu hermano?
2. **Sin máximo, ¿hasta dónde se repone?** Propuesta: hasta el doble del mínimo. Ejemplo: mínimo 5 y quedan 4. ¿Se sugiere llevar 6 (hasta 10) o solo 1 (hasta 5, que vuelve a alertar con la siguiente venta)?
3. **¿Con cuánto se queda el que dona?** Propuesta: con su mínimo. Ejemplo: la Tienda 2 tiene 9 tobilleras M con mínimo 5 y la Tienda 1 está en 2. ¿Se sugiere mover 4 (la Tienda 2 queda justo en su mínimo) o solo lo que pase de su máximo (si su máximo es 8, solo 1)?
4. **Compras y el central.** Propuesta: la orden sugerida llega al almacén que falta, y el central se repone solo comprando. Ejemplo: falta en la Tienda 1 y no hay en ningún lado. ¿La orden se hace con destino Tienda 1, o todo se compra al central y luego se transfiere?
5. **Sobrante que no alcanza para las dos tiendas.** Propuesta: primero la que está más vacía respecto de su mínimo. Ejemplo: el central tiene 5 pelotas; la Tienda 1 tiene 4 de mínimo 5 y la Tienda 2 tiene 1 de mínimo 5. ¿Las 5 van a la Tienda 2, o se reparte (3 y 2)?
6. **¿Lo pedido al proveedor cuenta como «en camino»?** Propuesta: sí, las órdenes emitidas y pendientes de recibir. Ejemplo: ya se pidieron 10 rodilleras al mayorista y llegan el lunes. ¿La pantalla deja de sugerir comprarlas, o las sigue sugiriendo hasta que lleguen?
7. **Compras por caja o docena.** Propuesta: fuera de esta entrega (cantidad exacta). Ejemplo: faltan 5 pelotas y el mayorista solo vende cajas de 12. ¿Hace falta que el ERP sugiera 12, o lo ajusta a mano quien arma la orden?
8. **Aviso por correo.** Propuesta: no en esta entrega; la pantalla basta. Ejemplo: cada mañana a las 8 un correo a tu hermano con «7 SKU bajo mínimo en la Tienda 1». ¿Lo quieres (con el envío de la Ola 3 ya hecho)?
9. **Temporadas.** Propuesta: los mínimos se cambian a mano o por Excel cuando cambia la temporada. Ejemplo: en verano las pelotas de playa necesitan mínimo 10 y en invierno 2. ¿Basta con subir un Excel nuevo al cambiar de temporada?

### 16.11 Revisión

Respuesta de Andrés (2026-12-11): «Apruebo todo». Quedan aprobados los **20 casos de 16.9** y las propuestas de 16.10 tal como están:

1. **Quién define los mínimos:** solo `admin` y `operaciones` (permiso `stock_minimo.gestionar`). La encargada no los define.
2. **Sin máximo:** el objetivo es **2 × mínimo**.
3. **Donante:** se queda con **su mínimo** (sin mínimo, puede dar todo su disponible).
4. **Compras y el central:** la orden sugerida llega **al almacén al que le falta**; el central se repone **solo comprando**.
5. **Sobrante que no alcanza:** recibe primero **el más vacío respecto de su mínimo** (menor cobertura).
6. **En camino:** las órdenes de compra **emitidas o pendientes de recibir** cuentan como en camino, igual que las transferencias enviadas.
7. **Cajas o docenas:** **no** en esta entrega; cantidad exacta.
8. **Correo:** **no** en esta entrega; basta la pantalla.
9. **Temporadas:** los mínimos se cambian **por Excel** (o a mano) al cambiar de temporada.

Spec de la sección 16 con sus casos: **aprobada** (2026-12-11). Migración: **0042** (renumerada desde 0039 y 0040 el 2026-12-11, y desde 0041 el 2026-12-12: la 0041 son los ajustes del pago web, `pago-web.md` sección 11).

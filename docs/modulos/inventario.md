# Módulo: inventario (kardex, ajustes, tomas de inventario y transferencias)

**Estado:** borrador para revisión de Andrés (2026-11-12).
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
- Guía de remisión electrónica de las transferencias: paso 8 (aquí la transferencia deja el hueco para ligarla).
- Stock mínimo, sugerencias de reposición y pedidos de la tienda al central: con el dashboard (paso 9) o después.
- Lotes, vencimientos y número de serie.

## 3. Almacenes y stock
- Almacenes del seed: uno por local (dos tiendas y el central) y el de **tránsito** (sin local). Ya existen desde el paso 3.
- `existencia` (almacén, SKU) es el resumen del kardex: cantidad y costo promedio. Solo la escribe la función de kardex, en la misma transacción que el movimiento. `CHECK (cantidad >= 0)`.
- **Cantidades enteras.** El stock nunca queda negativo: una salida mayor al saldo se rechaza con «stock insuficiente» (SKU, almacén, saldo y lo pedido).
- **Costos sin IGV.** En Régimen General el IGV de compra es crédito fiscal, no costo: el kardex guarda valor unitario sin IGV en `numeric(14,6)` y el costo total redondeado a 2.

## 4. Kardex y costo promedio (funciones puras de `core`, con TDD)
- **Ingreso** (inicial, compra, devolución, transferencia, ajuste de ingreso): `nuevo_promedio = (saldo × promedio + cantidad × costo) / (saldo + cantidad)`, con 6 decimales (*half up*).
- **Salida** (venta, transferencia, ajuste de salida): sale al promedio vigente y no lo cambia. `costo_total = cantidad × promedio`, redondeado a 2.
- **Saldo cero:** el promedio se conserva como referencia; el siguiente ingreso lo reemplaza por completo (la fórmula da su propio costo).
- **Costo de un ingreso sin documento de costo** (sobrante de conteo, ajuste de ingreso, devolución): entra al promedio vigente del almacén. Si el SKU nunca tuvo costo en ese almacén, se toma su promedio en otro almacén; si nunca tuvo costo en ninguno, la línea pide costo.
- **Transferencia:** sale del origen a su promedio y entra a tránsito y al destino a ese mismo costo. El promedio del destino se recalcula con la fórmula de ingreso.
- Cada movimiento guarda el saldo y el promedio resultantes (foto para reconstruir cualquier fecha). El orden es `fecha` y luego `id` (`uuidv7`).
- **Concurrencia:** el servicio bloquea las filas de `existencia` con `SELECT … FOR UPDATE`, siempre en orden de `sku_id`, para que dos documentos simultáneos no crucen bloqueos ni vendan dos veces la última unidad.

## 5. Inventario inicial
Se carga una vez por almacén, antes de empezar a vender ahí.
- **Cantidades:** con una **toma de inventario inicial** (sección 7): se cuenta físicamente escaneando, así los datos del día 1 son reales y no los de una hoja vieja.
- **Costos:** una pantalla lista los productos contados y pide el **costo unitario sin IGV por producto** (vale para todas sus tallas y colores), con opción a corregirlo por SKU. También se puede subir en Excel (una fila por producto o por SKU), con la misma librería de la carga del catálogo.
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
- **Cámara del celular:** con la API `BarcodeDetector` del navegador (Chrome en Android), sin dependencia nueva. Si hace falta en iPhone, se evalúa una librería aparte.
- Código desconocido o de un SKU fuera del alcance: pitido y aviso en pantalla; no se suma.
- La pantalla de conteo es para celular: botones grandes, la última lectura bien visible y sonido distinto para acierto y error.

## 8. Transferencias
- Estados: `borrador` → `enviada` → `recibida` o `recibida_con_diferencias`; `anulada` solo antes de enviar.
- **Crear y enviar** (`transferencias.gestionar`): origen, destino y líneas (escaneando o buscando). Al enviar se verifica el stock del origen y en una sola transacción sale del origen y entra a **tránsito**.
- **Recibir** (`transferencias.recibir`, en el local de destino, **nunca quien la envió**): se escanea lo que llega, **sin ver la cantidad enviada** (recepción ciega). Al confirmar, sale de tránsito y entra al destino por lo recibido.
- **Faltante:** lo que no llegó queda en tránsito y se genera un ajuste `diferencia_transferencia` en borrador; al aprobarlo sale de tránsito. Mientras tanto se ve como «faltante por resolver».
- **Sobrante** (llegó más de lo enviado o un SKU que no venía): no entra por la transferencia; se avisa y se registra con un ajuste aparte en el destino, para que alguien lo revise.
- La encargada envía desde su tienda y recibe en su tienda; operaciones y admin, en cualquier almacén.
- Se imprime una **hoja de transferencia** (A4, con número, origen, destino, líneas y firmas). La guía de remisión electrónica (motivo `04`, entre establecimientos de la misma empresa) se agrega en el paso 8 y desde entonces será obligatoria para enviar.

## 9. Consultas
- **Stock por SKU:** cantidad en cada almacén y en tránsito. La vendedora ve las otras tiendas, solo cantidades.
- **Kardex de un SKU** en un almacén y rango de fechas: movimientos, documento de origen y saldos. Costos y valores solo con `costos.ver`.
- **Valorización** por almacén a una fecha (cantidad × promedio de la foto del kardex): solo `costos.ver`.
- **Transferencias en tránsito** y **faltantes por resolver**.
- **Ajustes y tomas** con su estado y quién los creó y aprobó.

## 10. Permisos (matriz aprobada en `acceso.md`, sin cambios)
| Acción | Quién |
|---|---|
| Ver stock (cantidades) | admin, operaciones, encargada, vendedora (todas las tiendas) |
| Contar en una toma | admin, operaciones; encargada y vendedora en su tienda |
| Abrir y cerrar tomas, crear ajustes | admin, operaciones; encargada en su tienda |
| Aprobar ajustes (distinto de quien lo creó) | admin, operaciones |
| Crear y enviar transferencias | admin, operaciones; encargada desde su tienda |
| Recibir transferencias (distinto de quien envió) | admin, operaciones; encargada en su tienda |
| Ver costos, kardex valorizado y valorización | admin, operaciones |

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
- Inventario inicial: SKU sin costo, SKU con movimientos previos.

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
- **`transferencia`:** `guia_remision_id` (nulo hasta el paso 8).
- **Números legibles:** `AJ-000001`, `TR-000001`, `TI-000001`.

## 14. Entregas
- **A:** reglas puras en `core` (kardex, costo promedio, ajustes, transferencias, tomas), con TDD.
- **B:** migración 0006, servicio de kardex con bloqueo, pruebas de integración y seed demo con stock.
- **C1:** stock, kardex y valorización. **C2:** ajustes. **C3:** tomas, conteo en celular e inventario inicial. **C4:** transferencias.

## 15. Revisión
Preguntas para Andrés (pendientes):
1. **Inventario inicial:** ¿se cuenta físicamente con la toma (recomendado) o ya tienen una hoja con cantidades confiable para subirla por Excel? Ejemplo: si la hoja dice 10 pelotas Mikasa talla 5 y en la tienda hay 8, con el conteo el sistema arranca en 8; con la hoja arranca en 10 y la diferencia aparece recién en la primera toma.
2. **Costos iniciales:** ¿hay costo por producto (lo que pagaron al mayorista, sin IGV)? Si una pelota se compró a S/ 35.40 con IGV, el costo es S/ 30.00. ¿Algún producto tiene costo distinto según la talla?
3. **Celulares para contar:** ¿Android, iPhone o ambos? En Android se escanea con la cámara sin nada extra; en iPhone haría falta una librería o un lector Bluetooth.
4. **Toma completa con la tienda cerrada:** ¿se puede hacer antes de abrir o después de cerrar? Si no, la propuesta de la sección 7 para la cíclica (recontar lo que se movió) también se aplicaría a la completa, con más recuentos.
5. **Faltante en transferencia:** si de 10 camisetas llegan 9, ¿está bien que la que falta quede «por resolver» hasta que admin u operaciones apruebe el ajuste? Si aparece en la camioneta antes de aprobar, se rechaza el ajuste y se registra con un ajuste de ingreso.
6. **Fotos de producto** (pendiente del paso 4): propongo **no** meterlas aquí, sino en una entrega aparte del catálogo antes del POS (foto por producto y color, miniatura en búsqueda, conteo, ficha y POS). Necesita decidir dónde se guardan las imágenes (disco del VPS con backup o almacenamiento S3). ¿De acuerdo?

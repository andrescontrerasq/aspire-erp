# Modelo de datos — V1

**Estado:** aprobado por Andrés el 2026-11-11. Cambios posteriores: nueva versión de este documento y migración nueva, nunca editar una aplicada.

Cubre lo que la V1 necesita (roadmap pasos 3 a 9): acceso, catálogo, precios, inventario y transferencias, compras locales, POS con caja, comprobantes electrónicos y auditoría. Al final se indica cómo encaja lo de Fase 2 sin rehacer tablas.

## 1. Decisiones de base

### Tomadas con Andrés (2026-11-11)

- **Almacenes:** dos tiendas y un almacén central. Las compras pueden llegar a cualquiera; el central abastece a las tiendas con transferencias.
- **Escalas por volumen por SKU:** 6 unidades de la misma talla y color activan "mayorista 1"; tallas distintas no se suman.
- **Mismo precio en todas las tiendas.** Hay una lista base y listas especiales por cliente (clubes, colegios, ligas).

### Confirmadas en la revisión (2026-11-11)

- **Los precios de venta incluyen IGV**, como se muestran en tienda. Base imponible e IGV se calculan por línea al vender y se guardan.
- **Una vendedora por venta** (la que atiende). Si en Fase 2 las comisiones necesitan otra cosa, se agrega por línea.
- **Cantidades enteras** (unidades). Ningún producto actual se vende fraccionado.
- **Cliente "VARIOS"** para boletas sin identificar. Desde S/ 700 SUNAT exige identificar al cliente en la boleta: el POS lo pedirá.

## 2. Convenciones

| Tema                       | Regla                                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Esquemas                   | `erp` (operativo), `auditoria` (registro de cambios), `analytics` (vistas de solo lectura, después), `ml` (escritura de Python, Fase 3). `pgboss` es de las colas.                     |
| Claves primarias           | `uuid` con `uuidv7()` (nativo en PostgreSQL 18): ordenado por tiempo, mejor para índices que un UUID aleatorio.                                                                        |
| Números legibles           | Además del UUID, cada documento interno tiene un `numero` correlativo legible (`OC-000123`, `TR-000045`). Los comprobantes usan su serie y correlativo SUNAT.                          |
| Fechas                     | `timestamptz` en UTC; se muestran en America/Lima. Las fechas de documento SUNAT (`fecha_emision`) son `date` en hora de Lima.                                                         |
| Dinero                     | **Montos** (bases, IGV, totales, precios de venta, pagos): `numeric(14,2)`.                                                                                                            |
| Costos y valores unitarios | `numeric(14,6)` (aprobado 2026-11-11): el costo promedio con 2 decimales acumula error en cada ingreso y descuadra la valorización. Los totales siempre se redondean a 2.              |
| Columnas comunes           | Tablas operativas: `created_at`, `updated_at`, `created_by`. Maestros: `activo` (no se borra, se desactiva).                                                                           |
| Catálogos SUNAT            | Se guardan los códigos oficiales (tipo de documento, afectación del IGV, unidad de medida, motivo de nota de crédito, motivo de traslado) como texto validado con `CHECK`.             |
| Inmutables                 | Kardex, líneas de venta, comprobantes emitidos y sus líneas: la base de datos rechaza `UPDATE` y `DELETE` (trigger). En un comprobante solo cambian sus columnas de estado ante SUNAT. |

## 3. Mapa general

```mermaid
erDiagram
    LOCAL ||--o{ ALMACEN : tiene
    LOCAL ||--o{ CAJA : tiene
    CAJA ||--o{ TURNO_CAJA : abre
    PRODUCTO ||--o{ SKU : "variantes"
    SKU ||--o{ CODIGO_BARRAS : tiene
    SKU ||--o{ PRECIO : "por lista y escala"
    LISTA_PRECIO ||--o{ PRECIO : contiene
    ALMACEN ||--o{ EXISTENCIA : guarda
    SKU ||--o{ EXISTENCIA : en
    ALMACEN ||--o{ MOVIMIENTO_KARDEX : registra
    SKU ||--o{ MOVIMIENTO_KARDEX : de
    TURNO_CAJA ||--o{ VENTA : registra
    CLIENTE ||--o{ VENTA : compra
    VENTA ||--|{ VENTA_LINEA : contiene
    VENTA ||--|{ VENTA_PAGO : "se paga con"
    VENTA ||--o| COMPROBANTE : "se documenta en"
    VENTA ||--o{ DEVOLUCION : "puede tener"
    DEVOLUCION ||--o| COMPROBANTE : "nota de crédito"
    TRANSFERENCIA ||--o| GUIA_REMISION : "viaja con"
    PROVEEDOR ||--o{ ORDEN_COMPRA : recibe
    ORDEN_COMPRA ||--o{ RECEPCION : "se recibe en"
    RECEPCION }o--o{ FACTURA_PROVEEDOR : "se factura en"
```

## 4. Organización y acceso

### `empresa` (una sola fila)

RUC, razón social, nombre comercial, dirección fiscal, ubigeo. La usan los comprobantes y guías.

### `local`

Lugar físico; para SUNAT es un establecimiento.

- `codigo`, `nombre`, `tipo` (`tienda` | `almacen`), `direccion`, `ubigeo`, `codigo_establecimiento_sunat` (código de anexo; `0000` es el domicilio fiscal), `horario_atencion` (texto opcional de hasta 200 caracteres, solo en una tienda; migración 0060), `activo`.

### `almacen`

Donde vive el stock. Hoy cada local tiene uno; mañana una tienda podría separar trastienda sin migrar datos.

- `local_id` (nulo solo para el de tránsito), `nombre`, `tipo` (`normal` | `transito`), `activo`.
- Existe **un almacén `transito`** para la mercadería que salió de un local y aún no llega al otro (ver transferencias).

### `usuario`

Las tablas de sesión, cuenta y verificación las crea Better Auth (paso 3). Encima se agrega:

- `nombre`, `rol` (`admin` | `operaciones` | `encargada` | `vendedora` | `contador`), `activo`, `vigente_hasta` (fin de contrato de temporales: después de esa fecha no puede entrar).
- `pin_aprobacion_hash`: PIN de la encargada para aprobar descuentos, guardado con hash (nunca en texto).
- Roles agregados el 2026-11-12 (migración 0010, `docs/modulos/compras.md`, sección 9): `compras` y `gerente`.
- Agregado al implementar el paso 3: `debe_cambiar_clave`, `intentos_fallidos` y `bloqueado_hasta` (login) (los del PIN, `pin_intentos_fallidos` y `pin_bloqueado_hasta`, se retiraron en la 0051: el PIN se bloquea por caja en `pin_intento`, 0045). La sesión guarda `contexto` (`erp` | `pos`) y `ultima_actividad_en` para expirar por inactividad.

### `usuario_local`

Qué locales puede operar cada usuario (`usuario_id`, `local_id`). Para `encargada` y `vendedora` limita lo que ven y hacen; `admin`, `operaciones` y `contador` ven todos. La autorización (rol × local × acción) se verifica en el servidor con estos datos.

### `caja`

Punto de venta de un local: `local_id`, `nombre` ("Caja 1"), `activo`.

### `serie`

Series y correlativos SUNAT por local y caja.

- `local_id`, `caja_id` (nulo si la serie es del local, por ejemplo guías), `tipo_documento` (`01` factura, `03` boleta, `07` nota de crédito, `09` guía), `serie` (`F001`, `B001`, `T001`…), `ultimo_correlativo`, `activo`.
- El correlativo se toma **dentro de la transacción de la venta** con `UPDATE … SET ultimo_correlativo = ultimo_correlativo + 1 RETURNING`. Dos ventas simultáneas nunca obtienen el mismo número y no quedan huecos.

## 5. Catálogo y precios

### `categoria`

Árbol (`padre_id`): Fútbol → Pelotas. `nombre`, `activo`.

### `marca`

`nombre`, `activo`.

### `producto` (el modelo)

- `codigo` (interno del modelo), `nombre`, `descripcion`, `categoria_id`, `marca_id`.
- `unidad_medida` (catálogo SUNAT 03; `NIU` = unidad), `afectacion_igv` (catálogo 07; `10` = gravado).
- `controla_serie` (siempre `false` en V1; Fase 2 para tecnología con garantía), `activo`.

- `paga_icbper` (migración 0061): bolsa plástica. Exige gravado, `NIU`, sin serie y no publicado en la web.

### `icbper_tarifa` (inmutable, migración 0061; `bolsas.md`, regla 4)

- `vigente_desde` (único), `monto` por bolsa. Rige hasta que empieza la siguiente. La aplicación solo la lee.

### `talla` y `color`

Valores reutilizables para que las tallas se ordenen bien (S < M < L, 3 < 4 < 5).

- `talla`: `codigo`, `nombre`, `grupo` (`ropa`, `calzado`, `pelota`, `guante`…), `orden`.
- `color`: `nombre`, `hex` (opcional, para mostrarlo en pantalla).

### `sku` (la variante que se vende y se cuenta)

- `producto_id`, `codigo_sku` (interno, por ejemplo `CAM-014-M-AZU`), `talla_id` (nulo si no aplica), `color_id` (nulo si no aplica), `activo`.
- Único por (`producto_id`, `talla_id`, `color_id`) con `NULLS NOT DISTINCT`: no puede haber dos "camiseta X, talla M, azul".

### `codigo_barras`

Un SKU puede tener varios (EAN de fábrica y código interno).

- `sku_id`, `codigo` (**único en toda la empresa**), `tipo` (`ean13` | `interno` | `otro`), `principal`.

### `lista_precio`

- `nombre`, `tipo` (`base` | `cliente`), `activo`. Hay exactamente una lista `base`.

### `precio`

Precio por lista, SKU y escala. **Nunca se edita**: un cambio cierra el precio vigente y crea uno nuevo, así queda la historia completa.

- `lista_precio_id`, `sku_id`, `cantidad_minima` (1, 6, 12…), `precio` (incluye IGV), `vigente_desde`, `vigente_hasta` (nulo = vigente).
- Las escalas son filas con distinta `cantidad_minima`. Ejemplo para un SKU en la lista base: 1 → S/ 59.90, 6 → S/ 52.00, 12 → S/ 47.00.
- **Cómo se elige el precio** (función de `core`, con pruebas): se toma la escala de la lista base con la mayor `cantidad_minima` que no supere la cantidad de esa línea y, si el cliente tiene lista especial con precio para ese SKU y cantidad, **gana el menor de los dos** (si empatan, cuenta como precio del cliente; decidido el 2026-12-09, `docs/modulos/clientes.md`).

### Agregado al implementar el paso 4 (migraciones 0002 a 0004)

- `grupo_talla` (Ropa, Calzado, Pelota…): las tallas pertenecen a un grupo y el producto usa un grupo. `talla.codigo` va en el código del SKU.
- `color.abreviatura` (3 letras, `AZU`) para el código del SKU.
- Secuencia `erp.codigo_interno_seq` para los EAN-13 internos con prefijo `29`.
- `empresa.etiqueta_ancho_mm` y `etiqueta_alto_mm`: tamaño de cada etiqueta (50 × 25 por defecto).
- `empresa.etiqueta_columnas`, `etiqueta_margen_mm` y `etiqueta_separacion_mm`: formato del rollo (1 columna, 0 y 0 por defecto); el ancho de la fila no pasa de 118 mm (migración 0005).
- `precio`: un trigger solo permite cerrarlo una vez (`vigente_hasta`); no se edita ni se borra. Un índice único parcial impide dos precios vigentes para la misma lista, SKU y escala.
- `lista_precio`: un índice único parcial impide una segunda lista base.

### `politica_descuento`

Tope de descuento manual por rol: `rol`, `porcentaje_maximo`. Por encima del tope se necesita el PIN de la encargada.

## 6. Clientes y proveedores

### `cliente`

Datos personales: acceso restringido por rol (Ley 29733). Se pide solo lo necesario.

- `tipo_documento` (catálogo SUNAT 06: `1` DNI, `6` RUC, `4` carné de extranjería, `7` pasaporte, `0` sin documento), `numero_documento`, `nombre` (o razón social).
- `telefono`, `email`, `direccion`, `ubigeo` (opcionales; la dirección solo es obligatoria para facturas).
- `lista_precio_id` (nulo = lista base).
- `acepta_marketing`, `consentimiento_en`: consentimiento para comunicaciones, con fecha.
- `fecha_nacimiento` (`date`, opcional): para campañas de cumpleaños. Solo se guarda si el cliente da su consentimiento para ese fin: `consiente_fecha_nacimiento` y `consentimiento_fecha_nacimiento_en`. Si lo retira, la fecha se borra.
- `activo`. Único por (`tipo_documento`, `numero_documento`). Existe un cliente fijo "VARIOS" (tipo `0`).

### `proveedor`

`tipo_documento`, `numero_documento` (RUC), `razon_social`, `contacto`, `telefono`, `email`, `direccion`, `activo`.

## 7. Inventario y kardex

### `movimiento_kardex` (inmutable)

La única forma en que cambia el stock.

- `almacen_id`, `sku_id`, `fecha`, `tipo`: `inventario_inicial`, `ingreso_compra`, `salida_venta`, `ingreso_devolucion`, `salida_transferencia`, `ingreso_transferencia`, `ajuste_ingreso`, `ajuste_salida`.
- `cantidad`: con signo (positiva entra, negativa sale).
- `costo_unitario` (14,6) y `costo_total` (14,2): a qué costo entró o salió.
- `saldo_cantidad` y `saldo_costo_promedio` después del movimiento: una foto que permite reconstruir la valorización en cualquier fecha sin recalcular todo.
- Origen: exactamente uno de `venta_linea_id`, `devolucion_linea_id`, `recepcion_linea_id`, `transferencia_linea_id`, `ajuste_linea_id` (llaves foráneas reales y un `CHECK` que exige uno solo). Así cada movimiento apunta a su documento sin ambigüedad.

### `existencia` (aprobada 2026-11-11)

Saldo actual por (`almacen_id`, `sku_id`): `cantidad`, `costo_promedio`.

- **No es un saldo editable:** es un resumen del kardex. Solo lo escribe la función de kardex de `core`, en la misma transacción que inserta el movimiento. Ninguna pantalla ni acción lo modifica directamente.
- **Por qué existe:** para bloquear la fila (`SELECT … FOR UPDATE`) cuando dos vendedoras venden a la vez el último SKU (una vende y la otra recibe "stock insuficiente"), y para consultar stock rápido en el POS.
- `CHECK (cantidad >= 0)`: la base de datos rechaza stock negativo aunque el código fallara.
- Una prueba verifica que `existencia` siempre coincide con la suma del kardex.

**Costo promedio ponderado** (función pura en `core`, con TDD): en cada ingreso, `nuevo_promedio = (saldo × promedio + cantidad × costo) / (saldo + cantidad)`. Las salidas salen al promedio vigente y no lo cambian.

### `transferencia`, `transferencia_linea`

- Cabecera: `numero`, `almacen_origen_id`, `almacen_destino_id`, `estado` (`borrador` → `enviada` → `recibida` | `recibida_con_diferencias`; o `anulada` antes de enviar), `enviada_en`, `enviada_por`, `recibida_en`, `recibida_por`, `observacion`.
- Línea: `sku_id`, `cantidad_enviada`, `cantidad_recibida`.
- **Recorrido en el kardex:**
  1. Al enviar: sale del origen y entra al almacén de tránsito.
  2. Al recibir: sale de tránsito y entra al destino por la cantidad recibida.
  3. Si falta algo: lo que quedó en tránsito se saca con un ajuste de motivo `diferencia_transferencia`.
- Así el stock en camino se ve, se valoriza y nunca se corrige a mano.

### `ajuste_inventario`, `ajuste_linea`

Conteos, mermas y correcciones.

- Cabecera: `numero`, `almacen_id`, `motivo` (`inventario_inicial`, `conteo`, `merma`, `dañado`, `robo`, `diferencia_transferencia`, `otro`), `estado` (`borrador` → `aprobado`), `aprobado_por`, `observacion`.
- Línea: `sku_id`, `cantidad_sistema`, `cantidad_contada`, `diferencia`, `costo_unitario` (solo para inventario inicial; el resto usa el promedio vigente).
- El kardex se mueve solo al aprobar.

### Aprobado con la spec de inventario (2026-11-12, `docs/modulos/inventario.md`, sección 13)

- `toma_inventario`: `numero` (`TI-…`), `almacen_id`, `tipo` (`inicial` | `completa` | `ciclica`), alcance de la cíclica (categorías o marcas), `estado` (`abierta` → `en_recuento` → `cerrada` | `anulada`), `ajuste_id`. A lo más una toma abierta por almacén.
- `toma_zona`: `toma_id`, `nombre`, `estado`, contada por.
- `toma_lectura`: `zona_id`, `sku_id`, `cantidad`, ronda (`conteo` | `recuento`), quién y cuándo. Solo se inserta, salvo borrar la última lectura propia antes de cerrar la zona.
- `toma_resultado`: `sku_id`, cantidad del sistema, conteo, recuento y cantidad final.
- `ajuste_inventario`: estado `rechazado`, `aprobado_en`, `toma_id` y `transferencia_id` (opcionales). Números `AJ-…`.
- `ajuste_linea.costo_estimado` (booleano, solo en inventario inicial).
- `transferencia.guia_remision_id`: la guía con la que salió; se fija al enviar (llave foránea desde la 0059; nulo si salió sin guía). Números `TR-…`.

### Agregado al implementar el paso 5 (migraciones 0006 y 0007)

- `movimiento_kardex`: por ahora su origen es `ajuste_linea_id` o `transferencia_linea_id` (exactamente uno). Las llaves a `venta_linea`, `devolucion_linea` y `recepcion_linea` y su `CHECK` se agregan con esas tablas (pasos 6 y 7). Un `CHECK` amarra el signo de la cantidad al tipo. Trigger de solo inserción (0007).
- `existencia`: `id` UUID y único (`almacen_id`, `sku_id`); `costo_promedio` no nulo (la fila nace con el primer ingreso). Bloqueo con candado consultivo y `FOR UPDATE` (ADR 0010).
- `ajuste_inventario`: `CHECK` de separación de funciones (`aprobado_por` distinto de `created_by`) y de aprobado con quién y cuándo. El rechazo queda en la auditoría.
- `toma_inventario`: el alcance va en `alcance_categoria_ids` y `alcance_marca_ids` (arreglos). Índice único parcial: una toma abierta o en recuento por almacén.
- `toma_lectura`: las del recuento no tienen zona (`CHECK`); no se editan (trigger), solo se borra la última propia.
- Los números legibles salen de secuencias (`AJ-000001`, `TR-000001`, `TI-000001`).
- `transferencia`: `CHECK` de separación de funciones (quien envió no recibe), migración 0009 (corrige la 0008, que también rechazaba los borradores).

### `stock_minimo` (migración 0042, `docs/modulos/inventario.md` sección 16.6)

- Mínimo (`> 0`) y máximo opcional (`>= minimo`) por SKU y almacén; único (`almacen_id`, `sku_id`), índice por `sku_id`; `created_by` y `updated_by`.
- Es un parámetro: se edita, y quitar un mínimo borra la fila (`aspire_app` tiene `DELETE` solo aquí entre las tablas de inventario); cada alta, cambio y baja queda en la auditoría (entidad `stock_minimo`). Que el almacén no sea el de tránsito lo verifica `core`.

## 8. Compras locales

### `orden_compra`, `orden_compra_linea`

- Cabecera: `numero`, `proveedor_id`, `almacen_destino_id`, `fecha`, `estado` (`borrador` → `emitida` → `recibida_parcial` | `recibida`; o `anulada`), `observacion`, totales.
- Línea: `sku_id`, `cantidad`, `valor_unitario` (sin IGV, 14,6), `base_imponible`, `igv`, `total`.

### `recepcion`, `recepcion_linea`

La mercadería que llega; es lo que mueve el kardex.

- Cabecera: `numero`, `proveedor_id`, `orden_compra_id` (opcional: puede llegar mercadería sin orden), `almacen_id`, `fecha`, `recibido_por`, `guia_proveedor` (serie y número de la guía del proveedor).
- Línea: `orden_compra_linea_id` (opcional), `sku_id`, `cantidad`, `costo_unitario`.
- **Simplificación de V1:** el costo se toma de la factura si ya está a mano; si no, de la orden de compra. Si la factura trae otro costo, el ajuste de costo llega con el costeo de importaciones (Fase 2).

### `factura_proveedor`, `factura_proveedor_linea`, `factura_proveedor_recepcion`

- Cabecera: `proveedor_id`, `tipo_documento`, `serie`, `numero`, `fecha_emision`, `fecha_vencimiento`, `base_imponible`, `igv`, `total`, `estado` (`registrada` | `anulada`).
- Único por (`proveedor_id`, `tipo_documento`, `serie`, `numero`): no se puede registrar dos veces la misma factura.
- Línea: `sku_id` (nulo si es un gasto, como flete), `descripcion`, `cantidad`, `valor_unitario`, `afectacion_igv`, `base_imponible`, `igv`, `total`.
- `factura_proveedor_recepcion` une facturas con recepciones (una factura puede cubrir varias recepciones y al revés).

### Aprobado con la spec de compras (2026-11-12, `docs/modulos/compras.md`, secciones 12 y 14) e implementado en la migración 0011

- `proveedor`: único por (`tipo_documento`, `numero_documento`); por ahora solo RUC (`CHECK` de 11 dígitos; el dígito verificador lo valida `core`). `created_by` nulo solo en los del seed.
- `orden_compra`: estados `por_liberar`, `rechazada` y `cerrada`; `con_credito_fiscal`; `niveles_requeridos` (1 a 3, fijado al enviar a liberación); `ronda` (sube al retirar a borrador). Números `OC-…`.
- `orden_compra_linea`: `afectacion_igv` y `cantidad_recibida` (un `CHECK` impide recibir más de lo pedido). Un SKU por orden.
- `recepcion`: `estado` (`por_liberar` → `liberada` | `rechazada`; contra una orden nace `liberada`), `con_credito_fiscal`, `niveles_requeridos` (solo sin orden), `ingresada_en` (cuándo entró al stock) y totales. Quien recibió es `created_by`. Números `RC-…`.
- `recepcion_linea`: sus montos (`valor_unitario`, `afectacion_igv`, `base_imponible`, `igv`, `total`), `costo_unitario` (lo que entra al kardex) y `costo_origen` (`orden` | `manual`). Un SKU por recepción.
- `politica_liberacion_compra`: `nivel` (1 o 2) y `monto_hasta`. Seed: 1,000.00 y 5,000.00.
- `liberacion_compra` (solo se inserta, trigger): `orden_compra_id` o `recepcion_id` (exactamente uno), `ronda`, `nivel`, `decision`, `motivo` (obligatorio al rechazar), `usuario_id`, `fecha`. Único por documento, ronda y nivel, y por documento, ronda y usuario. Un trigger rechaza al creador del documento y una ronda que no sea la vigente.
- `factura_proveedor`: `total_impreso` y `percepcion`. El único por (`proveedor_id`, `tipo_documento`, `serie`, `numero`) rige solo para las `registrada`: una anulada por error de digitación no impide registrar bien el mismo documento.
- `movimiento_kardex`: llave `recepcion_linea_id`; el `CHECK` de un solo origen ahora cuenta tres (`ajuste_linea_id`, `transferencia_linea_id`, `recepcion_linea_id`).
- `auditoria.registro`: acciones `liberar`, `rechazar` y `cerrar`.

## 9. Caja y ventas (POS)

### `turno_caja`

- `caja_id`, `abierto_por`, `abierto_en`, `fondo_inicial`, `cerrado_por`, `cerrado_en`, `estado` (`abierto` | `cerrado`).
- Índice único parcial: **una caja no puede tener dos turnos abiertos.**

### `movimiento_caja`

Entradas y salidas de efectivo que no son ventas (retiro a bóveda, pago menor): `turno_caja_id`, `tipo` (`ingreso` | `egreso`), `monto`, `motivo`, `usuario_id`.

### `arqueo`

Una fila por medio de pago al cerrar el turno: `turno_caja_id`, `medio_pago`, `monto_esperado` (calculado), `monto_contado` (lo que declara la encargada), `diferencia`, `observacion`.

### `venta`

- `local_id`, `caja_id`, `turno_caja_id`, `almacen_id`, `cliente_id`, `vendedora_id`, `canal` (`tienda`; `web`; `whatsapp`, `instagram`, `facebook` y `telefono` para los pedidos por mensaje, etapa E5b de `docs/roadmap-tienda.md`), `fecha`.
- `estado` (`completada` | `anulada`). Anular siempre va con nota de crédito o comunicación de baja.
- `descuento_total`, `base_imponible`, `igv`, `total`.

### `venta_linea` (inmutable)

- `sku_id`, `cantidad`.
- **Precio:** `precio_lista` (el que correspondía, con IGV), `origen_precio` (`base` | `escala` | `lista_cliente`), `precio_unitario` (el final, con IGV).
- **Descuento:** `descuento` (monto), `descuento_motivo`, `descuento_autorizado_por` (si superó el tope).
- **Montos de la línea:** `afectacion_igv`, `valor_unitario` (sin IGV, 14,6), `base_imponible`, `igv`, `total`.
- **Costo:** `costo_unitario` y `costo_total` (promedio del SKU en ese almacén al momento de vender). Sin este dato no hay margen ni contabilidad.
- `bajo_costo_autorizado_por`: obligatorio si el precio final quedó bajo el costo.

**Bolsas plásticas (migración 0061, `bolsas.md`):** `venta`, `venta_linea`, `comprobante` y `comprobante_linea` llevan `impuesto_bolsas` (ICBPER, 0 por defecto), aparte del IGV: `total = base_imponible + igv + impuesto_bolsas`. Una línea con ICBPER no lleva descuento ni puntos, y una nota de crédito nunca lo lleva.

### `venta_pago`

Una venta puede pagarse con varios medios.

- `medio_pago` (`efectivo` | `yape` | `plin` | `tarjeta` | `transferencia`), `monto`.
- `numero_operacion` (obligatorio salvo en efectivo, para conciliar), `monto_recibido` y `vuelto` (efectivo).

### `aprobacion`

Registro de cada excepción autorizada.

- `tipo` (`descuento_sobre_tope` | `venta_bajo_costo` | `anulacion`), `solicitado_por`, `aprobado_por`, `fecha`, `motivo`, `venta_id`.
- `vista_por_solicitante_en` (migración 0036): cuándo quien pidió la aprobación de un pedido por mensaje abrió el pedido ya respondida; nula = el encabezado aún se lo avisa (`docs/modulos/pedidos-mensaje.md`, sección 15.5).

### `devolucion`, `devolucion_linea`

- Cabecera: `numero`, `venta_id`, `almacen_id`, `fecha`, `motivo`, `tipo` (`parcial` | `total`), `reembolso_medio_pago`, `reembolso_monto`, `registrada_por`.
- Línea: `venta_linea_id`, `cantidad` (no puede superar lo vendido menos lo ya devuelto).
- El kardex reingresa al **costo original de la venta**, no al promedio de hoy, para que el margen quede bien.
- Genera una nota de crédito.

### Aprobado con la spec del POS (2026-11-15, `docs/modulos/pos.md`, secciones 14 y 17)

El detalle está en la sección 14 de la spec. En resumen:

- **Nueva `equipo_caja`:** laptop vinculada a una caja con un token (guardado con hash). Solo el `admin` vincula.
- **`caja.fondo_fijo`** (S/ 100.00) y **`turno_caja`:** `fondo_queda` y `observacion_apertura`.
- **`venta`:** `tipo_comprobante`; `vendedora_id` (quién atendió) puede ser distinta de `created_by` (quién cobró); anulación con quién, cuándo y motivo.
- **`venta_linea`:** `descuento_motivo` de una lista corta (incluye `liquidacion`) más texto.
- **`venta_pago`:** medio `nota_credito` con el `comprobante_id` de la nota; único por nota (se usa entera una sola vez).
- **`aprobacion`:** tipos `correccion_pago` y `devolucion`; aprobación remota con `estado`, `vence_en`, `canal` y lo aprobado (SKU, cantidad, precio, cliente).
- **`devolucion`:** `saldo_vence_en`, `condiciones_confirmadas` y motivo `falla` (el único con reembolso en dinero). **`devolucion_linea.costo_unitario`** copiado de la venta.
- **`movimiento_kardex`:** llaves `venta_linea_id` y `devolucion_linea_id`; el `CHECK` de un solo origen cuenta cinco.
- **`comprobante` y `comprobante_linea`** se crean en el paso 7, en estado `pendiente` y con marca `por_dar_de_baja`; el envío es del paso 8.
- **Catálogo:** `precio` múltiplo de S/ 0.10 (`CHECK`) y `producto.admite_cambio` (`catalogo.md`, puntos 13 y 14).

### Agregado al implementar el paso 7 (migraciones 0012 a 0014)

- **Inmutables (0013):** `venta_linea`, `comprobante_linea` y `devolucion_linea` solo se insertan. `venta` solo cambia para anularse, una vez. En `comprobante` solo cambian las columnas de estado ante SUNAT y `por_dar_de_baja` (de `false` a `true`, sin vuelta atrás). Ninguno se borra.
- **Corregir el medio de pago:** `venta_pago` no se edita. El pago corregido se marca con `reemplazado_en` (una vez) y el nuevo apunta a él (`reemplaza_a_id`) con su `aprobacion_id`. Los pagos vigentes de una venta son los que no tienen `reemplazado_en`.
- **`venta_pago`:** un `CHECK` amarra los datos al medio (efectivo: recibido y vuelto exactos; nota de crédito: `comprobante_id`; los demás: número de operación). Un trigger exige que la nota sea un `07` vigente y que el pago sea igual a su total.
- **`devolucion_linea`:** un trigger bloquea la línea de venta y rechaza devolver más de lo vendido menos lo ya devuelto, una línea de otra venta o un costo distinto del de la venta.
- **`devolucion`:** `turno_caja_id` y `reembolso_numero_operacion` para el reembolso por falla (egreso del arqueo). O se reembolsa el total o queda saldo con vencimiento, nunca las dos cosas. Número `DV-000001`.
- **`aprobacion`:** `total_linea` además de `precio_unitario` (la regla de core compara el total de la línea). `aprobado_por` es quien respondió, también si rechazó; nunca es quien pidió (`CHECK`).
- **`movimiento_kardex`:** la anulación de una venta reingresa con origen `venta_linea_id` y tipo `ingreso_devolucion` (no hay línea de devolución).
- **`turno_caja` y `arqueo`:** `CHECK` de cierre completo (quién, cuándo y fondo que queda) y de observación obligatoria si la diferencia no es cero.
- **`cliente`:** VARIOS es tipo `0` con número `00000000`. `politica_descuento` solo admite `vendedora` y `encargada`.
- **`comprobante`:** una factura solo va a un cliente con RUC (`CHECK`). Uno por venta y uno por devolución.
- **`precio` (0014):** antes del `CHECK` de múltiplo de S/ 0.10, la migración cuenta los precios que no lo cumplen (vigentes o cerrados) y se detiene si hay alguno.

## 10. Comprobantes electrónicos y guías

### `comprobante` (inmutable una vez emitido)

Boletas, facturas y notas de crédito.

- **Identificación:** `tipo_documento` (`01` | `03` | `07`), `serie_id`, `serie`, `correlativo` (único por serie), `fecha_emision`.
- **Origen:** `venta_id` o `devolucion_id`. Para notas de crédito, `comprobante_referencia_id` y `motivo_nota` (catálogo SUNAT 09).
- **Copia del cliente al emitir** (`cliente_tipo_documento`, `cliente_numero_documento`, `cliente_nombre`, `cliente_direccion`): si después se corrige el cliente, el comprobante no cambia.
- **Correo (0020):** `cliente_email` y `enviar_al_cliente`, solo si la cliente lo pidió y aceptó en caja; se fijan al emitir (`enviar_al_cliente` exige correo).
- **Montos:** `moneda` (`PEN`), `base_imponible`, `igv`, `total`.
- **Estado ante SUNAT:** `estado_sunat` (`pendiente` → `enviado` → `aceptado` | `observado` | `rechazado`; `de_baja`), `codigo_respuesta`, `descripcion_respuesta`, `hash`, `enlace_xml`, `enlace_cdr`, `enlace_pdf`, `qr_cadena` y `ticket_baja` (0020). Son las únicas columnas que pueden cambiar; el hash, el QR, los enlaces del XML y del CDR y el ticket de baja se fijan una vez.

### `comprobante_linea` (inmutable)

Copia de lo que se declaró a SUNAT: `sku_id`, `descripcion`, `unidad_medida`, `cantidad`, `valor_unitario`, `precio_unitario`, `afectacion_igv`, `base_imponible`, `igv`, `total`. Es una copia y no una referencia porque una nota de crédito parcial tiene líneas distintas a la venta.

### `guia_remision`, `guia_remision_linea` (migración 0059; `facturacion.md`, sección 13)

La guía de remisión remitente de una transferencia, motivo `04`.

- **Identificación:** `transferencia_id`, `origen` (`erp` | `sol`, hecha en el portal de SUNAT), `serie_id` (nulo si es `sol`), `serie` y `correlativo` (únicos juntos), `fecha_emision`, `fecha_traslado`, `motivo_traslado`.
- **Copia de lo declarado:** `modalidad` (`privado` | `publico`), `vehiculo_m1_l`, `peso_bruto_kg`, `bultos`, partida y llegada (local, dirección, ubigeo, establecimiento), destinatario, `placa`, conductor y transportista. `CHECK` por modalidad: privado exige placa y conductor; público no admite conductor.
- **Estado:** `estado_sunat` (`pendiente`, `enviado`, `aceptado`, `observado`, `rechazado`, `descartada`, `sustituida`, `de_baja`), respuesta, `qr_cadena`, enlaces, `aceptada_en`, `sustituida_en`, la baja, la nota de evento y `viajo_con_sobrante`. Índice único parcial: una guía viva por transferencia.
- **Envío:** `proximo_intento_en` (cuándo le toca al worker; nulo si terminó o está detenida), `tomada_hasta` (un proceso la está enviando) y `emisiones_iniciadas` (se cuenta antes de llamar a Nubefact).
- Inmutable salvo el estado y el envío (trigger y permisos por columna); no se borra. Los datos del conductor son personales: solo con `guias.ver_conductor`.
- Mientras está viva y la transferencia sigue en borrador, sus líneas **restan del disponible** del origen, como una reserva. No es un saldo: se calcula de la guía. `aspire_api` lee solo las columnas para ese cálculo.
- **Línea** (solo se inserta): `sku_id`, `codigo`, `descripcion`, `unidad_medida`, `cantidad`. Sin costos ni precios.

### `vehiculo_traslado`, `conductor_traslado` (migración 0059)

Listas para no reescribir los datos: placa y M1/L; documento, nombres, apellidos y licencia. Se desactivan, no se borran; al desactivar un conductor se vacían su documento y su licencia (`CHECK`).

### `envio_sunat`

Bitácora de cada intento con el proveedor PSE/OSE (migración 0020; solo se inserta). Alimenta la cola de reintentos del worker.

- `comprobante_id`, `operacion` (`emitir` | `consultar` | `baja` | `consultar_baja`), `origen` (`caja` | `worker` | `manual`), `intento` (desde 1), `exito`, `codigo_respuesta`, `mensaje` (hasta 500 caracteres), `duracion_ms`, `siguiente` (0021: qué quedó por hacer; los motivos de detención frenan el reintento automático), `created_at` y `created_by` (solo en el reintento manual).
- `guia_remision_id` (0059): un intento es de un comprobante **o** de una guía, exactamente uno (`CHECK`). De una guía solo se emite y se consulta. `cola_facturacion` también guarda qué guía pausó la cola.
- Nunca guarda el token ni la ruta. El mensaje de Nubefact puede repetir el nombre o el documento de la cliente: se lee solo con `comprobantes.ver`.

## 11. Auditoría

### `auditoria.registro` (solo se inserta)

- `fecha`, `usuario_id` (nulo si no hay usuario identificado), `accion` (`crear` | `modificar` | `desactivar` | `reactivar` | `aprobar` | `anular` | `ingresar` | `salir` | `ingreso_fallido` | `bloquear`), `entidad`, `entidad_id`, `antes`, `despues` (jsonb), `ip`.
- Se registra en: precios, existencias (vía kardex), caja (apertura, cierre, arqueo, movimientos), descuentos y aprobaciones, usuarios y permisos.
- Nunca guarda contraseñas, hashes de PIN ni tokens.
- El rol de la aplicación solo puede insertar aquí; no puede modificar ni borrar.

## 12. Cómo encaja Fase 2 (no se construye ahora)

| Funcionalidad                            | Cómo se agrega sin rehacer tablas                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tienda virtual (independiente, ADR 0019) | **En la base del ERP:** `venta.canal = 'web'`, un `almacen` para despacho web o el central, `pedido_web` con datos de envío y su clave de idempotencia, `reserva_stock` con vencimiento, `outbox` (eventos hacia la tienda) y `cliente.cliente_web_id` (vínculo por documento). **En la base de la tienda** (no es de este modelo): cuentas `cliente_web`, carritos, copia del catálogo y pagos. |
| Puntos de beneficio                      | `punto_movimiento` (acumular, canjear, revertir, vencer; solo se inserta, nunca hay saldo editable) ligado a la venta o a la nota de crédito; el canje se reserva como el stock. Reglas por aprobar en `docs/modulos/tienda.md`.                                                                                                                                                                 |
| Personalización con adelanto             | `pedido_personalizacion` (estados, adelanto como `venta_pago`, `costo_sublimado`) ligado a la venta.                                                                                                                                                                                                                                                                                             |
| Importaciones con costeo                 | `importacion` con gastos (FOB, flete, seguro, ad valorem, agente) prorrateados; entra al kardex como `ingreso_compra` con el costo final.                                                                                                                                                                                                                                                        |
| Asientos contables (PCGE)                | `asiento` y `asiento_linea`, con referencia al documento de origen, creados en la misma transacción. Los montos ya están separados por línea.                                                                                                                                                                                                                                                    |
| Número de serie y garantía               | `numero_serie` (sku, serie, estado, venta) para productos con `controla_serie = true`.                                                                                                                                                                                                                                                                                                           |
| Cuentas por cobrar y pagar               | Saldos sobre `venta`, `factura_proveedor` y sus pagos.                                                                                                                                                                                                                                                                                                                                           |
| Comisiones                               | `venta.vendedora_id` ya existe; si se necesita por línea, se agrega la columna.                                                                                                                                                                                                                                                                                                                  |

## 13. Concurrencia e integridad (resumen)

- **Venta del último SKU por dos cajas a la vez:** la fila de `existencia` se bloquea en la transacción y `CHECK (cantidad >= 0)` es la red de seguridad. Los SKUs de una venta se bloquean siempre en el mismo orden para evitar bloqueos cruzados.
- **Correlativos:** se asignan con `UPDATE … RETURNING` en la misma transacción que la venta.
- **Inmutables:** un trigger rechaza `UPDATE` y `DELETE` en kardex, líneas de venta y comprobantes emitidos.
- **Usuarios de base de datos:** la app no puede modificar `auditoria` ni ejecutar migraciones. `analytics` solo lee. Las migraciones usan un usuario aparte.

## 14. Revisión (2026-11-11)

1. Costos y valores unitarios en `numeric(14,6)`: **aprobado**. Se actualiza `.claude/rules/datos.md`.
2. Tabla `existencia` como resumen del kardex, escrita solo por `core`: **aprobada**.
3. Los precios de venta incluyen IGV: **confirmado**.
4. Una vendedora por venta en V1: **confirmado**.
5. Datos extra del cliente: **fecha de nacimiento**, con consentimiento propio (sección 6). Nada más por ahora.

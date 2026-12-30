# Módulo: clientes

**Estado:** borrador (2026-12-08). Andrés decidió las 6 preguntas de la sección 11 el 2026-12-09 (sección 12). Falta que apruebe los casos de prueba de la sección 10; hasta entonces no se programa nada.
**Roadmap:** etapa E5 de `docs/roadmap-tienda.md` (ver la nota de identificadores en la sección 12). **Tablas:** `docs/modelo-datos.md`, sección 6 (`cliente`), y los cambios de la sección 7 de esta spec. **Migración reservada:** 0032.

## 1. Objetivo

Que cada cliente tenga **una sola ficha**, con su documento, su contacto, su lista de precios y lo que aceptó recibir de la empresa, y que esa ficha sea la misma venga de la caja, de un pedido por chat o, más adelante, de la tienda web. Hoy el cliente solo se crea al vender (caja o pedido) y nadie puede verlo, corregirlo, desactivarlo ni asignarle una lista de precios.

**Qué registra:** quién es el cliente (documento y nombre), cómo contactarlo, por qué canal llegó, qué lista de precios le toca, si aceptó marketing y si dio su fecha de nacimiento (con la fecha del consentimiento), y cada cambio de su teléfono, correo o dirección con quién lo hizo.

**Qué decisión ayuda a tomar (ADR 0018):** a qué clubes y colegios conviene darles lista propia y si la lista realmente se está usando; por qué canal (tienda, chat, web) llegan los clientes nuevos; a cuántos se puede contactar legalmente para una campaña; y cuántas fichas duplicadas parten en dos el historial de un mismo comprador. La lectura de historial de compras y segmentos queda para el CRM (sección 2, «No entra»).

## 2. Alcance

**Entra**

- **Lista y búsqueda** de clientes por documento, nombre o teléfono, con datos mínimos según el rol (sección 5).
- **Ficha única** del cliente (detalle) y su **alta y edición completas**.
- **Desactivar y reactivar** (nunca se borra).
- **Asignar la lista de precios** del cliente y la regla de cómo se aplica al vender (sección 4, reglas 11 a 14).
- **Consentimiento** de marketing y de fecha de nacimiento, y su retiro (que borra el dato).
- **Historial de cambios de contacto** (`cliente_contacto_historial`) con origen `erp` o `web`.
- **Detección de duplicados** (solo avisa; sección 4, reglas 15 a 18).
- **Canal de origen** del cliente (roadmap E5).
- Permisos por rol y tienda, y qué ve la caja (secciones 4 y 5).
- Que la caja y los pedidos por mensaje usen los mismos servicios de `core` para buscar y crear.

**No entra (solo se menciona como futuro)**

- **Puntos de fidelidad:** E7.
- **Campañas, notas de contacto y recordatorios:** E8. La exportación de listas (`clientes.exportar`) se queda sin pantalla hasta entonces.
- **Crédito y cuentas por cobrar** de clientes.
- **Historial de compras, frecuencia, ticket promedio y segmentos** (nuevo, frecuente, dormido): E5c, con su propia spec `docs/modulos/crm.md`.
- **Consulta automática a RENIEC o SUNAT:** hoy el documento y el nombre se escriben a mano; el RUC solo se valida por su dígito.
- **Fusionar fichas duplicadas:** solo se detectan (pregunta 3).
- **Clientes de la tienda web (W4 y W8):** la ficha se actualizará desde la web con historial y reversión; la API y los eventos **no** llevan datos de clientes (`docs/modulos/tienda.md`). Esta spec solo deja el campo `origen` del historial listo.
- **Borrado o anonimización a pedido del titular** (Ley 29733): no está en esta entrega; se decide con el CRM (sección 4, regla 10).

## 3. Entregas

Cada una con su rama y su PR, en este orden (los PR se apilan si hace falta):

- **0 (esta):** la spec.
- **1:** reglas puras en `packages/core/src/clientes/` con TDD (sección 10, entrega 1).
- **2:** migración 0032, permisos nuevos y servicios con sus pruebas de integración.
- **3a:** pantallas de lista y ficha (ver, crear, editar, desactivar, consentimientos, historial).
- **3b:** asignar la lista de precios (pantalla y filtro por lista).
- **3c:** la caja y los pedidos por mensaje usan lo nuevo.

Qué toca cada una está en la sección 9.

## 4. Reglas

Numeradas para citarlas en las pruebas. «Ficha» = una fila de `cliente`.

**Documento y datos de la ficha**

1. **Un documento, una ficha.** La clave es (tipo de documento, número). Tipos: `1` DNI (8 dígitos), `4` carné de extranjería y `7` pasaporte (4 a 12 letras o números), `6` RUC (11 dígitos con dígito verificador). El número se guarda en mayúsculas y sin espacios. Es el mismo formato que ya valida `problemaDocumento` en `packages/core/src/clientes/cliente-rapido.ts`; la ficha completa reutiliza esa función.
2. **Nombre o razón social:** obligatorio, de 2 a 200 caracteres, con los espacios repetidos juntados.
3. **Con RUC la dirección fiscal es obligatoria** (va en la factura). Con los demás documentos, la dirección es opcional.
4. **Teléfono** (6 a 30 caracteres: números, espacios y `+ ( ) -`) y **correo** (formato válido) son opcionales. Se pide solo lo necesario (Ley 29733).
5. **VARIOS** (tipo `0`, número `00000000`) es un cliente fijo del sistema: no sale en listas ni búsquedas, no se edita ni se desactiva.
6. **Canal de origen:** cómo llegó la ficha (`caja`, `pedido`, `erp`, `web`; las anteriores a esta spec quedan en `sin_dato`) y el local donde se registró, si lo hubo. Se guarda al crear y no cambia.

**Consentimiento (Ley 29733)** 7. **Marketing:** `acepta_marketing` solo pasa a verdadero junto con su fecha de consentimiento (la base ya lo exige). Se activa únicamente porque el cliente lo pidió; nunca por defecto. 8. **Retirar el consentimiento de marketing** vuelve `acepta_marketing` a falso y borra la fecha de consentimiento. El retiro queda en la auditoría (quién y cuándo). 9. **Fecha de nacimiento:** solo se guarda con el consentimiento propio de ese dato (`consiente_fecha_nacimiento` y su fecha). **Retirar ese consentimiento borra la fecha de nacimiento** en la misma operación. No se puede escribir una fecha de nacimiento sin consentimiento, ni dejar un consentimiento sin fecha de consentimiento. La fecha no puede ser futura ni anterior a 1900. 10. **No se pide borrar la ficha:** se desactiva. Atender el derecho de cancelación del titular (anonimizar) queda para cuando se defina el CRM y se anota como pendiente; mientras tanto, retirar los consentimientos y desactivar son lo que existe.

**Lista de precios del cliente** 11. **Una lista como máximo.** `lista_precio_id` nulo = lista base. Solo se puede asignar una lista de tipo `cliente` y activa; la base no se asigna (se quita la lista y listo). 12. **Cómo se aplica al vender** (pregunta 1 de la sección 11; hoy en el código): por cada línea se toma la escala de la lista base y, si la lista del cliente tiene precio para ese SKU y cantidad, **gana el menor de los dos**; si empatan, el precio cuenta como de la lista del cliente. Es lo que hace `elegirPrecio` en `packages/core/src/catalogo/precios.ts`. Esta spec no lo cambia salvo que Andrés responda otra cosa. 13. **Cambiar o quitar la lista no reescribe nada:** las ventas ya hechas guardan su precio, `precio_lista` y `origen_precio`. En una caja o pedido abiertos, cambiar el cliente recotiza (`pos.md`, sección 5). 14. **Cada cambio de lista queda en la auditoría** con la lista anterior, la nueva y quién lo hizo. Quién puede asignarla: pregunta 2.

**Duplicados** 15. **Mismo documento = no se crea otra ficha.** Si la ficha existe pero está **desactivada**, el mensaje dice «Ese documento ya está registrado y desactivado: pide que lo reactiven» (hoy la caja diría «búscalo», y la búsqueda no lo encuentra porque excluye a los desactivados). 16. **Aviso, no bloqueo:** al crear o editar se avisa si hay otra ficha con (a) el mismo teléfono normalizado, (b) un RUC de persona natural (empieza con `10`) cuyo DNI —los 8 dígitos siguientes— ya tiene ficha, o al revés, o (c) el mismo nombre normalizado (sin tildes, mayúsculas, espacios juntados) con otro documento. Quien registra puede continuar y queda anotado «posible duplicado de» en la auditoría. 17. **Teléfono normalizado:** solo dígitos; si tiene 11 dígitos y empieza con `51`, se le quita el `51`. Se usa solo para buscar y detectar duplicados; lo que se muestra es lo que se escribió. 18. **Fusionar no entra** (pregunta 3). Mientras tanto, la forma de corregir un duplicado es desactivar la ficha sobrante; los comprobantes emitidos no se tocan (regla de oro 4). _Actualización 2026-12-16:_ la fusión llega con la ola 8 (entrega 8.1, migración 0050) y sus reglas están en la sección 13.

**Edición, desactivación y búsqueda** 19. **El documento de una ficha con ventas o pedidos no se edita:** el comprobante emitido ya lo lleva y no se puede corregir. Si se registró mal, se desactiva y se crea la correcta. Editarlo en una ficha sin movimientos la hace solo `admin` (propuesta, pregunta 6) y queda en auditoría. 20. **Un cliente desactivado no aparece** en la búsqueda de la caja ni de pedidos y no se puede elegir (`CLIENTE_INACTIVO`, como hoy en `leerClienteParaVenta`). Sus ventas y pedidos anteriores no cambian. Reactivar lo devuelve a las búsquedas. 21. **Búsqueda:** por documento (exacto o por prefijo, mínimo 3 caracteres), por nombre (contiene, sin tildes ni mayúsculas, mínimo 3 letras) y por teléfono (normalizado, mínimo 6 dígitos; solo con permiso de ver contacto). Resultados de 25 en 25, por nombre. La caja **sigue buscando solo por documento exacto** (la vendedora no navega la lista). 22. **Historial de contacto:** cada cambio de teléfono, correo o dirección guarda una fila con el valor anterior, el nuevo, el origen (`erp` o `web`), quién y cuándo. La fila se escribe en la misma transacción que el cambio y **no se edita ni se borra**. Un cambio que deja el mismo valor no genera fila. Dejar un dato vacío también es un cambio (nuevo valor nulo). 23. **Los valores personales no van a la auditoría general ni a los logs:** la auditoría de la ficha guarda qué campos cambiaron, pero no el teléfono, el correo ni la dirección; esos valores viven solo en el historial de contacto, que se lee con el permiso de contacto. (La auditoría del ERP ya limpia datos sensibles con `limpiarDatosSensibles`; esta regla fija que no dependa solo de eso.) 24. **Auditoría** (`auditoria.registro`) de: crear, editar, desactivar, reactivar, asignar lista, dar y retirar consentimientos, y cambiar documento. Con el usuario, la fecha y los campos.

**Qué ve cada pantalla** (resumen; la matriz está en la sección 5) 25. **La caja** recibe solo lo que va en el comprobante (documento, nombre, dirección) más el **nombre de la lista de precios** si la tiene, para que la vendedora sepa por qué el precio cambió. Nunca teléfono, correo, marketing ni fecha de nacimiento. 26. **La lista general de clientes** muestra documento, nombre, estado, lista y canal. El contacto solo se ve en la ficha, con el permiso correspondiente.

## 5. Permisos

**Cómo se lee «tienda» aquí:** la ficha del cliente es **de la empresa**, no de una tienda (un mismo cliente compra en cualquiera). Por eso lo que se _ve_ de una ficha no se filtra por tienda; **L** significa que la acción solo se puede hacer desde una tienda donde el usuario tiene acceso (la caja de su local, por ejemplo).

Leyenda: **✔** todos los locales · **L** solo sus locales · **—** no. Propuesta; las filas nuevas se aprueban con las preguntas 2, 4 y 6.

| Acción                                                                                                                  | admin | operaciones | encargada | vendedora | contador | compras | gerente | ventas_online |
| ----------------------------------------------------------------------------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :------: | :-----: | :-----: | :-----------: |
| `clientes.gestionar` (hoy: alta rápida al vender; **sin cambio**)                                                       |   ✔   |      —      |     L     |     L     |    —     |    —    |    —    |       ✔       |
| `clientes.ver` (lista y ficha con datos mínimos) **nueva**                                                              |   ✔   |      —      |     ✔     |     —     |    —     |    —    |    ✔    |       ✔       |
| `clientes.ver_contacto` (teléfono, correo, dirección, fecha de nacimiento, marketing e historial de contacto) **nueva** |   ✔   |      —      |     ✔     |     —     |    —     |    —    |    —    |       ✔       |
| `clientes.editar` (editar la ficha, desactivar, reactivar, consentimientos) **nueva**                                   |   ✔   |      —      |     ✔     |     —     |    —     |    —    |    —    |       ✔       |
| `clientes.asignar_lista` (existe; pregunta 2)                                                                           |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `clientes.exportar` (existe; sin pantalla hasta E8)                                                                     |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `clientes.fusionar` **no se crea** (pregunta 3)                                                                         |   —   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `pedidos.crear` (alta mínima al armar un pedido; **sin cambio**)                                                        |   ✔   |      ✔      |     L     |     —     |    —     |    —    |    —    |       ✔       |

- Hoy `clientes.gestionar` es `admin` T, `encargada` L, `vendedora` L y `ventas_online` T (`packages/core/src/acceso/permisos.ts`). La matriz de `docs/modulos/acceso.md` aún no tiene la columna de `ventas_online` ni las filas nuevas: se actualiza en la entrega 2.
- `contador` y `compras` no ven clientes: el contador ya ve documento, nombre y dirección fiscal en los comprobantes (`comprobantes.ver`); no necesita la ficha.
- `vendedora` solo registra y busca por documento exacto desde la caja, como hoy (pos.md, sección 5).
- `operaciones` arma pedidos (`pedidos.crear`), pero no tiene la ficha: su alta es la mínima del formulario del pedido.
- Toda acción se verifica en el servidor (`autorizar`); ocultar un botón no es control de acceso (`seguridad.md`).

**Quién ve qué dato (propuesta, pregunta 4):**

| Dato                               | Caja (vendedora, encargada) | Lista de clientes | Ficha con `ver` | Ficha con `ver_contacto` | Formulario de pedido (`pedidos.crear`)  |
| ---------------------------------- | :-------------------------: | :---------------: | :-------------: | :----------------------: | :-------------------------------------: |
| Tipo y número de documento, nombre |              ✔              |         ✔         |        ✔        |            ✔             |                    ✔                    |
| Dirección                          |   ✔ (la del comprobante)    |         —         |        —        |            ✔             |                    ✔                    |
| Teléfono                           |              —              |         —         |        —        |            ✔             | ✔ (para precargar la entrega, como hoy) |
| Correo                             |              —              |         —         |        —        |            ✔             |                    —                    |
| Fecha de nacimiento                |              —              |         —         |        —        |            ✔             |                    —                    |
| Acepta marketing                   |              —              |         —         |        —        |            ✔             |                    —                    |
| Lista de precios (nombre)          |              ✔              |         ✔         |        ✔        |            ✔             |                    —                    |
| Canal de origen, estado (activo)   |              —              |         ✔         |        ✔        |            ✔             |                    —                    |
| Historial de contacto              |              —              |         —         |        —        |            ✔             |                    —                    |

## 6. Pantallas

Rutas nuevas bajo el grupo «Ventas y caja» del menú (`apps/erp/src/app/(erp)/layout.tsx`), con el ítem «Clientes» (acción `clientes.ver`). Los análisis sobre clientes irán a «Análisis» con el CRM, no aquí.

- **`/clientes`** — lista con buscador (documento, nombre, teléfono si tiene permiso), filtros por estado, lista de precios y canal, y paginación. Botón «Nuevo cliente» (con `clientes.gestionar` o `clientes.editar`).
- **`/clientes/nuevo`** — alta completa. Muestra los avisos de posible duplicado antes de guardar (regla 16).
- **`/clientes/[id]`** — la ficha: datos, lista de precios, consentimientos y, con permiso de contacto, el historial de cambios. Acciones: editar, desactivar o reactivar, asignar lista (con su permiso), dar o retirar consentimientos (retirar pide confirmar: «Se borrará la fecha de nacimiento»).
- **Caja** (`apps/erp/src/app/caja/vender/cliente.tsx`): sin pantalla nueva; muestra el nombre de la lista del cliente y el mensaje de la regla 15.
- **Pedidos por mensaje** (`apps/erp/src/app/(erp)/ventas/pedidos/seccion-cliente.tsx`): busca también por nombre o teléfono y puede abrir la ficha.

Detalles de diseño (colores, textos y tono) según `docs/marca/marca.md`. Los mensajes de error son claros y en español.

## 7. Cambios al modelo de datos

**Propuesta para la migración 0032, que la crea la entrega 2 (esta spec no la escribe).** Sin cambios destructivos: solo columnas nuevas con valor por defecto y una tabla nueva.

**`cliente`** (existente, `packages/db/src/schema/clientes.ts`; no se cambia nada de lo que ya tiene):

- `canal_origen` — `caja` | `pedido` | `erp` | `web` | `sin_dato`, por defecto `sin_dato`, con `CHECK`.
- `local_origen_id` — nulo; el local donde se registró, si lo hubo.
- `telefono_normalizado` — solo dígitos, mantenido por `core` (no por la base), con índice para buscar y detectar duplicados.
- `nombre_busqueda` — nombre sin tildes y en minúsculas, mantenido por `core`, con índice para buscar.
- `actualizado_por` — quién hizo el último cambio (`updated_at` ya existe en `tiempos()`).

**`cliente_contacto_historial`** (nueva):

- `id` (UUID), `cliente_id` (FK a `cliente`), `campo` (`telefono` | `email` | `direccion`), `valor_anterior` y `valor_nuevo` (texto, nulos si estaba vacío), `origen` (`erp` | `web`, con `CHECK`), `cambiado_por` (FK a `usuario`, nulo si lo hizo la propia cliente desde la web), `cambiado_en` (`timestamptz`).
- Un trigger impide `UPDATE` y `DELETE` (como en `precio` y los comprobantes). Índice por (`cliente_id`, `cambiado_en`).
- La reversión de un cambio hecho desde la web (W8) **no** se diseña aquí: se hará con una fila nueva, nunca editando la anterior.
- Los valores son datos personales: solo los lee quien tiene `clientes.ver_contacto`; el rol de la API de la tienda no tiene acceso a esta tabla (ADR 0017: privilegios mínimos por rol de base de datos; se revisa en la entrega 2).

**Lo que ya existe y se aprovecha:** `lista_precio_id`, `acepta_marketing` + `consentimiento_en`, `fecha_nacimiento` + `consiente_fecha_nacimiento` + `consentimiento_fecha_nacimiento_en`, `activo`, las restricciones de documento, de consentimiento y de fecha de nacimiento, y `created_by`.

**Verificado en la entrega 2:** una lista asignada que se desactiva no se aplica: `leerPreciosVigentes` (`packages/core/src/ventas/servicio-lineas.ts`) solo lee listas activas, así que el cliente cotiza con la base. Lo cubre una prueba de integración.

## 8. Reglas que viven en `core` y cómo se prueban

Todo en `packages/core/src/clientes/`, funciones puras salvo los servicios (`servicio-clientes.ts`, que ya existe, y los nuevos). Nada de esta lógica se repite en las pantallas. Errores de negocio con `ErrorDeNegocio` y códigos propios (`CLIENTE_YA_EXISTE`, `CLIENTE_INACTIVO`, `CLIENTE_NO_EXISTE`, y los nuevos que defina la entrega 1). El TDD aplica donde hay dinero: aquí, la elección de lista (ya probada en `elegirPrecio`) y los consentimientos; en lo demás se prueba igual por ser datos personales.

## 9. Qué toca cada entrega

| Entrega                      | Toca                                                                                                                                                                                                                                                                               | No toca                      |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| **1. Reglas puras**          | `packages/core/src/clientes/` (normalización, duplicados, consentimientos, diferencia de contacto, lista asignable, documento editable, esquemas Zod de la ficha) y sus pruebas                                                                                                    | Base, permisos, pantallas    |
| **2. Migración y servicios** | `packages/db` (migración 0032, esquema), `packages/core/src/acceso/permisos.ts` (acciones nuevas), servicios de lista, ficha, crear, editar, desactivar, reactivar, asignar lista, consentimientos e historial; pruebas de integración; `docs/modulos/acceso.md` (matriz)          | Pantallas                    |
| **3a. Lista y ficha**        | `apps/erp/src/app/(erp)/clientes/` y el ítem del menú                                                                                                                                                                                                                              | Caja, pedidos, asignar lista |
| **3b. Asignar lista**        | La acción en la ficha, el filtro por lista, la lista de clientes de una lista                                                                                                                                                                                                      | Caja y pedidos               |
| **3c. Caja y pedidos**       | `apps/erp/src/app/caja/vender/cliente.tsx` (nombre de la lista, mensaje de desactivado), `seccion-cliente.tsx` (búsqueda por nombre o teléfono, guardar el correo si se decide la pregunta 5), `registrarClienteRapido` y `registrarClienteParaPedido` pasan por el servicio común | Reglas puras                 |

Cada entrega cierra con `pnpm format:check`, `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde; las que tocan pantallas, también `pnpm test:e2e` dos veces seguidas (ADR 0009) y revisión a ojo con un usuario demo. Las entregas 1 y 2 siguen el TDD: Andrés aprueba las pruebas antes del código. La entrega 2 es la única con migración.

## 10. Casos de prueba

Esta lista es la especificación que se aprueba antes del TDD. Cada caso cita la regla que prueba.

### Entrega 1 — reglas puras

**Documento y formatos (reglas 1 a 4)**

1. DNI `12345678` válido; `1234567` y `123456789` no; `1234567A` no.
2. RUC con dígito verificador correcto válido; RUC con el último dígito cambiado, no. RUC sin dirección: error «dirección fiscal».
3. Carné y pasaporte: `ab12` válido (4 caracteres, queda `AB12`); `ab1` no (3); 13 caracteres no; con espacios en medio no.
4. El número se guarda recortado y en mayúsculas: `ab12cd` → `AB12CD`.
5. Nombre de 1 letra falla; `"  Rosa   Pérez "` queda `Rosa Pérez`.
6. Teléfono `987 654 321` y `+51 987654321` válidos; `98a` no. Correo `a@b` no válido; `a@b.pe` sí; vacío o espacios → nulo.

**Normalización (reglas 17 y 21)** 7. `+51 987-654-321` → `987654321`; `51987654321` → `987654321`; `987654321` no cambia; `5198765432` (10 dígitos, empieza con 51) no pierde el `51`. 8. `"José  Núñez"` → `jose nunez`; dos nombres que difieren solo en tildes o mayúsculas dan el mismo resultado.

**Consentimiento y su retiro (reglas 7 a 9)** 9. Activar marketing produce `acepta_marketing = true` con la fecha de consentimiento igual al instante dado. 10. Retirar marketing produce `false` y fecha nula. 11. Fecha de nacimiento con su consentimiento: se guarda. Sin consentimiento: error (`CONSENTIMIENTO_REQUERIDO`). 12. Retirar el consentimiento de la fecha de nacimiento **borra la fecha** y la fecha del consentimiento en el mismo resultado. 13. Retirar un consentimiento que no estaba dado no cambia nada y no es error. 14. Fecha de nacimiento futura, `1899-12-31` y `2020-02-30` fallan; `1900-01-01` y la fecha de hoy pasan (en el límite). 15. Retirar marketing no toca la fecha de nacimiento, y viceversa.

**Duplicados (reglas 15 a 17)** 16. Mismo teléfono normalizado en otra ficha con otro documento → aviso `TELEFONO_REPETIDO`; en la misma ficha → no hay aviso. 17. DNI `12345678` frente a un RUC que es `10` + ese DNI + un dígito verificador: aviso `DNI_Y_RUC_PERSONA`; RUC `20…` no avisa. 18. Mismo nombre normalizado con otro documento → aviso; nombres distintos → nada. 19. Una ficha desactivada también cuenta para avisos y para «documento ya existe». 20. Sin teléfono (nulo) nunca avisa.

**Lista asignable (reglas 11 y 12)** 21. Lista tipo `cliente` y activa → permitida; lista base → rechazada; lista inactiva → rechazada; `null` (quitar lista) → permitido.

**Diferencia de contacto (regla 22)** 22. Cambiar teléfono genera una entrada con anterior y nuevo; dejar igual no genera nada. 23. `null` → valor y valor → `null` generan entrada (dejar un dato vacío también es un cambio). 24. Cambiar tres campos a la vez genera tres entradas.

**Documento editable (regla 19)** 25. Ficha sin ventas ni pedidos → se puede editar el documento; con una venta o un pedido → `DOCUMENTO_NO_EDITABLE`.

### Entrega 2 — migración y servicios (integración, PostgreSQL local)

**Permisos y tienda (sección 5)** 26. Una prueba por rol y acción nueva: `admin`, `encargada`, `gerente` y `ventas_online` ven la lista; `vendedora`, `contador`, `compras` y `operaciones` reciben `ErrorNoAutorizado`. 27. Sin `ver_contacto`, la ficha **no trae** teléfono, correo, fecha de nacimiento, marketing ni historial; con `ver_contacto` sí (se verifica el objeto devuelto, no la pantalla). 28. La encargada con `clientes.gestionar` registra desde la caja de **su** local y es rechazada en la caja de otro local; la ficha creada es visible para todos los que tienen `clientes.ver`. 29. Un usuario sin `clientes.asignar_lista` no puede asignar lista, aunque tenga `clientes.editar`. 30. La búsqueda por teléfono sin `ver_contacto` es rechazada (no devuelve resultados por exclusión).

**Altas, ediciones y duplicados** 31. Crear con un documento nuevo guarda `canal_origen` y `created_by`. Crear con uno existente → `CLIENTE_YA_EXISTE`; si está desactivado, el mensaje es el de «pide que lo reactiven» (regla 15). 32. Dos altas simultáneas con el mismo documento: una gana, la otra recibe `CLIENTE_YA_EXISTE`, sin error crudo de la base. 33. `VARIOS` no aparece en listas ni búsquedas y no se puede editar ni desactivar. 34. Editar nombre y dirección guarda `updated_at` y `actualizado_por`.

**Desactivado no aparece en caja (regla 20)** 35. Desactivar un cliente: `buscarClientesPorDocumento` y `buscarClientesParaPedido` ya no lo devuelven; `leerClienteEnCaja` y `leerClienteParaVenta` lanzan `CLIENTE_INACTIVO`. 36. Una venta anterior de ese cliente sigue intacta y legible. Reactivar lo devuelve a las búsquedas. 37. Un pedido en curso con un cliente que se desactiva después no se cancela solo.

**Historial de contacto (reglas 22 a 24)** 38. Cambiar teléfono y correo en una edición deja dos filas con valor anterior, nuevo, `origen = 'erp'`, quién y cuándo, en la misma transacción; si la edición falla a la mitad, no queda ninguna fila. 39. Intentar `UPDATE` o `DELETE` sobre `cliente_contacto_historial` falla por el trigger. 40. Guardar sin cambios no crea filas. 41. La auditoría de la edición lista los campos cambiados **sin** teléfono, correo ni dirección (regla 23); el historial sí los tiene. 42. El rol de base de datos de la API de la tienda no puede leer `cliente_contacto_historial` ni `cliente` (se prueba con su URL).

**Consentimientos (reglas 7 a 9)** 43. Retirar el consentimiento de la fecha de nacimiento borra la fecha en la base y deja auditoría; la restricción `cliente_fecha_nacimiento_con_consentimiento` nunca se viola. 44. Dar marketing guarda `consentimiento_en`; retirarlo lo borra.

**Lista de precios en el límite (reglas 11 a 14)**
Con SKU de lista base S/ 100.00 desde 1 unidad y S/ 90.00 desde 6; lista del club S/ 120.00 desde 1 unidad: 45. 1 unidad: base S/ 100.00 y club S/ 120.00 → se cobra **S/ 100.00**, origen `base` (gana el menor; el club nunca paga más que el público). 46. Lista del club S/ 95.00 desde 1: con 1 unidad se cobra **S/ 95.00**, origen `lista_cliente`. 47. Con 6 unidades, base S/ 90.00 (escala) y club S/ 95.00 → **S/ 90.00**, origen `escala`. 48. Empate: club S/ 100.00 y base S/ 100.00 con 1 unidad → S/ 100.00 con origen `lista_cliente` (el empate cuenta como del cliente). 49. Cliente sin lista → base; lista sin precio para ese SKU → base; con lista asignada **inactiva** → base (verificado en el código; sección 7). 50. Asignar lista base, o lista inactiva, o inexistente → error; quitar la lista deja `null`. 51. Cambiar la lista no modifica `precio_unitario` ni `origen_precio` de ventas anteriores; una venta nueva ya usa la nueva lista. 52. La asignación deja auditoría con lista anterior, nueva y usuario.

### Entrega 3a — lista y ficha (e2e y revisión a ojo)

53. Buscar por documento, por nombre con tilde (`jose` encuentra `José`) y por teléfono; una vendedora no ve el ítem «Clientes» ni entra por la URL.
54. Crear, editar, desactivar y reactivar desde la ficha; el aviso de posible duplicado aparece y permite continuar.
55. Retirar el consentimiento de la fecha de nacimiento pide confirmar y la fecha desaparece de la ficha.
56. Un usuario sin `ver_contacto` ve la ficha sin contacto ni historial.

### Entrega 3b — asignar lista

57. Solo quien tiene `clientes.asignar_lista` ve el control; asignar y quitar actualizan la ficha y el filtro por lista.

### Entrega 3c — caja y pedidos

58. En la caja, un cliente con lista del club muestra su nombre y cotiza con ella; cambiar a otro cliente recotiza (como ya hace).
59. En la caja, un documento que existe desactivado muestra el mensaje de reactivación y no «búscalo».
60. Un cliente nuevo desde un pedido se crea con `canal_origen = 'pedido'`; desde la caja, `'caja'`.
61. La caja nunca recibe teléfono, correo, marketing ni fecha de nacimiento (se prueba el objeto devuelto por el servicio).
62. En pedidos, buscar por nombre o teléfono funciona para `ventas_online` y no para `operaciones`.

## 11. Preguntas para Andrés

**Las 6 quedaron decididas el 2026-12-09 («sí, todas recomendadas»); las decisiones están en la sección 12.** Cada una trae su ejemplo en soles y la recomendación que se aprobó.

**1. La lista del cliente, ¿reemplaza a la base o gana el menor de los dos?**
_Ejemplo:_ una polera cuesta **S/ 100.00** en la lista base. El Club Los Halcones tiene su lista y ahí la misma polera está en **S/ 120.00** (se cargó mal o se subió por un cambio de proveedor). Un hermano del club compra una.

- **Si la lista reemplaza:** paga **S/ 120.00**, más que cualquier cliente de la calle.
- **Si gana el menor:** paga **S/ 100.00**.
  _Qué dice el repo:_ `docs/modelo-datos.md` («si el cliente tiene lista especial… se usa esa lista») dice que reemplaza. Pero `docs/modulos/pos.md`, `docs/modulos/catalogo.md` (sección 4: «se cobra el menor») y el código (`elegirPrecio`, `packages/core/src/catalogo/precios.ts`) dicen **«el menor de los dos»**, y así funciona hoy la caja.
  **Recomendación:** el menor de los dos. Un cliente con lista nunca paga más que el público, y ya es lo que está programado y probado. Solo habría que corregir la frase de `modelo-datos.md`.

**2. ¿Quién asigna la lista de precios a un cliente?**
_Ejemplo:_ la encargada de San Miguel cierra con el Colegio San José una compra de **S/ 4,800** al mes y quiere que sus compras salgan con la lista del colegio. ¿Puede ponerla ella, o tiene que pedirlo?
_Qué dice el repo:_ `docs/modulos/acceso.md` y `permisos.ts`: solo `admin`. `docs/organizacion.md` pone «clientes y listas» en el área Comercial, con el rol `comercial` (previsto y todavía no creado, ADR 0016).
**Recomendación:** solo `admin` por ahora (es lo vigente) y, cuando exista `comercial`, se le agrega la acción por migración. La encargada **pide** la lista y no la asigna: una lista mal puesta cambia precios en toda la tienda.

**3. Duplicados: ¿solo avisar o también fusionar fichas?**
_Ejemplo:_ Rosa compró hace un mes con su DNI (**S/ 250.00**) y hoy compra con su RUC (**S/ 180.00**); el teléfono es el mismo. Hay dos fichas y cada una ve solo una compra. «Fusionar» juntaría ambas en una sola.
**Recomendación:** en esta entrega **solo detectar y avisar** (reglas 15 a 18) y desactivar la sobrante. Fusionar mueve ventas, pedidos y comprobantes de una ficha a otra y esos documentos no se editan (regla de oro 4); se diseña con el CRM (E5c) cuando haya datos reales para ver cuántos duplicados existen. No se crea `clientes.fusionar` ahora.

**4. ¿Quién ve el teléfono, el correo, la dirección y la fecha de nacimiento?**
_Ejemplo:_ la vendedora de caja cobra una boleta de **S/ 89.90** a Rosa. Hoy ve su documento y nombre, nada más. La vendedora online, al armar un pedido de **S/ 180.00**, sí ve su teléfono (para la entrega). ¿Debería la encargada de una tienda ver el teléfono de **todos** los clientes de la empresa en la ficha?
_Propuesta:_ la tabla de la sección 5. `clientes.ver_contacto` para `admin`, `encargada` y `ventas_online`; la vendedora, el contador, compras, operaciones y el gerente ven solo lo mínimo.
**Recomendación:** esa tabla. La alternativa más estricta es que la encargada vea el contacto solo al abrir la ficha por documento exacto, sin lista; es más trabajo y no la veo necesaria con 2 tiendas. El gerente ve la lista sin contacto: para decidir le basta saber qué clientes tienen lista y de qué canal vienen.

**5. El correo del comprobante, ¿se guarda en la ficha?**
_Ejemplo:_ Rosa compra una polera de **S/ 89.90** y pide la boleta a `rosa@correo.pe`. `docs/modulos/facturacion.md` lo dejó «para el módulo de clientes»: hoy el correo viaja con el comprobante y no queda en su ficha, así que la próxima vez hay que escribirlo otra vez.
**Recomendación:** no guardarlo solo. En el diálogo de cobro, con un cliente que tiene ficha, una **segunda casilla opcional**: «Guardar este correo en la ficha del cliente». Solo así se guarda (y deja fila en el historial de contacto). Con VARIOS nunca. Es lo mínimo que pide la Ley 29733 y evita llenar fichas con correos que la cliente solo dio para ese ticket.

**6. Cómo queda la matriz final de `clientes.*`.**
_Ejemplo:_ la vendedora online (`ventas_online`) arma un pedido de **S/ 180.00** y se da cuenta de que el teléfono estaba mal escrito. Hoy puede crear la ficha por `pedidos.crear` o `clientes.gestionar`, pero no hay forma de corregirla. ¿Debe poder editarla? ¿Y la vendedora de caja?
_Propuesta (sección 5):_ mantener `clientes.gestionar` (alta rápida, como hoy), sumar `clientes.ver`, `clientes.ver_contacto` y `clientes.editar` (editar, desactivar, reactivar, consentimientos) para `admin`, `encargada` y `ventas_online`; `clientes.asignar_lista` y `clientes.exportar` se quedan en `admin`; no se crea `clientes.fusionar`; `pedidos.crear` sigue autorizando el alta mínima del pedido (no necesita estar en la matriz de clientes). La vendedora de caja **no** edita: pide a la encargada.
**Recomendación:** esa matriz. Además, **editar el documento** de una ficha sin ventas ni pedidos solo para `admin` (regla 19).

## 12. Revisión

**Revisión del 2026-12-08.**
**Decisiones de Andrés, 2026-12-09** («sí, todas recomendadas» a las 6 preguntas de la sección 11):

1. **Lista de precios:** gana el menor de los dos (lista base con su escala frente a la lista del cliente); si empatan, cuenta como de la lista del cliente. Es lo que ya hace `elegirPrecio`. Se corrigió `docs/modelo-datos.md`.
2. **Quién asigna la lista:** solo `admin`. La encargada la pide. Cuando exista el rol `comercial`, se le agrega la acción por migración.
3. **Duplicados:** solo detectar y avisar (reglas 15 a 18). No se fusionan fichas ni se crea `clientes.fusionar`; la ficha sobrante se desactiva.
4. **Contacto:** `clientes.ver_contacto` para `admin`, `encargada` y `ventas_online`, con la tabla de datos de la sección 5.
5. **Correo del comprobante:** se guarda en la ficha solo con una segunda casilla opcional en el cobro («Guardar este correo en la ficha del cliente»); nunca con VARIOS. Deja fila en el historial de contacto (entrega 3c).
6. **Matriz `clientes.*`:** la de la sección 5: `gestionar` sin cambio, nuevas `ver`, `ver_contacto` y `editar`; `asignar_lista` y `exportar` solo `admin`; editar el documento de una ficha sin ventas ni pedidos, solo `admin`. `pedidos.crear` sigue autorizando el alta mínima del pedido.

Con esto la spec queda lista para que Andrés apruebe los casos de prueba (sección 10) y empiece la entrega 1.

**Pendientes para la coordinadora** (viven fuera de `clientes.md`; esta entrega no los edita):

1. **Contradicción de la lista de precios:** `docs/modelo-datos.md` (sección `precio`, «Cómo se elige el precio») dice que la lista del cliente reemplaza a la base; `pos.md`, `catalogo.md` y el código dicen «el menor de los dos». Corregir `modelo-datos.md` cuando Andrés responda la pregunta 1.
2. **Identificadores de etapa:** `docs/roadmap-tienda.md` llama E5 al módulo de clientes y E5c al CRM; `docs/roadmap-maestro.md` (borrador **sin fusionar**: existe solo como archivo sin seguimiento en la carpeta principal del repo, no en `main`) usa D1 (esta spec y `crm.md`), D2 (clientes, migración 0032) y D3 (CRM mínimo). Esta spec usa **E5**; cuando el borrador se apruebe, hay que decidir qué nomenclatura queda.
3. **Pausa del CRM:** `docs/roadmap-tienda.md` pone E5c «con datos reales del piloto (6 a 8 semanas)» y `docs/ESTADO.md` mantiene en pausa `analisis.md` por esa misma razón (decisión de Andrés del 2026-11-27; ESTADO no nombra E5c). El borrador de `roadmap-maestro.md` (línea 8) levanta la pausa de `analisis.md` y de E5c y las programa sobre datos de demo. No lo decido: se señala. Esta spec solo cubre E5 y no depende de esa decisión.
4. **`docs/modulos/acceso.md`:** su matriz tiene `clientes.gestionar` como «registrar y editar al vender» y no tiene columna `ventas_online` (el rol se creó el 2026-11-28). La entrega 2 la actualiza con las acciones nuevas que Andrés apruebe.
5. **`docs/negocio.md`** (sección «Precios y descuentos») describe «listas de precio por cliente» en presente, y hoy no hay forma de asignarlas: se cumplirá con la entrega 3b. **`docs/ESTADO.md`** lo lista como pendiente («Asignar una lista de precios a un cliente») y debe actualizarse al fusionar esta spec y sus entregas.
6. **Mensaje de la caja:** `registrarClienteRapido` dice «búscalo por su número» incluso si la ficha está desactivada, y la búsqueda no la encuentra. Se corrige en la entrega 3c (regla 15); no se toca antes.

**Revisión manual del 2026-12-09** (roadmap maestro, entrega 1.2; Opus sobre lo que escribió Sonnet en #137 a #142). Se revisaron los permisos `clientes.ver`, `clientes.ver_contacto` y `clientes.editar` en `core` y en las pantallas, la migración 0032 y el manejo de datos personales (Ley 29733). Las pruebas del módulo y las del rol de la API pasan contra un PostgreSQL local.

_Bien:_ la autorización está en `core` y las pantallas solo ocultan; la ficha sin `ver_contacto` no trae el contacto (caso 27) y la búsqueda por teléfono lo exige también en pedidos; la caja recibe solo lo del comprobante y el nombre de la lista; la auditoría no guarda teléfono, correo, dirección ni fecha de nacimiento; el historial de contacto es de solo inserción (trigger, `REVOKE UPDATE` y sin `DELETE` desde la 0015); `aspire_api` y `aspire_analytics` no leen `cliente` ni el historial (caso 42); las casillas de consentimiento nacen desmarcadas; los `LIKE` escapan `%` y `_`.

_Corregido en este PR:_

1. **Consentimientos del alta sin auditoría (regla 24).** Si el cliente aceptaba marketing o la fecha de nacimiento al registrarse y luego los retiraba, la ficha borraba la fecha del consentimiento y ninguna fila decía que se había dado. Ahora la auditoría del alta nombra los consentimientos (`marketing_aceptado`, `fecha_nacimiento_aceptada`), sin la fecha de nacimiento.
2. **Duplicados con muchos homónimos (regla 15).** La búsqueda de candidatos tiene un tope de 50 filas sin orden: con más de 50 fichas del mismo nombre, la del mismo documento podía quedar fuera y el alta caía en la restricción única con el mensaje genérico, sin el «pide que lo reactiven». Ahora esa ficha va primero.
3. **Prueba de la matriz:** quien tiene `clientes.editar` tiene también `clientes.ver` y `clientes.ver_contacto` con el mismo alcance (el formulario de edición muestra y escribe el contacto). Protege el día en que se agregue `comercial`.
4. Un comentario desactualizado de `registrarClienteParaPedido` (decía que `ventas_online` no tiene `clientes.gestionar`).

_Anotado, sin arreglo en este PR:_

1. **La 0032 llena mal `nombre_busqueda` con «ñ».** En el `translate` del relleno faltan letras en el destino y la `ñ` pasa a `u` («Núñez» queda `nuuez`), mientras `core` la vuelve `n`. Solo afecta a los clientes que ya existían al aplicar la 0032: no se encuentran por nombre ni avisan como homónimos hasta que alguien edita su ficha. Como la base de producción aún no existe, nace sin clientes y no se afecta; en una base local con clientes anteriores basta editar o una actualización de una línea. Si el piloto tiene clientes reales anteriores a la 0032, la corrige la próxima migración que toque `cliente` (la 0032 no se edita: regla de oro 6).
2. **Errores de la base con datos personales en los logs** (de todo el ERP, no solo de clientes). Un error inesperado de Drizzle (`DrizzleQueryError`) lleva en su mensaje los parámetros de la consulta: DNI, teléfono, correo, dirección o fecha de nacimiento. `ejecutar` lo deja pasar (bien: no se traga) y Next lo escribe en el log del servidor. Va contra `seguridad.md` («nunca datos personales en logs»). Propuesta: limpiar `params` en un solo punto (`instrumentation.ts` de Next y el worker) antes de producción; anotarlo en el roadmap maestro.
3. **La base no impide cambiar `canal_origen`, `local_origen_id` ni `created_by`** (regla 6: «no cambia»): lo asegura solo `core`. Riesgo bajo; si se quiere la segunda barrera, un `REVOKE UPDATE` por columna en una migración futura.
4. **Derecho de cancelación (regla 10):** sigue pendiente con el CRM. Al anonimizar habrá que tratar también `cliente_contacto_historial`, que hoy guarda los valores anteriores para siempre y no se puede borrar (trigger).

## 13. Fusión de fichas duplicadas (ola 8, entrega 8.1; migración 0050)

**Estado:** **aprobada por Andrés el 2026-12-16** (FU-P1 a FU-P6 tal como se proponen y casos FC-01 a FC-20; sección 13.9).

### 13.1 Qué registra y qué decisión ayuda a tomar

**Registra** que dos fichas eran la misma persona o empresa, quién lo decidió, cuándo y qué se movió de una a otra. **Ayuda a decidir** con el historial completo: un cliente partido en dos fichas aparece en el CRM como «ocasional» en las dos cuando en realidad es «frecuente», y su ticket, su margen y sus puntos salen mal. Indicador nuevo en `core/clientes`: **fichas fusionadas por mes** (si crece, el alta en caja está creando duplicados y hay que corregir el proceso, no solo fusionar).

### 13.2 Palabras

- **Ficha que queda** (destino): la que sigue activa y recibe todo.
- **Ficha absorbida** (origen): la que se une a la que queda. No se borra: queda desactivada, con la marca «unida a» la que queda.

### 13.3 Reglas

**Quién y cuándo**
F1. **Solo `admin`** fusiona, con el permiso nuevo `clientes.fusionar` (FU-P1). La encargada y `ventas_online` ven el aviso de posible duplicado y se lo piden al admin.
F2. **Se elige a mano qué ficha queda.** La pantalla propone como ficha que queda la de **más compras** (si empatan, la más antigua), y el admin la puede cambiar.
F3. **Se pueden unir dos fichas a la vez.** Para unir tres, se hacen dos fusiones.

**Qué no se puede fusionar (bloqueos)**
F4. **VARIOS** no se fusiona nunca, ni como origen ni como destino.
F5. **Una ficha ya absorbida** no se vuelve a usar como origen ni como destino (`CLIENTE_YA_FUSIONADO`); se usa la ficha que la recibió. La ficha que queda debe estar activa (`CLIENTE_INACTIVO`: se reactiva antes); la absorbida puede estar desactivada (suele ser la sobrante). _Agregado al programar las reglas (8.1a, 2026-12-16)._
F6. **Con algo abierto no se fusiona** (`CLIENTE_CON_PENDIENTES`): un pedido por chat en `nuevo`, `por_pagar` o pagado sin entregar; un pedido web sin cerrar; un canje de puntos reservado; o un pedido de aprobación pendiente. El mensaje dice cuál es, para cerrarlo primero. Así no se mueve nada que esté a medio camino (FU-P3).
F7. **Persona y empresa no se mezclan:** un RUC que empieza en `20` solo se fusiona con otro RUC `20`.
F8. **DNI y su RUC `10` no se fusionan** (FU-P2): son la misma persona, pero los dos documentos son válidos y siguen recibiendo comprobantes (boleta con el DNI, factura con el RUC). Si se fusionan, la caja ya no podría emitir con el documento absorbido (regla F16).
F9. **Dos vínculos web distintos** («Mis compras», cuentas web diferentes en cada ficha) bloquean la fusión (`VINCULOS_WEB_DISTINTOS`): no se sabe cuál cuenta es de la persona. Se desvincula una desde su ficha y luego se fusiona.

**Qué se mueve a la ficha que queda (todo en una transacción)**
F10. **Historial de compras y pedidos:** las ventas, los pedidos por chat, los pedidos web, los usos de cupón, las aprobaciones y los contactos del CRM de la ficha absorbida pasan a la que queda. _Cambio al programar (8.1b, 2026-12-16):_ el **historial de cambios de contacto** se queda en la ficha absorbida. Si pasara, el correo al que se mandan los códigos de «Mis compras» y de puntos (el último que puso el ERP, `mis-compras.md` regla 3) podría volverse el de la absorbida aunque la ficha que queda conserve el suyo. Los cambios que hace la fusión (F13) sí dejan su fila en la ficha que queda. **Los comprobantes no cambian:** cada comprobante guarda su propia copia del documento y del nombre con los que se emitió (regla de oro 4); solo cambia a qué ficha pertenece la venta.
F11. **Puntos:** si solo la absorbida tiene cuenta de puntos, la cuenta pasa a la que queda. Si las dos tienen cuenta, los movimientos de la absorbida pasan a la cuenta de la que queda **con sus fechas originales** (así «por liberar», los 7 días y el vencimiento de 12 meses se siguen calculando igual) y la cuenta absorbida queda cerrada. El saldo de la que queda es la suma de los dos (FU-P4). Si una de las dos estaba retirada del programa y la otra no, la que queda sigue inscrita; si la que queda estaba retirada, sigue retirada y el saldo positivo que llega se pierde con un movimiento «retiro» (como PP-2).
F12. **Vínculo web:** si solo la absorbida tiene vínculo, pasa a la que queda. Los códigos de «Mis compras» y de canje vigentes de la absorbida quedan anulados. Además, su correo deja de ser verificable: no recibe códigos nuevos (agregado al programar).
F13. **Datos de la ficha:** el documento, el nombre y la lista de precios son los de la ficha que queda. Teléfono, correo y dirección: el admin elige, campo por campo, cuál conservar (por defecto, el de la que queda; si está vacío, el de la absorbida). Cada dato que cambia deja su fila en el historial de contacto (regla 22), con origen `erp`.
F14. **Consentimientos (Ley 29733):** se conservan los de la ficha que queda. Los de la absorbida **no se copian** (FU-P5): si la que queda no aceptó marketing o no dio su fecha de nacimiento, se le pregunta de nuevo. La fecha de nacimiento de la absorbida no se copia.
F15. **La ficha absorbida** queda desactivada, con `fusionada_en_id` (la que queda), quién y cuándo. Conserva su documento y su nombre (para que su rastro y sus comprobantes se entiendan) y su lista de precios se quita.

**Después de fusionar**
F16. **Buscar el documento absorbido** en la caja, en pedidos o en la lista de clientes muestra «Este documento se unió a la ficha de <nombre> (<documento>)» y lleva a esa ficha. La caja no emite con el documento absorbido: si la persona lo vuelve a dar, la vendedora usa la ficha que queda (con su documento).
F17. **El CRM, los puntos y Análisis** se recalculan solos: todo se lee de las ventas, que ya apuntan a la ficha que queda. El cupón con límite por documento cuenta los usos de las dos fichas juntas desde la fusión. Como cada uso de cupón guarda el documento con que se usó, el límite suma los usos de todos los documentos unidos (función `documentos_unidos` de la 0050, que también lee la API para el pedido web).
F18. **No hay botón de deshacer** (FU-P6). La fusión guarda la lista exacta de lo que movió (tabla de la regla F20), así que si hubo un error, un admin la puede revertir con una tarea aparte y revisada.
F19. **Auditoría:** una fila `cliente.fusionar` con las dos fichas, quién y cuántas filas se movieron por tipo. Sin teléfono, correo, dirección ni fecha de nacimiento (regla 23).

### 13.4 Modelo de datos (migración 0050)

F20. Tabla nueva **`cliente_fusion`** (solo inserción): `id`, `origen_id`, `destino_id`, `fusionado_por`, `fusionado_en`, `motivo` (texto, obligatorio, 5 a 300 caracteres) y `movidos` (jsonb con los ids movidos por tabla). `REVOKE UPDATE, DELETE` para `aspire_app`.
F21. En `cliente`: `fusionada_en_id` (uuid, nulo) con su check: si tiene valor, la ficha está inactiva y no apunta a sí misma.
F22. **Cómo se mueven las filas:** `venta`, `cupon_uso` y `puntos_movimiento` no admiten `UPDATE` de la app (son inmutables). La migración crea una función `SECURITY DEFINER` estrecha, `erp.fusionar_cliente(origen, destino, usuario, motivo, campos)`, con `EXECUTE` solo para `aspire_app`, que solo cambia la columna `cliente_id` (o `cuenta_id` en los puntos) de las filas del origen y nada más. Las reglas y los bloqueos (F1 a F19) viven en `core/clientes` y se vuelven a comprobar dentro de la función con candado de las dos fichas (para que dos fusiones a la vez no se crucen).
F23. Permiso `clientes.fusionar` solo para `admin`, en la matriz de `core/acceso/permisos.ts` (los permisos viven en el código, no en la base; corregido en la 8.1a).

### 13.5 Pantalla

- En la ficha del cliente, para `admin`, botón **«Unir con otra ficha»**. También aparece junto al aviso de posible duplicado (regla 16).
- Paso 1: buscar la otra ficha. Paso 2: las dos lado a lado (documento, nombre, compras, total, puntos, vínculo web, contacto) con la ficha que queda marcada y los campos de contacto para elegir. Paso 3: motivo y confirmar («Esto no se puede deshacer desde la pantalla»).
- La ficha absorbida muestra un aviso arriba: «Unida a <nombre> el <fecha> por <usuario>», con enlace.

### 13.6 Casos de prueba (FC)

Fichas de ejemplo: **A** = DNI 41234567, «Rosa Quispe», 5 ventas. **B** = DNI 41234576 (dígitos invertidos al registrar), «Rosa Quispe Mamani», 2 ventas.

| Caso  | Entrada                                                                    | Resultado esperado                                                                                         |
| ----- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| FC-01 | Admin une B en A                                                           | B inactiva con `fusionada_en_id` = A; A tiene 7 ventas; los 2 comprobantes de B siguen con el DNI 41234576 |
| FC-02 | Encargada intenta unir B en A                                              | `SIN_PERMISO`                                                                                              |
| FC-03 | Unir con VARIOS (origen o destino)                                         | `CLIENTE_VARIOS`                                                                                           |
| FC-04 | Unir A consigo misma                                                       | `MISMA_FICHA`                                                                                              |
| FC-05 | Unir B (ya absorbida) en otra ficha C                                      | `CLIENTE_YA_FUSIONADO`                                                                                     |
| FC-06 | B tiene un pedido por chat `por_pagar`                                     | `CLIENTE_CON_PENDIENTES`, «Pedido P-… por pagar»                                                           |
| FC-07 | A tiene un canje de puntos reservado                                       | `CLIENTE_CON_PENDIENTES`                                                                                   |
| FC-08 | Unir un RUC `20` con un DNI                                                | `PERSONA_Y_EMPRESA`                                                                                        |
| FC-09 | Unir DNI 41234567 con RUC 10412345678                                      | `DNI_Y_SU_RUC` (FU-P2)                                                                                     |
| FC-10 | Solo B tiene cuenta de puntos (300 disponibles)                            | La cuenta pasa a A; A tiene 300 disponibles                                                                |
| FC-11 | A tiene 500 disponibles; B tiene 300 disponibles y 100 ganados hace 3 días | A: 800 disponibles y 100 por liberar, que se liberan en 4 días; la cuenta de B queda cerrada               |
| FC-12 | B compró hace 11 meses y nunca más; A compró hace 2 meses                  | Tras fusionar, el vencimiento de 12 meses se mide desde la compra de hace 2 meses (la última de las dos)   |
| FC-13 | A estaba retirada del programa y B tenía 300                               | A sigue retirada; los 300 se pierden con movimiento «retiro»                                               |
| FC-14 | B tenía usado 1 vez UNOXDNI; A no                                          | Después, A no puede usar UNOXDNI (ya cuenta 1 uso)                                                         |
| FC-15 | Solo B tiene vínculo web                                                   | El vínculo pasa a A; la web ve las compras de las dos fichas                                               |
| FC-16 | A y B con vínculos web a cuentas distintas                                 | `VINCULOS_WEB_DISTINTOS`                                                                                   |
| FC-17 | A sin teléfono; B con teléfono; el admin no cambia nada                    | A toma el teléfono de B; una fila en el historial de contacto                                              |
| FC-18 | B aceptó marketing; A no                                                   | A sigue sin marketing                                                                                      |
| FC-19 | Dos fusiones a la vez: B en A y A en B                                     | Una gana; la otra falla con `CLIENTE_YA_FUSIONADO`                                                         |
| FC-20 | La caja busca el DNI 41234576                                              | «Este documento se unió a la ficha de Rosa Quispe (DNI 41234567)»; no deja vender con B                    |

### 13.7 Entregas

- **8.1a** (Opus): reglas puras de la fusión en `core/clientes` con TDD sobre FC-01 a FC-20.
- **8.1b** (Opus): migración 0050, función `fusionar_cliente`, servicio y pruebas de integración.
- **8.1c** (Sonnet, revisa Opus): pantalla «Unir con otra ficha», aviso en la ficha absorbida y mensaje de la regla F16 en caja y pedidos.
- Revisión manual: sí (permisos, datos personales, puntos).

### 13.8 Preguntas para Andrés

**FU-P1. ¿Quién fusiona?** **Propuesta:** solo `admin`. Mover ventas y puntos de una persona a otra es delicado; si se une a dos personas distintas, una ve las compras y los puntos de la otra.

**FU-P2. ¿Se une el DNI con su RUC 10?** Ejemplo: Rosa compra con boleta (DNI 41234567) y a veces pide factura con su RUC 10412345678; hoy son dos fichas. **Propuesta:** no se fusionan, porque los dos documentos siguen recibiendo comprobantes. Más adelante el CRM podría sumarlas como «misma persona» sin fusionar.

**FU-P3. ¿Se fusiona con pedidos o canjes abiertos?** **Propuesta:** no; primero se cierran (se entrega, se cancela o vence). Así no se mueve una reserva a medio camino.

**FU-P4. ¿Se suman los puntos?** Ejemplo: A tiene 500 puntos y B tiene 300. **Propuesta:** sí, A queda con 800, y los movimientos conservan sus fechas para que «por liberar» y el vencimiento sigan igual (FC-11, FC-12). _Esto toca dinero (los puntos son un pasivo)._

**FU-P5. ¿Se copian los consentimientos?** Ejemplo: B aceptó recibir promociones y A no. **Propuesta:** no se copian; se le vuelve a preguntar. Si las fichas resultaran ser de personas distintas, copiarlos sería usar un consentimiento que esa persona no dio.

**FU-P6. ¿Se puede deshacer?** **Propuesta:** sin botón; la fusión guarda la lista de lo que movió y, si hubo error, se revierte con una tarea revisada.

### 13.9 Revisión

- **2026-12-16:** Andrés aprueba la sección 13 con las propuestas FU-P1 a FU-P6 tal como están y los casos FC-01 a FC-20 («ok», tras la recomendación).

## 14. Derecho de cancelación del titular (ola 8, entrega 8.4)

**Estado:** **aprobada por Andrés el 2026-12-16** (CA-P1 a CA-P6 tal como se proponen y casos CA-01 a CA-14; sección 14.6). Pendiente: que un abogado confirme el plazo y lo que se conserva (CA-P2).

### 14.1 Qué registra y qué decisión ayuda a tomar

**Registra** cada solicitud de cancelación (supresión) de datos personales que hace un cliente: cuándo llegó, por qué canal, quién la atendió, cuándo y qué se borró. Cumple la Ley 29733 y su reglamento (DS 016-2024-JUS), que reemplaza la regla 10 («se desactiva»). **Ayuda a decidir:** cuántas solicitudes llegan y si se responden a tiempo (indicador «solicitudes vencidas sin atender», que debe ser cero).

### 14.2 Reglas

**Solicitud**
C1. **Solo `admin`** registra y ejecuta la cancelación, con el permiso nuevo `clientes.cancelar_datos` (CA-P1). Cualquiera que reciba el pedido (en tienda, por chat o correo) se lo pasa al admin.
C2. **Se registra la solicitud** en la ficha: fecha en que llegó, canal (`tienda`, `chat`, `correo`, `web`) y cómo se verificó que es el titular (texto corto, sin copiar el documento escaneado). Desde ese momento corre el plazo de respuesta (parámetro, CA-P2) y la ficha muestra cuántos días quedan.
C3. **Aviso en el encabezado** del admin mientras haya solicitudes sin atender, en rojo si ya pasó el plazo.

**Bloqueos (se resuelven antes de anonimizar)**
C4. **Con algo abierto no se anonimiza** (`CLIENTE_CON_PENDIENTES`, igual que la fusión F6): pedido por chat o web sin cerrar, canje reservado, aprobación pendiente.
C5. **Saldo de nota de crédito vigente:** es plata del cliente. La pantalla lo muestra y pide confirmar que se le informó (y, si se le devuelve, eso se hace antes por el camino normal). Con «confirmar», el saldo sigue en la nota (que no se borra) pero ya no se puede buscar por cliente (CA-P4).
C6. **VARIOS** no se anonimiza.

**Qué se borra (anonimizar, en una transacción)**
C7. **Ficha:** nombre → «Cliente anonimizado», teléfono, correo, dirección, fecha de nacimiento, campos de búsqueda y consentimientos → vacíos; lista de precios quitada; ficha desactivada con `anonimizada_en` y `anonimizada_por`. El documento: ver CA-P3.
C8. **Historial de contacto** (regla 22) y **contactos del CRM:** se borran los valores (teléfono, correo, dirección, notas); queda la fila con la fecha y quién, para que se vea que hubo cambios sin decir cuáles.
C9. **Pedidos por chat y web cerrados:** nombre, teléfono, dirección y referencia de entrega se vacían. Quedan los montos, los productos y el estado.
C10. **Puntos:** la cuenta se cierra; el saldo positivo se pierde con un movimiento «retiro» (como PP-2). **Vínculo web** cerrado y códigos vigentes anulados. La tienda web recibe un evento para borrar lo suyo (CA-P5).

**Qué se conserva (obligación legal)**
C11. **Comprobantes y notas de crédito** no se tocan: llevan su copia del documento, nombre y dirección, y SUNAT exige conservarlos (regla de oro 4). Las ventas siguen apuntando a la ficha anonimizada, así el stock, el margen y Análisis no cambian.
C12. **Auditoría:** una fila `cliente.cancelar_datos` con la ficha, quién, cuándo y cuántas filas se vaciaron por tipo. Sin ningún dato personal. La solicitud (C2) queda guardada como constancia.
C13. **No se deshace.** La pantalla pide escribir «ANONIMIZAR» para confirmar.
C15. **Fichas unidas (decidido por Andrés el 2026-12-16):** anonimizar una ficha anonimiza también, en la misma transacción, las fichas duplicadas que se le unieron (fusión, sección 13): son la misma persona y conservan sus datos.
C14. **Después:** la ficha no aparece en búsquedas ni en el CRM. Si la persona vuelve a comprar, se crea una ficha nueva (depende de CA-P3).

### 14.3 Modelo de datos (migración, CA-P6)

- Tabla **`cliente_solicitud_cancelacion`** (solo inserción salvo `atendida_en`/`atendida_por`): cliente, recibida_en, canal, verificación, registrada_por.
- En `cliente`: `anonimizada_en`, `anonimizada_por`; check: anonimizada ⇒ inactiva y sin contacto.
- El historial de contacto, `cliente_contacto`, `pedido_mensaje` y `pedido_web` no admiten esos `UPDATE` hoy: una función `SECURITY DEFINER` estrecha, `erp.anonimizar_cliente(cliente, usuario)`, solo vacía esas columnas. Las reglas viven en `core/clientes`.

### 14.4 Casos de prueba (CA)

| Caso  | Entrada                                                                | Resultado esperado                                                                                                                             |
| ----- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| CA-01 | Admin registra la solicitud de Rosa (DNI 41234567) recibida por correo | Fila de solicitud; la ficha muestra «Quedan N días»                                                                                            |
| CA-02 | Encargada intenta anonimizar                                           | `SIN_PERMISO`                                                                                                                                  |
| CA-03 | Rosa tiene un pedido por chat por pagar                                | `CLIENTE_CON_PENDIENTES`                                                                                                                       |
| CA-04 | Rosa tiene S/ 40.00 de saldo en una nota vigente, sin confirmar        | No deja seguir hasta confirmar que se le informó                                                                                               |
| CA-05 | Anonimizar a Rosa con 5 ventas                                         | Ficha «Cliente anonimizado», sin contacto ni consentimientos, inactiva; las 5 ventas siguen; los 5 comprobantes con su DNI y nombre originales |
| CA-06 | Rosa tenía 3 cambios de teléfono en el historial                       | 3 filas con fecha y usuario, sin valores                                                                                                       |
| CA-07 | Rosa tenía 300 puntos                                                  | Movimiento «retiro» de 300; cuenta cerrada                                                                                                     |
| CA-08 | Rosa tenía vínculo web                                                 | Vínculo cerrado; evento a la tienda                                                                                                            |
| CA-09 | Un pedido por chat entregado de Rosa                                   | Sin nombre, teléfono ni dirección; montos y productos iguales                                                                                  |
| CA-10 | Buscar «Rosa» o su teléfono en clientes, pedidos o CRM                 | No aparece                                                                                                                                     |
| CA-11 | Análisis de margen del mes antes y después                             | Mismos totales                                                                                                                                 |
| CA-12 | La auditoría y los logs                                                | Sin nombre, teléfono, correo ni dirección                                                                                                      |
| CA-13 | Solicitud sin atender y pasa el plazo                                  | Aviso en rojo para el admin                                                                                                                    |
| CA-14 | Anonimizar VARIOS                                                      | `CLIENTE_VARIOS`                                                                                                                               |

### 14.5 Preguntas para Andrés

**CA-P1. ¿Quién la atiende?** **Propuesta:** solo `admin`. Es irreversible.

**CA-P2. ¿Qué plazo de respuesta?** El reglamento fija un plazo en días hábiles para responder la cancelación. **Propuesta:** un parámetro con el plazo que confirme el abogado (lo dejamos en 10 días hábiles mientras tanto) y el aviso de C3.

**CA-P3. ¿Qué pasa con el documento de la ficha?** Ejemplo: Rosa pide que la borren y en un año vuelve a comprar con su DNI. **Propuesta:** el documento de la ficha se reemplaza por una marca sin datos, así Rosa puede volver como cliente nueva y la ficha no guarda su DNI. Su DNI sigue solo en los comprobantes, que la ley obliga a conservar. La otra opción (conservarlo para reconocerla) guarda un dato que pidió borrar.

**CA-P4. ¿Y su saldo de nota de crédito?** **Propuesta:** se le informa antes; la nota sigue valiendo (es su plata) y la puede usar presentándola, aunque ya no se busque por su nombre.

**CA-P5. ¿La web también borra?** **Propuesta:** sí, el ERP manda un evento `cliente_anonimizado` y Aspire-Shop borra su cuenta y datos (se programa en ese repo, con tu sí).

**CA-P6. Migración.** Necesita una (tabla de solicitudes y la función). **Propuesta:** la **0053**, después del seguimiento del CRM; la contabilidad pasa a la **0054+**.

### 14.6 Revisión

- **2026-12-29:** Andrés aprueba la sección 14.8 («Apruebo todo»): propuestas CA-P7 a CA-P13 tal como están y casos CA-19 a CA-43, incluidos los de dinero (CA-26 a CA-30, pago tardío de un pedido anonimizado). CA-P12 cambia CA-P5 y C10: solo se manda borrar una cuenta web verificada, o la que el admin marque. La migración es la 0064 y la contabilidad pasa a la 0065+. Los plazos de 30 días y 12 meses quedan por confirmar con un abogado.
- **2026-12-29:** Andrés aprueba la migración 0063 con los casos CA-15 a CA-18 («Apruebo la 0063»): la cuenta web del pedido queda vacía solo si se anonimizó, y los correos se vacían por lo que los originó (14.7). No cubre lo que 14.7 deja fuera.
- **2026-12-16 (tarjeta, «Sí, todas juntas»):** al anonimizar se anonimizan también las fichas unidas a la que se anonimiza (C15).
- **2026-12-16:** Andrés aprueba la sección 14 con las propuestas CA-P1 a CA-P6 tal como están (plazo provisional de 10 días hábiles como parámetro) y los casos CA-01 a CA-14 («ok», tras la recomendación). La migración es la 0053 y la contabilidad pasa a la 0054+.

### 14.7 Clientas de la tienda web (aprobada por Andrés el 2026-12-29)

**El error.** Anonimizar fallaba con cualquier clienta que tenga un pedido web pagado alguna vez: la función de la 0053 vacía `pedido_web.cliente_web_id`, que es obligatorio. No se borra nada (la transacción se revierte) y la solicitud no se puede completar.

**Qué cambia (migración 0063):**

1. **La cuenta web del pedido queda vacía**, y la base solo lo permite en un pedido anonimizado. Se descarta poner un uuid al azar: parecería una cuenta real. Quien busca por esa columna (los puntos por la web) no encuentra el pedido, que es lo que se quiere.
2. **Los correos se vacían por lo que los originó** (sus pedidos web, sus cobros, sus códigos y su cuenta de puntos), además de por el correo de la ficha. Antes, si cambió de correo entre dos pedidos, los correos del primero conservaban la dirección anterior y, si estaban pendientes, seguían en la cola.

| Caso  | Entrada                                                         | Resultado esperado                                                                                                    |
| ----- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| CA-15 | Lucía tiene un pedido web despachado                            | Se anonimiza: el pedido queda sin nombre, documento, contacto, dirección ni cuenta web; estado, total y venta iguales |
| CA-16 | Su pedido web se pagó y luego se canceló                        | Igual que CA-15                                                                                                       |
| CA-17 | Compró dos veces con correos distintos                          | Ningún correo de los dos pedidos conserva destinatario; los pendientes no salen                                       |
| CA-18 | La app intenta vaciar la cuenta web de un pedido sin anonimizar | La base lo rechaza                                                                                                    |

**Queda fuera (otra entrega, con sus propios casos):** pedidos web que nunca se pagaron (no tienen ficha y conservan nombre, documento, correo, teléfono y dirección), el documento en `cupon_uso`, el contacto en `garantia_caso`, y avisar a la tienda de la cuenta usada en un pedido cuando la ficha ya existía de antes. Se resuelve en 14.8.

### 14.8 Lo que faltó borrar (aprobada por Andrés el 2026-12-29)

**Estado:** **aprobada por Andrés el 2026-12-29**: reglas C16 a C30, propuestas CA-P7 a CA-P13 tal como están y casos CA-19 a CA-43. Pendiente: que un abogado confirme los plazos y lo que se conserva, junto con CA-P2.

**Construido:** reglas y contrato (PR 311), base, servicios y tarea diaria (PR 312, migración 0064) y pantallas (2026-12-29).

- **Pantallas (solo admin):** «Borrado de datos», en Ventas y caja, registra y atiende las solicitudes de quien no tiene ficha. La ficha del cliente muestra ahora qué más se borra, los cupones que podría volver a usar, y los pedidos y cuentas por marcar; nada llega marcado.
- **Una cuenta que solo aparece en un pedido por marcar** se ofrece junto con él y no se acepta sola: después de borrar el pedido ya no habría cómo encontrarla.
- **El borrado automático sale apagado.** El worker cuenta cada día (5 a. m. de Lima) lo que ya cumplió su plazo y lo escribe en su registro; solo borra con `BORRADO_DATOS_AUTOMATICO=si`. Se enciende cuando el abogado confirme los plazos y se haya mirado ese número (CA-P13).
- **CA-16 cambia por C18:** un pedido pagado y cancelado se anonimiza cuando su devolución ya se envió, no antes.
- **La verificación** que escribe el admin en la solicitud se conserva al atenderla, como prueba de que se comprobó quién la pidió. No debe llevar el DNI ni el correo.
- **`pedido_anonimizado` sale retenido** (pedido por Andrés el 2026-12-29). La anonimización funciona igual, pero el evento queda pendiente en el outbox, sin gastar intentos ni frenar a los demás, hasta poner `TIENDA_ACEPTA_PEDIDO_ANONIMIZADO=si`; ahí sale todo lo guardado. Se enciende cuando la versión publicada de `Aspire-Shop` ya lo procese. Tampoco va en la reconciliación nocturna mientras siga pendiente. El worker escribe en su registro cuántos hay, al arrancar y una vez al día.

**Qué registra y qué decisión ayuda a tomar (ADR 0018).** Registra también las solicitudes de quien nunca llegó a tener ficha y cuántos pedidos y casos se vaciaron. Mantiene en cero las «solicitudes vencidas sin atender» sin dejar datos olvidados. Los totales, productos, distritos y estados se conservan, así que Análisis no cambia.

#### Lo que pasa hoy (verificado en el código)

1. **Pedidos web sin ficha.** `pedido_web.cliente_id` se llena recién al confirmar el pago, y la función de anonimizar busca los pedidos por esa columna. Un pedido vencido o cancelado sin venta conserva nombre, documento, correo, teléfono y dirección, sin plazo. Además:
   - La solicitud exige una ficha (`cliente_solicitud_cancelacion.cliente_id` es obligatorio): quien nunca pagó **no puede ni registrarse** como solicitante.
   - **Un pedido web esperando pago no frena la anonimización**, aunque C4 lo pide: se busca por ficha y todavía no la tiene. Si la clienta paga minutos después, se crea otra ficha con todos sus datos.
   - Si solo se vaciaran esos pedidos, un **pago tardío** (regla 6 de `pago-web.md`) con stock crearía la ficha «Cliente anonimizado» con DNI 00000000 y emitiría una **boleta real a SUNAT con ese DNI**. Una factura no saldría: su RUC en ceros no es válido y el cobro quedaría «a revisar».
2. **Cupones.** `cupon_uso` guarda tipo y número de documento de cada uso, en caja, chat y web. El límite por documento se cuenta con ese dato. Anonimizar no toca la tabla.
3. **Garantías.** `garantia_caso` guarda **siempre** un teléfono, también si la venta tiene ficha, y además el nombre si la venta fue sin cliente. Anonimizar no lo toca, y un caso abierto tampoco lo frena. La base impide cambiar un caso cerrado o anulado, y exige un teléfono de 6 a 20 caracteres.
4. **Aviso a la tienda.** `cliente_anonimizado` sale para la cuenta guardada en la ficha y para las que se vincularon con el código de «Mis compras». La cuenta usada en un pedido no recibe aviso si la ficha ya existía. Al revés hay un **riesgo actual**: si la ficha **nació** de un pedido web, guarda la cuenta de ese pedido sin que nadie la haya verificado, y anonimizar manda borrar esa cuenta aunque sea de otra persona.

#### Reglas

**Solicitud sin ficha**
C16. **Se puede registrar una solicitud sin ficha**, con el documento o el correo de la persona (o el número del caso de garantía). Esos datos se guardan solo mientras está pendiente; al atenderla se vacían y quedan la fecha, el canal, quién la atendió y cuántas filas se vaciaron. Mismo permiso (C1), plazo y aviso (C2, C3) que hoy. Si el documento sí tiene ficha, la solicitud va a la ficha.

**Pedidos web sin ficha**
C17. **Se buscan por documento** (tipo y número, exactos): todos los pedidos web sin ficha con ese documento se vacían junto con la ficha y sus fichas unidas. No importa qué cuenta los hizo. Los pedidos con **el mismo correo y otro documento** se muestran aparte, sin marcar: el admin los marca solo si comprobó que son de la misma persona.
C18. **Se frena** (`CLIENTE_CON_PENDIENTES`) si alguno de esos pedidos sigue esperando el pago, o si un pedido web de la persona, con o sin ficha, tiene un cobro sin procesar, un cobro «a revisar» sin resolver o una devolución que aún no se hizo (`pendiente` o `fallida`). Primero se cierra el dinero, mientras todavía hay a quién escribirle.
C19. **Se vacía lo mismo que en un pedido pagado** (14.7), incluidos sus correos y su cuenta web. Quedan número, productos, montos, distrito, estado y fechas.
C20. **Borrado automático.** Una tarea diaria vacía los pedidos vencidos o cancelados que **nunca tuvieron un cobro aprobado**, a los 30 días calendario (Lima) de vencer o cancelarse (CA-P8). Los que tuvieron un cobro aprobado y terminaron sin venta se vacían a los 12 meses de cerrado su último cobro o devolución. La tarea respeta C18 y deja en la auditoría solo cuántos vació.
C21. **Pago tardío de un pedido anonimizado:** el cobro queda **«a revisar»** con el motivo `anonimizado`. No crea ficha, venta ni comprobante, no reserva ni mueve stock y no manda correo. El admin devuelve el dinero en el panel de la pasarela y lo cierra como `devuelto` (`pago-web.md`, sección 12). Las reglas anteriores siguen primero: el aviso repetido, el rechazado y el monto o la moneda distintos. Un segundo cobro de un pedido que sí se pagó se sigue devolviendo solo, como hoy. Se reconoce un pedido anonimizado porque no tiene cuenta web (0063).

**Cupones**
C22. **El documento del uso se borra**; la fila queda con el cupón, el canal, el descuento y las fechas. El límite **total** de usos y el costo del cupón no cambian. El límite **por documento** vuelve a cero para esa persona (CA-P10). Se buscan los usos por ficha, por documento y por los pedidos que se vacían.
C23. Antes de confirmar, la pantalla lista los cupones vigentes con límite por documento que la persona podría volver a usar.

**Garantías**
C24. **Un caso abierto frena la anonimización** (`recibido`, `en_proveedor` o `respondido`): la tienda tiene su producto y necesita el teléfono para avisarle. Se cierra el caso, o se anula si fue un error de registro, y luego se anonimiza.
C25. **Con el caso cerrado o anulado se borran** el nombre y el teléfono. Quedan la venta, el producto, la serie, la falla, la resolución y los costos. La unidad fallada que sigue con el proveedor **no** frena: ese trámite no necesita a la clienta.
C26. **Borrado automático:** a los 30 días calendario de cerrar o anular el caso, aunque nadie lo pida (CA-P11).
C27. **La garantía del producto sigue valiendo.** Si la persona vuelve con su boleta o la serie, se abre un caso nuevo como en una venta sin cliente: nombre, teléfono y consentimiento, sin volver a llenar la ficha anonimizada.

**Aviso a la tienda** (cambia CA-P5 y C10)
C28. **Solo se manda borrar una cuenta verificada:** la que se vinculó con el código de «Mis compras», salvo que hoy esté vinculada a la ficha de otra persona. La cuenta guardada al crear la ficha desde un pedido deja de contar como verificada.
C29. **Las demás cuentas** usadas en sus pedidos se muestran al admin («1 cuenta web sin verificar»), sin marcar. Las marca solo si comprobó que la cuenta es de quien pide el borrado, por ejemplo porque escribió desde el correo de esa cuenta. Cada una muestra si también compró con otro documento.
C30. **Evento nuevo `pedido_anonimizado`**, uno por pedido web vaciado a pedido de la persona, con el id del pedido en la tienda y la fecha. La tienda borra de su copia el nombre, documento, correo, teléfono y dirección, y **no toca la cuenta**. Así el DNI de la madre desaparece y la cuenta de la hija sigue viva. El borrado automático (C20) no lo manda: el plazo de la copia de la tienda se decide en la spec de la tienda.

**Todo o nada:** la anonimización a pedido sigue siendo una sola transacción y no se deshace (C13).

#### Casos de prueba

Lucía tiene el DNI 45678912 y el correo lucia@example.com. Las fechas y horas son de Lima.

**Pedidos web sin ficha**

| Caso  | Entrada                                                                                                    | Resultado esperado                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CA-19 | Lucía no tiene ficha y tiene un pedido web vencido; el admin registra su solicitud con su DNI y la atiende | El pedido queda como en CA-15, sin ficha ni venta; la solicitud queda atendida y ya no guarda el DNI |
| CA-20 | Lucía tiene ficha por una compra en tienda y un pedido web cancelado por abandono                          | Una sola confirmación vacía la ficha y el pedido                                                     |
| CA-21 | Su pedido web espera el pago hasta las 10:30; se anonimiza a las 10:10                                     | `CLIENTE_CON_PENDIENTES`; no cambia nada. A las 10:31, ya vencido, sí se puede                       |
| CA-22 | Su pedido vencido tiene un cobro aprobado sin procesar, o uno «a revisar» sin resolver                     | `CLIENTE_CON_PENDIENTES` en los dos casos                                                            |
| CA-23 | Su pago tardío no tuvo stock y la devolución de S/ 99.90 está `pendiente`; luego pasa a `enviada`          | Primero `CLIENTE_CON_PENDIENTES`; después se anonimiza y la devolución conserva monto y transacción  |
| CA-24 | Hay un pedido vencido con el correo de Lucía y el DNI de su mamá                                           | Se muestra sin marcar; si el admin no lo marca, queda igual                                          |
| CA-25 | Dos pedidos con el DNI de Lucía hechos desde dos cuentas distintas                                         | Se vacían los dos                                                                                    |

**Pago tardío y borrado automático**

| Caso  | Entrada                                                                                            | Resultado esperado                                                                                                            |
| ----- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| CA-26 | Pedido vencido y anonimizado por S/ 99.90, con stock; llega un cobro aprobado de 9990 céntimos     | Cobro «a revisar» con motivo `anonimizado`; sin ficha, venta, comprobante, reserva, kardex ni correo; el pedido sigue vencido |
| CA-27 | Igual que CA-26, pero cancelado por abandono y sin stock                                           | Igual que CA-26: no se cancela otra vez ni se pide la devolución automática                                                   |
| CA-28 | El admin devuelve los S/ 99.90 de CA-26 y cierra el cobro como `devuelto` con la operación 123456  | Se cierra; no se manda correo y no hay error                                                                                  |
| CA-29 | Llega dos veces el aviso de CA-26                                                                  | Un solo cobro «a revisar»                                                                                                     |
| CA-30 | Pedido **pagado**, despachado y anonimizado; llega un segundo cobro con otra transacción           | `doble`: se pide su devolución completa, como hoy; la venta no cambia                                                         |
| CA-31 | Pedido vencido el 2027-01-10 a las 15:00, sin cobros; la tarea corre el 2027-02-08 y el 2027-02-09 | El 8 (día 29) sigue igual; el 9 (día 30) se vacía                                                                             |
| CA-32 | Igual que CA-31, con un cobro **rechazado** / con un cobro aprobado y devuelto el 2027-01-10       | El primero se vacía el 2027-02-09 / el segundo, el 2028-01-10                                                                 |
| CA-33 | La tarea corre dos veces el mismo día                                                              | La segunda no cambia nada                                                                                                     |

**Cupones**

| Caso  | Entrada                                                                                     | Resultado esperado                                                                                   |
| ----- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CA-34 | Lucía usó UNOXDNI (1 uso por documento) en la caja, con S/ 10.00 de descuento; se anonimiza | El uso queda `consumido`, sin documento y con S/ 10.00; la pantalla avisó que podría volver a usarlo |
| CA-35 | Después de CA-34, Lucía vuelve con su DNI y usa UNOXDNI                                     | Aplica: para el ERP es una clienta nueva                                                             |
| CA-36 | Cupón con 100 usos en total, los 100 usados, uno de Lucía; se anonimiza                     | Otra persona lo intenta: `CUPON_AGOTADO`                                                             |

**Garantías**

| Caso  | Entrada                                                                             | Resultado esperado                                                                    |
| ----- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| CA-37 | Lucía tiene ficha y un caso de garantía `en_proveedor`                              | `CLIENTE_CON_PENDIENTES` con el número del caso                                       |
| CA-38 | El caso se cerró como reparado; se anonimiza                                        | Sin teléfono; falla, resolución, costos y serie iguales                               |
| CA-39 | Compró sin cliente y su caso GR-000012 está cerrado; pide el borrado con ese número | Solicitud sin ficha; el caso queda sin nombre ni teléfono                             |
| CA-40 | Caso cerrado el 2027-01-10; la tarea corre el 2027-02-08 y el 2027-02-09            | El 8 sigue igual; el 9 queda sin nombre ni teléfono. Un caso abierto no se toca nunca |
| CA-41 | Lucía, ya anonimizada, vuelve con su boleta dentro del plazo de garantía            | Se abre el caso con nombre, teléfono y consentimiento; la ficha anonimizada no cambia |

**Aviso a la tienda**

| Caso  | Entrada                                                                                                                                      | Resultado esperado                                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| CA-42 | La hija compró con su cuenta y el DNI de su mamá; la mamá pide el borrado. Dos variantes: la ficha ya existía / la ficha nació de ese pedido | En las dos: la cuenta de la hija no recibe `cliente_anonimizado`; sale `pedido_anonimizado` por el pedido                 |
| CA-43 | Lucía tiene una cuenta vinculada con código y otra sin verificar, que el admin marca / no marca                                              | Sale `cliente_anonimizado` para las dos / solo para la vinculada. Si la vinculada hoy es de otra ficha, no sale para ella |

#### Preguntas para Andrés

**CA-P7. ¿Cómo encontramos los pedidos que nunca se pagaron?** Ejemplo: Lucía llenó el carrito, puso su DNI y dirección y no pagó. Hoy no aparece en Clientes. **Propuesta:** se buscan por su DNI, y el admin puede registrar su solicitud aunque no tenga ficha (C16, C17). Los que tengan su correo pero el DNI de otra persona solo se borran si el admin los marca. Buscar por la cuenta web sería peor: una hija puede comprar para su mamá desde la misma cuenta.

**CA-P8. ¿Se borran solos después de un tiempo?** Ejemplo: Lucía abandonó su pedido el 10 de enero y nunca escribe. **Propuesta:** sí, a los **30 días** si nunca se cobró nada. Si hubo un cobro que se devolvió, a los **12 meses**, por si reclama ese cargo de su tarjeta. Lo que se pierde: después de 30 días no se sabe quién abandonó, aunque sí cuánto, qué productos y de qué distrito. La alternativa es borrarlos solo si lo piden, y guardar sin límite datos de personas que nunca compraron.

**CA-P9. ¿Y si paga un pedido ya anonimizado?** Ejemplo: el pedido de Lucía venció, se borraron sus datos y llega el cobro de S/ 99.90. No sabemos a quién vender ni adónde enviar. **Propuesta:** queda «a revisar» y **tú lo devuelves en el panel de Izipay** (C21). Debería ser rarísimo, y es lo que ya aprobaste para un caso parecido (RV-16). La alternativa es que el ERP pida la devolución solo: más rápido para la clienta, pero es dinero que sale sin que nadie lo mire. **Toca dinero: pide tu aprobación expresa de CA-26 a CA-30.**

**CA-P10. ¿Aceptamos que un cupón se pueda volver a usar?** Ejemplo: Lucía usó un cupón de «uno por DNI» que le descontó S/ 10.00, pide el borrado y vuelve a comprar con el mismo cupón. **Propuesta:** sí, se acepta. Cada repetición cuesta un descuento, ella pierde sus puntos, el cupón vence y el total de usos se respeta. Es coherente con CA-P3: vuelve como clienta nueva. Alternativas: (b) conservar el DNI hasta que venza el cupón, que es guardar justo lo que pidió borrar, y sin límite si el cupón no vence; (c) guardar una huella cifrada del DNI, que mantiene el límite pero agrega una clave secreta que cuidar y sigue siendo un dato de ella.

**CA-P11. ¿Qué hacemos con los datos de una garantía?** Ejemplo: Lucía dejó un reloj fallado, está con el proveedor y pide que la borren. Si borramos su teléfono, no podemos avisarle que ya está listo. **Propuesta:** con el caso abierto no se anonimiza y se le explica por qué; al cerrarlo, sí. Y en todos los casos, el nombre y el teléfono se borran solos **30 días** después de cerrar, porque el permiso que dio era solo para avisarle de su garantía. Ese margen sirve si vuelve porque la reparación no quedó bien. La alternativa es borrarlos el mismo día del cierre.

**CA-P12. ¿A qué cuentas de la tienda les avisamos?** Ejemplo: la hija compró desde su cuenta con el DNI de su mamá, y la mamá pide el borrado. Hoy, si la ficha de la mamá nació de ese pedido, **se borraría la cuenta de la hija**. **Propuesta:** solo se borran las cuentas verificadas con el código; las demás, solo si tú las marcas (C28, C29). Los datos de la mamá se borran del pedido con el evento nuevo, sin tocar la cuenta (C30). Cambia lo que aprobaste en CA-P5. El evento nuevo se programa en los dos repos, **primero en Aspire-Shop**: una tienda con la copia anterior del contrato puede rechazar el lote entero de eventos (`tienda.md` 4.5b).

**CA-P13. Migración.** Necesita una: solicitudes sin ficha, buscar los pedidos por documento, vaciar cupones y garantías, y los permisos de la tarea diaria. **Propuesta:** la siguiente libre (hoy, la **0064**) y la contabilidad pasa a la **0065+**. No borra columnas. La primera corrida de la tarea vaciaría de una vez todo lo que ya pasó su plazo, así que antes de activarla se muestra cuántas filas son.

#### También visto, sin propuesta todavía

**Pedidos por chat sin ficha.** Un pedido por chat puede armarse con nombre y teléfono antes de elegir a la clienta (`pedido_mensaje.cliente_id` se exige recién al enviarlo a pago). Si se cancela así, conserva esos datos y anonimizar no lo encuentra. No tiene documento, así que habría que buscarlo por teléfono. Si Andrés quiere, entra en esta entrega con sus propios casos.

#### Entregas

1. Reglas puras con TDD y contrato del evento (Opus). 2. Aspire-Shop procesa `pedido_anonimizado` (sesión de ese repo). 3. Migración y servicios, con la tarea del worker (Opus). 4. Pantallas (Sonnet, revisa Opus). Se actualizan también `cupones.md` (P8: el uso puede quedar sin documento), `garantias.md` 11.3, `pago-web.md` (regla 6) y `tienda.md` (evento). Todo es **revisión manual**: datos personales y dinero.

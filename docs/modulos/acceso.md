# Módulo: acceso (autenticación, usuarios, roles y locales)

**Estado:** aprobado por Andrés el 2026-11-11.
**Roadmap:** V1, paso 3. **Tablas:** `docs/modelo-datos.md`, sección 4, y `auditoria.registro` (sección 11).

## 1. Objetivo
Que cada persona entre al ERP con su propio usuario, vea y haga solo lo que su rol y su tienda le permiten, y que todo cambio de usuarios y permisos quede auditado. También deja cargados los maestros que el resto de módulos necesita: empresa, locales, almacenes, cajas y series.

## 2. Alcance

**Entra en V1**
- Inicio y cierre de sesión con usuario y contraseña (Better Auth).
- Gestión de usuarios: crear, editar, asignar rol y locales, desactivar, reactivar, restablecer contraseña.
- Usuarios temporales con `vigente_hasta`.
- PIN de aprobación para `encargada` y `admin`.
- Matriz de permisos rol × local × acción, verificada en el servidor.
- Maestros: empresa (una fila), locales, almacenes (incluido el de tránsito), cajas y series.
- Cabeceras de seguridad, incluida CSP con nonce, y rate limiting en el login.
- Auditoría de usuarios, permisos y maestros.

**No entra**
- 2FA (Fase 2, antes de abrir la tienda virtual).
- Recuperar la contraseña por correo: la restablece el `admin`.
- Inicio de sesión con Google u otros proveedores.
- Ficha de trabajador y asistencia (Fase 2).

## 3. Inicio de sesión
- **Se entra con nombre de usuario o con correo**, en un solo campo "Usuario o correo": si el texto tiene `@` se busca por correo; si no, por usuario. El usuario (`mrojas`) es obligatorio y único; el correo es opcional, porque varias vendedoras no tienen o no usan uno. Se usa el plugin `username` de Better Auth.
- Better Auth exige un correo en cada usuario. A quien no tenga se le asigna uno interno que no recibe mensajes (`mrojas@sin-correo.aspire.invalid`); no sirve para entrar ni se muestra en pantalla.
- Contraseña de al menos 10 caracteres. Better Auth la guarda con hash; nunca pasa por nuestro código en texto plano fuera del formulario.
- **Contraseña inicial:** la define el `admin` al crear el usuario, y el usuario debe cambiarla en su primer ingreso (`debe_cambiar_clave`).
- **No puede entrar** quien esté `activo = false` o tenga `vigente_hasta` vencida (en hora de Lima). Se revisa al iniciar sesión y en cada solicitud, así una sesión abierta muere cuando vence el contrato o el `admin` desactiva al usuario.
- **Rate limiting:** 5 intentos fallidos seguidos bloquean al usuario 15 minutos (un ingreso correcto reinicia la cuenta). Además, 20 fallos por IP en 15 minutos, en memoria del servidor (más alto que por usuario porque todas las cajas de una tienda comparten la IP pública; solo cuentan los fallos, así quien escribe bien su contraseña nunca queda bloqueado por errores de otros). Sin IP conocida solo rige el bloqueo por usuario. El mensaje de error no dice si falló el usuario o la contraseña.
- La app no publica las rutas HTTP de Better Auth: el login, el cambio de contraseña y el cierre de sesión son Server Actions que llaman a `auth.api`, para que nadie pueda saltarse el bloqueo ni la auditoría.
- Cookies de sesión `HttpOnly`, `Secure` (en producción) y `SameSite=Lax`.

### Duración de la sesión
| Contexto | Expira por inactividad | Expira siempre a las |
|---|---|---|
| ERP (oficina) | 2 horas | 12 horas |
| POS (pantallas de caja) | 15 minutos | 12 horas |

Al cerrar el turno de caja se cierra la sesión (lo implementa el módulo POS, paso 7).

## 4. Roles y permisos

### Principios (práctica de retail)
- **Mínimo privilegio:** cada rol tiene solo lo que su trabajo diario necesita.
- **Separación de funciones:** quien crea un documento que mueve stock o dinero no lo aprueba. Una orden de compra, un ajuste de inventario o una transferencia los aprueba o recibe otra persona. Lo verifica `core` (aprobador distinto del creador), no solo la matriz.
- **Costos y márgenes reservados:** solo `admin`, `operaciones`, `compras` y `gerente` ven costos por SKU. En tienda se ve precio y stock, no costo. Si una venta queda bajo costo, el POS solo dice que requiere aprobación de `admin`.
- **Precios con un dueño:** solo el `admin` cambia precios y listas. Así hay una sola fuente de verdad para las dos tiendas y la web.
- **Vender en una tienda, consultar en todas:** la vendedora ve el stock de las otras tiendas (solo cantidades) para no perder la venta: "lo tenemos en la otra tienda".
- **Datos personales de clientes (Ley 29733):** en tienda se registran y consultan los clientes al vender; exportar listas de clientes es solo del `admin`.

### Alcance por local
- `admin`, `operaciones`, `contador`, `compras`, `gerente` y `ventas_online` ven todos los locales; no necesitan filas en `usuario_local`.
- `encargada` y `vendedora` operan los locales asignados en `usuario_local` (al menos uno). Una vendedora puede tener las dos tiendas si rota.

### Matriz de V1
Leyenda: **✔** todos los locales · **L** solo sus locales · **—** no.

Las acciones viven en `packages/core` como una lista cerrada. Aquí se fija la matriz completa de V1 para aprobarla de una vez; cada módulo implementa las suyas cuando se construye.

| Área | Acción | admin | operaciones | encargada | vendedora | contador | compras | gerente |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Acceso | `usuarios.ver` | ✔ | — | L | — | — | — | — |
| | `usuarios.gestionar` (crear, editar, desactivar, restablecer clave) | ✔ | — | — | — | — | — | — |
| | `maestros.gestionar` (empresa, locales, almacenes, cajas, series) | ✔ | — | — | — | — | — | — |
| | `auditoria.ver` | ✔ | — | — | — | ✔ | — | — |
| Catálogo | `catalogo.ver` (productos, SKUs, precio de venta) | ✔ | ✔ | ✔ | ✔ | — | ✔ | ✔ |
| | `catalogo.gestionar` (productos, SKUs, códigos de barras) | ✔ | ✔ | — | — | — | — | — |
| | `etiquetas.imprimir` | ✔ | ✔ | L | — | — | ✔ | — |
| | `precios.gestionar` (lista base, escalas, listas por cliente) | ✔ | — | — | — | — | — | — |
| | `costos.ver` (costo por SKU, margen, valorización) | ✔ | ✔ | — | — | — | ✔ | ✔ |
| Clientes | `clientes.gestionar` (registrar al vender) | ✔ | — | L | L | — | — | — |
| | `clientes.ver` (lista y ficha, datos mínimos; `docs/modulos/clientes.md`, sección 5) | ✔ | — | ✔ | — | — | — | ✔ |
| | `clientes.ver_contacto` (teléfono, correo, dirección, nacimiento, marketing) | ✔ | — | ✔ | — | — | — | — |
| | `clientes.editar` (editar ficha, desactivar, consentimientos) | ✔ | — | ✔ | — | — | — | — |
| | `clientes.asignar_lista` (lista de precio del cliente) | ✔ | — | — | — | — | — | — |
| | `clientes.exportar` | ✔ | — | — | — | — | — | — |
| Proveedores | `proveedores.gestionar` | ✔ | ✔ | — | — | — | ✔ | — |
| Inventario | `stock.ver` (cantidades) | ✔ | ✔ | ✔ | ✔ | — | ✔ | ✔ |
| | `inventario.contar` (registrar conteo) | ✔ | ✔ | L | L | — | — | — |
| | `inventario.ajustar` (crear ajuste) | ✔ | ✔ | L | — | — | — | — |
| | `inventario.aprobar_ajuste` (distinto de quien lo creó) | ✔ | ✔ | — | — | — | — | — |
| | `transferencias.gestionar` (crear y enviar) | ✔ | ✔ | L | — | — | — | — |
| | `transferencias.recibir` (distinto de quien envió) | ✔ | ✔ | L | — | — | — | — |
| | `stock_minimo.gestionar` (mínimo y máximo por SKU y almacén; `inventario.md` sección 16.4, 2026-12-11) | ✔ | ✔ | — | — | — | — | — |
| Compras | `compras.gestionar` (orden de compra y recepción) | ✔ | ✔ | — | — | — | ✔ | — |
| | `compras.liberar` (liberación por monto; distinto de quien creó la compra) | ✔ | ✔ | — | — | — | — | ✔ |
| | `compras.recibir` (mercadería en el local) | ✔ | ✔ | L | — | — | — | — |
| | `compras.ver_documentos` (facturas de proveedor: montos e IGV) | ✔ | ✔ | — | — | ✔ | ✔ | ✔ |
| Caja y POS | `caja.abrir_cerrar` (incluye arqueo) | ✔ | — | L | — | — | — | — |
| | `caja.movimientos` (retiros y pagos menores) | ✔ | — | L | — | — | — | — |
| | `ventas.vender` | ✔ | — | L | L | — | — | — |
| | `ventas.aprobar` (descuento sobre tope, anulación) | ✔ | — | L | — | — | — | — |
| | `ventas.aprobar_bajo_costo` | ✔ | — | — | — | — | — | — |
| | `ventas.devolver` | ✔ | — | L | — | — | — | — |
| Comprobantes | `comprobantes.ver` | ✔ | — | L | L | ✔ | — | — |
| | `comprobantes.reintentar` (reenvío al proveedor SUNAT) | ✔ | — | — | — | ✔ | — | — |
| | `comprobantes.reanudar` (cola de envío a SUNAT pausada) | ✔ | — | — | — | — | — | — |
| Tienda virtual | `tienda.eventos` (aviso de eventos fallidos y reenvío; `tienda.md` punto 29, 2026-12-10) | ✔ | ✔ | — | — | — | — | — |
| Cupones | `cupones.gestionar` (crear, editar, desactivar y ver usos; `cupones.md` sección 5, 2026-12-09). Usar un cupón no pide esta acción; aprobar uno bajo costo usa `ventas.aprobar_bajo_costo` | ✔ | — | — | — | — | — | ✔ |
| Envíos | `envios.gestionar` (zonas, destinos, tarifas y plazos; `envios.md` sección 5, 2026-12-11). Ver el tarifario no la pide | ✔ | — | — | — | — | — | — |
| Pedidos web | `pedidos.despachar_tienda` (despachar un pedido web que sale del almacén de su tienda; `pago-web.md` sección 6 y DW-02, 2026-12-12). El del central sigue con `pedidos.despachar` (admin y operaciones) | ✔ | — | L | L | — | — | — |
| Pagos web | `pagos_web.resolver` («pago a revisar» y devolución fallida por la pasarela; `pago-web.md` sección 6, 2026-12-12) | ✔ | — | — | — | — | — | — |
| Reportes | `reportes.ventas` (montos, sin costos) | ✔ | ✔ | L | — | ✔ | — | ✔ |
| | `reportes.margen` (con costos) | ✔ | ✔ | — | — | — | — | ✔ |
| | `reportes.stock` | ✔ | ✔ | L | — | — | ✔ | ✔ |

Notas:
- El `contador` no ve precios de lista, costos por SKU ni stock (regla de `CLAUDE.md`). Ve montos de documentos: ventas, comprobantes y facturas de proveedor. El costo de ventas para la contabilidad le llegará como asiento en Fase 2, no como costo por SKU.
- `operaciones` no vende ni maneja caja: la caja es responsabilidad de la tienda.
- `compras` (área de compras) registra compras, proveedores y facturas, y no las libera ni las recibe contra una orden. `gerente` libera compras y consulta costos y reportes, pero no administra el sistema (usuarios, maestros, precios) ni ve la auditoría. Los niveles de liberación por monto están en `docs/modulos/compras.md`, sección 5.
- Una vendedora no devuelve ni anula: lo hace o lo aprueba la encargada con su PIN.
- Los topes de descuento por rol se definen en la spec del POS (paso 7).

### Cómo crece hacia productos tecnológicos y la tienda web
Los permisos son una lista cerrada en código, no una tabla configurable. Para 6 a 15 personas es más simple de probar y de auditar; se descartó una tabla de permisos editable porque abre la puerta a dar permisos por error y no aporta mientras haya pocos roles.

Cuando llegue cada fase se agregan acciones (y, si hace falta, un rol) con su prueba, sin tocar las existentes:

| Fase | Funcionalidad | Acciones previstas | Quién |
|---|---|---|---|
| 2 | Número de serie (productos tecnológicos) | `series.registrar` al recibir y al vender; `series.consultar` | operaciones, encargada, vendedora |
| 2 | Garantías | `garantias.recibir` (en tienda), `garantias.gestionar` (con el proveedor), `garantias.resolver` (cambio, reparación, nota de crédito) | encargada; operaciones; admin |
| 2 | Tienda virtual | `pedidos_web.gestionar`, `pedidos_web.despachar`, `catalogo_web.publicar` | operaciones; admin |
| 2 | Personalización | `personalizacion.gestionar` | encargada, operaciones |
| 2 | Contabilidad | `contabilidad.gestionar`, `contabilidad.exportar` | contador |
| 3 | Dispositivos y app | `dispositivos.soporte` (activación, vinculación con la app) | posible rol nuevo `soporte` |

Un rol nuevo (por ejemplo `soporte` para garantías y dispositivos, o `ecommerce` para la tienda web) se agrega con una migración nueva al `CHECK` del rol y su columna en la matriz, con aprobación.

### Cómo se verifica
- `core` expone una función pura `autorizar(actor, accion, localId?)`. Devuelve permitido o lanza `ErrorNoAutorizado` con la acción y el motivo. El actor (id, rol, locales, activo, vigencia) se arma en el servidor a partir de la sesión, nunca del cliente.
- Cada Server Action y ruta API llama a `autorizar` antes de tocar datos. Las acciones con local reciben el `localId` del recurso que se modifica (por ejemplo, la tienda de la caja), no el que envía el formulario.
- Las consultas de listados filtran por los locales del actor en el servidor.
- Las pantallas ocultan botones según la misma matriz, pero eso es solo comodidad.

## 5. Usuarios
- **Solo el `admin` crea, desactiva y reactiva usuarios.** Las encargadas avisan a la central (al `admin`) cuando entra o sale alguien de su tienda.
- **Crear** (`admin`): nombre, usuario, correo opcional, rol, locales (si aplica), `vigente_hasta` opcional, contraseña inicial.
- **Editar:** nombre, correo, rol, locales y vigencia. Cambiar rol o locales cierra las sesiones abiertas de ese usuario, para que los permisos nuevos rijan de inmediato.
- **Desactivar / reactivar:** nunca se borra. Desactivar cierra sus sesiones.
- **Restablecer contraseña:** el `admin` pone una temporal y se activa `debe_cambiar_clave`.
- **Cambiar mi contraseña:** cualquier usuario, pidiendo la actual.
- **Protecciones:** el `admin` no puede desactivarse a sí mismo ni quitarse el rol `admin`, y el sistema no permite quedarse sin ningún `admin` activo.
- **Datos personales:** solo nombre, usuario y correo opcional. Nada de DNI ni teléfono en este módulo (eso va en la ficha de trabajador, Fase 2).

### PIN de aprobación
- Solo `encargada` y `admin`. 6 dígitos, guardado con hash (el mismo algoritmo de contraseñas de Better Auth).
- Lo define el propio usuario, pidiendo su contraseña. El `admin` puede borrarlo para que se defina de nuevo.
- 5 PIN erróneos seguidos bloquean el PIN 15 minutos y quedan auditados.
- Se usa en el POS (paso 7), sin que la encargada tenga que iniciar sesión en esa caja.

## 6. Maestros
Solo `admin`. Se desactivan, no se borran.
- **Empresa:** RUC (11 dígitos con dígito verificador), razón social, nombre comercial, dirección fiscal, ubigeo. Una sola fila. En desarrollo la crea el seed demo; en producción se registra desde la pantalla de maestros, con los datos reales.
- **Locales:** código, nombre, tipo (`tienda` | `almacen`), dirección, ubigeo, código de establecimiento SUNAT. Al crear un local se crea su almacén.
- **Almacén de tránsito:** lo crea el seed; no se edita ni se desactiva.
- **Cajas:** por tienda.
- **Series:** tipo de documento, serie y local o caja. El formato se valida por tipo (factura `F` + 3, boleta `B` + 3, guía `T` + 3; notas de crédito con la letra de su documento). `ultimo_correlativo` no se edita en pantalla: lo mueve solo la emisión. Una serie con documentos emitidos no cambia de código, solo se desactiva.

## 7. Auditoría
Se registra en `auditoria.registro`, en la misma transacción que el cambio:
- Inicio de sesión exitoso (`ingresar`), cierre (`salir`) e intentos fallidos con bloqueo.
- Crear, modificar, desactivar y reactivar usuarios; cambios de rol, locales y vigencia; restablecimiento de contraseña y de PIN (sin el valor).
- Cambios en empresa, locales, almacenes, cajas y series.
- Nunca se guardan contraseñas, PIN, hashes ni tokens en `antes` o `despues`.

## 8. Seguridad de la app
- CSP con nonce por solicitud (en `proxy.ts` de Next 16): scripts y etiquetas `<style>` solo con nonce; se permiten atributos `style="…"` (los usa `next/image`, no ejecutan código). En desarrollo los estilos van sin nonce porque Next los inyecta para recargar en caliente. HSTS (lo pone Caddy), `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`.
- Toda entrada de formularios y parámetros validada con Zod en el servidor.
- El secreto de Better Auth va en una variable de entorno (`BETTER_AUTH_SECRET`), documentada en `.env.example` sin valor real.

## 9. Datos iniciales (seed)
- `pnpm db:seed`: almacén de tránsito (siempre, también en producción).
- `pnpm db:seed:demo` (nunca en producción): además, empresa, dos tiendas, almacén central, una caja por tienda y sus series, con datos ficticios.
- **Primer `admin`:** un comando (`pnpm db:crear-admin`) pide usuario y contraseña por la terminal. No hay contraseñas en el código ni en el seed.
- Desarrollo: un usuario de prueba por rol, con contraseñas generadas que se escriben en un archivo local ignorado por git.

## 10. Pantallas
1. Inicio de sesión (logo, usuario, contraseña) y cambio obligatorio de contraseña.
2. Usuarios: lista con filtro por rol, local y estado; ficha para crear y editar.
3. Mi cuenta: cambiar contraseña y PIN.
4. Maestros: empresa, locales, cajas y series.
5. Auditoría: lista filtrable por fecha, usuario y entidad.
6. Estructura base del ERP: menú lateral según permisos, local activo y usuario en la barra superior.

## 11. Pruebas
**Unitarias (`core`, Vitest)**
- `autorizar`: cada fila de la matriz, con local propio, local ajeno y sin local.
- Separación de funciones: quien creó un ajuste, una orden de compra o envió una transferencia no puede aprobarla o recibirla, aunque su rol lo permita.
- Una vendedora ve el stock de otra tienda, pero no puede vender ni contar en ella.
- Usuario desactivado y usuario con `vigente_hasta` de ayer, hoy y mañana (hora de Lima, incluso a las 23:30 de Lima, que ya es otro día en UTC).
- Último `admin` activo: no se puede desactivar ni cambiar de rol.
- Validación de RUC y de formato de series.

**Integración (con base de datos)**
- Cambiar rol o locales invalida las sesiones abiertas.
- Cada cambio deja su fila de auditoría sin datos sensibles.
- Bloqueo tras 5 intentos fallidos de login y de PIN.

**Extremo a extremo (Playwright)**
- Login correcto, login fallido y cambio obligatorio de contraseña.
- Una vendedora no llega a Usuarios ni por menú ni escribiendo la URL.

## 12. Revisión

Respuestas de Andrés (2026-11-11):
1. Inicio de sesión con usuario, con la opción de entrar también con correo: **aplicado** (sección 3).
2. 15 minutos sin uso en caja y 2 horas en oficina: **aprobado**.
3. Solo el `admin` crea y desactiva usuarios; las encargadas avisan a la central: **aplicado** (sección 5).
4. PIN de 6 dígitos para aprobaciones: **aprobado**.
5. La matriz debe seguir la práctica de una empresa retail con miras a productos tecnológicos: **rehecha** (sección 4), con principios, separación de funciones y crecimiento por fases.

Matriz de la sección 4: **aprobada** (2026-11-11).

Cambio aprobado el 2026-11-12: el límite por IP cuenta solo fallos y sube a **20 en 15 minutos** (antes 5), porque todas las cajas de una tienda comparten la IP pública.

Cambio pedido el 2026-11-12: **rol nuevo `compras`** (área de compras). Su columna en la matriz (`docs/modulos/compras.md`, sección 9) fue **aprobada el 2026-11-12** y ya está en la matriz de la sección 4.

Cambio pedido el 2026-11-12: **liberación de compras por monto** (1, 2 o 3 personas, por cargo). `compras.aprobar` pasa a ser `compras.liberar`, para `admin` y `operaciones` (`docs/modulos/compras.md`, sección 5). Aprobada el 2026-11-12.

Cambio pedido el 2026-11-12: **rol nuevo `gerente`** (el otro gerente), que da la 2.ª y la 3.ª liberación junto con `admin`. Su columna (`docs/modulos/compras.md`, sección 9) fue **aprobada el 2026-11-12** y ya está en la matriz de la sección 4.

Decisión del 2026-11-26 (ADR 0016, aceptada): los roles siguen las áreas de la empresa (`docs/organizacion.md`). Andrés sigue como `admin`. Los roles `comercial` y `producto` **no se crean en V1**; se agregan cuando haya quien los ocupe, con su columna en la matriz y una migración al `CHECK`. `comercial` podrá cambiar precios y escalas directamente mientras la empresa sea pequeña.

Cambio pedido el 2026-11-28: **rol nuevo `ventas_online`** (la vendedora online, que atiende los pedidos por WhatsApp, Instagram y teléfono) y las acciones `pedidos.*`. Su columna y las de los demás roles están en `docs/modulos/pedidos-mensaje.md`, sección 10 (**aprobada el 2026-11-28**), y en `packages/core/src/acceso/permisos.test.ts`. Además de `pedidos.crear` y `pedidos.ver`, tiene `catalogo.ver`, `stock.ver` y `clientes.gestionar` (necesita registrar al cliente del pedido; no ve costos). `pedidos.confirmar_pago` tiene separación de funciones. Migración 0023.

Decisión del 2026-12-09 (módulo de clientes, `docs/modulos/clientes.md`, secciones 5 y 12): nuevas acciones `clientes.ver`, `clientes.ver_contacto` y `clientes.editar`. `ventas_online` las tiene todas (✔); las filas de la matriz de arriba no tienen su columna. `clientes.asignar_lista` y `clientes.exportar` siguen solo en `admin`.

Decisión del 2026-12-09 (cupones, `docs/modulos/cupones.md`, sección 5; ya aprobada en `tienda.md` 11b, punto 12): acción nueva `cupones.gestionar` para `admin` y `gerente`; `ventas_online` no la tiene. Vive solo en `permisos.ts` (sin migración de roles).

Decisión del 2026-12-11 (envíos, `docs/modulos/envios.md`, sección 5; ya aprobada en `tienda.md` 11b): acción nueva `envios.gestionar`, solo `admin`. Vive solo en `permisos.ts`.

Decisión del 2026-12-12 (pago web, `docs/modulos/pago-web.md`, sección 6, aprobada): acción nueva `pagos_web.resolver`, solo `admin` (marcar hecha a mano una devolución que la pasarela no hizo, P14). Vive solo en `permisos.ts`.

Decisión del 2026-12-12 (pago web, `docs/modulos/pago-web.md`, sección 6, aprobada; ya en `tienda.md` 11b): acción nueva `pedidos.despachar_tienda` para `admin` (todos), `encargada` (L) y `vendedora` (L). El servicio la pide solo cuando el almacén de salida del pedido web es de una tienda, con el local de ese almacén; si sale del central pide `pedidos.despachar`. Por eso `operaciones` no despacha un pedido de tienda ni la encargada uno del central (DW-02). `ventas_online` no la tiene. Vive solo en `permisos.ts` (entrega 5.2a). **Revisión manual.**

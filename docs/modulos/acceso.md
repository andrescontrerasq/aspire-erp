# Módulo: acceso (autenticación, usuarios, roles y locales)

**Estado:** borrador para revisión. No se programa hasta que esté aprobado.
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
- **Se entra con nombre de usuario** (`mrojas`), no con correo: varias vendedoras no tienen o no usan correo. El correo es opcional. Se usa el plugin `username` de Better Auth.
- Contraseña de al menos 10 caracteres. Better Auth la guarda con hash; nunca pasa por nuestro código en texto plano fuera del formulario.
- **Contraseña inicial:** la define el `admin` al crear el usuario, y el usuario debe cambiarla en su primer ingreso (`debe_cambiar_clave`).
- **No puede entrar** quien esté `activo = false` o tenga `vigente_hasta` vencida (en hora de Lima). Se revisa al iniciar sesión y en cada solicitud, así una sesión abierta muere cuando vence el contrato o el `admin` desactiva al usuario.
- **Rate limiting:** 5 intentos fallidos por usuario y por IP en 15 minutos; luego se bloquea 15 minutos. El mensaje de error no dice si falló el usuario o la contraseña.
- Cookies de sesión `HttpOnly`, `Secure` (en producción) y `SameSite=Lax`.

### Duración de la sesión
| Contexto | Expira por inactividad | Expira siempre a las |
|---|---|---|
| ERP (oficina) | 2 horas | 12 horas |
| POS (pantallas de caja) | 15 minutos | 12 horas |

Al cerrar el turno de caja se cierra la sesión (lo implementa el módulo POS, paso 7).

## 4. Roles y permisos

### Alcance por local
- `admin`, `operaciones` y `contador` ven todos los locales; no necesitan filas en `usuario_local`.
- `encargada` y `vendedora` solo operan los locales asignados en `usuario_local` (al menos uno). Una vendedora puede tener las dos tiendas si rota.

### Matriz de V1
Las acciones viven en `packages/core` como una lista cerrada. Cada módulo agrega las suyas cuando se construye; aquí se fijan las del paso 3 y se anticipan las de V1 para que la matriz se apruebe completa.

| Acción | admin | operaciones | encargada | vendedora | contador |
|---|:-:|:-:|:-:|:-:|:-:|
| `usuarios.ver` | ✔ | — | su local | — | — |
| `usuarios.gestionar` (crear, editar, desactivar, restablecer clave) | ✔ | — | — | — | — |
| `maestros.gestionar` (empresa, locales, almacenes, cajas, series) | ✔ | — | — | — | — |
| `auditoria.ver` | ✔ | — | — | — | ✔ |
| `catalogo.ver` | ✔ | ✔ | ✔ | ✔ | — |
| `catalogo.gestionar` (productos, SKUs, códigos) | ✔ | ✔ | — | — | — |
| `precios.gestionar` | ✔ | — | — | — | — |
| `stock.ver` | ✔ | ✔ | su local | su local | — |
| `inventario.ajustar` (crear ajuste) | ✔ | ✔ | su local | — | — |
| `inventario.aprobar_ajuste` | ✔ | ✔ | — | — | — |
| `transferencias.gestionar` (crear y enviar) | ✔ | ✔ | — | — | — |
| `transferencias.recibir` | ✔ | ✔ | su local | — | — |
| `compras.gestionar` | ✔ | ✔ | — | — | — |
| `compras.ver` | ✔ | ✔ | — | — | ✔ (sin costos por SKU) |
| `caja.abrir_cerrar` | ✔ | — | su local | — | — |
| `ventas.vender` | ✔ | — | su local | su local | — |
| `ventas.aprobar` (descuento sobre tope, anulación) | ✔ | — | su local | — | — |
| `ventas.aprobar_bajo_costo` | ✔ | — | — | — | — |
| `ventas.devolver` | ✔ | — | su local | — | — |
| `comprobantes.ver` | ✔ | — | su local | su local | ✔ |
| `reportes.ventas` | ✔ | — | su local | — | ✔ (montos, sin stock) |

Notas:
- El `contador` no ve precios de lista, costos por SKU ni stock (regla de `CLAUDE.md`). Ve montos de documentos: ventas, comprobantes y compras.
- `operaciones` no vende ni maneja caja.
- Los topes de descuento por rol se definen en la spec del POS (paso 7).

### Cómo se verifica
- `core` expone una función pura `autorizar(actor, accion, localId?)`. Devuelve permitido o lanza `ErrorNoAutorizado` con la acción y el motivo. El actor (id, rol, locales, activo, vigencia) se arma en el servidor a partir de la sesión, nunca del cliente.
- Cada Server Action y ruta API llama a `autorizar` antes de tocar datos. Las acciones con local reciben el `localId` del recurso que se modifica (por ejemplo, la tienda de la caja), no el que envía el formulario.
- Las consultas de listados filtran por los locales del actor en el servidor.
- Las pantallas ocultan botones según la misma matriz, pero eso es solo comodidad.

## 5. Usuarios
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
- **Empresa:** RUC (11 dígitos con dígito verificador), razón social, nombre comercial, dirección fiscal, ubigeo. Una sola fila, que crea el seed.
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
- CSP con nonce por solicitud (en `proxy.ts` de Next 16), HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`.
- Toda entrada de formularios y parámetros validada con Zod en el servidor.
- El secreto de Better Auth va en una variable de entorno (`BETTER_AUTH_SECRET`), documentada en `.env.example` sin valor real.

## 9. Datos iniciales (seed)
- Empresa, almacén de tránsito y, en desarrollo, dos tiendas, un almacén central y una caja por tienda, con datos ficticios.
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

## 12. Preguntas para la revisión
1. ¿Inicio de sesión con nombre de usuario en lugar de correo?
2. ¿Te parecen bien los tiempos de sesión: 15 minutos de inactividad en caja y 2 horas en oficina?
3. ¿Solo el `admin` crea y desactiva usuarios, o la `encargada` también puede dar de alta y baja a las vendedoras de su tienda?
4. ¿La matriz de permisos del punto 4 refleja cómo trabajan? En particular: `operaciones` no vende ni maneja caja, la `encargada` puede crear ajustes pero no aprobarlos, y el `contador` ve compras sin costos por SKU.
5. ¿PIN de 6 dígitos para las aprobaciones?

# 0001. Better Auth sin rutas HTTP

**Estado:** Aceptada (2026-11-11) · **Módulo:** acceso

## Contexto

Better Auth trae su propio router (`/api/auth/*`) con registro, ingreso y cambio de contraseña. Necesitamos reglas propias en el ingreso: bloqueo por usuario, límite por IP, usuarios inactivos o vencidos, cambio obligatorio de contraseña y auditoría de cada intento. Si las rutas HTTP de Better Auth estuvieran publicadas, cualquiera podría llamarlas directamente y saltarse esas reglas.

## Decisión

- **No se monta ningún route handler de Better Auth.** No existe `/api/auth/*`.
- El ingreso, el cambio de contraseña y el cierre de sesión son **Server Actions** que primero aplican nuestras reglas y después llaman a `auth.api.*` desde el servidor (`apps/erp/src/app/ingresar/acciones.ts`, `cambiar-clave/acciones.ts`, `acciones-sesion.ts`). El plugin `nextCookies()` pone la cookie.
- La configuración vive en `core` (`crearAuth` en `packages/core/src/acceso/auth.ts`): sin registro público (`disableSignUp`), plugin `username`, sin telemetría, id generados por PostgreSQL (`generateId: false`), sesión de 12 h sin renovación automática.
- La inactividad (15 min en caja, 2 h en oficina) no la maneja Better Auth: la revisa `revisarSesion` en cada solicitud, con la columna propia `sesion.ultima_actividad_en`.
- Los usuarios los crea `core` (`crearUsuario`, `crearPrimerAdmin`), escribiendo `usuario` + `cuenta` con el hash de `better-auth/crypto`. Better Auth no crea usuarios.

## Alternativas descartadas

- **Rutas HTTP de Better Auth + hooks:** reglas repartidas entre hooks y fácil dejar un camino sin cubrir.
- **Autenticación propia completa:** más código de seguridad que mantener; Better Auth ya resuelve hash, cookies y sesiones.

## Consecuencias

- Cualquier flujo nuevo de autenticación (2FA en Fase 2, recuperación por correo) se agrega como Server Action que llama a `auth.api`, no montando rutas.
- Si se agrega un campo obligatorio a `usuario`, hay que declararlo en `user.additionalFields` de `crearAuth` (Better Auth revisa el esquema al arrancar).
- El secreto es `BETTER_AUTH_SECRET` (al menos 32 caracteres, uno distinto por entorno).

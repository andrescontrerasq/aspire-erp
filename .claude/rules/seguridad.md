# Reglas de seguridad

## Aplicación
- Autorización siempre en el servidor (Server Actions y rutas API): rol × tienda × acción. Ocultar un botón no es control de acceso.
- Validar con Zod toda entrada externa: formularios, parámetros de URL, webhooks y respuestas de APIs de terceros.
- Solo consultas parametrizadas vía Drizzle. Prohibido armar SQL concatenando texto.
- Rate limiting en login, APIs públicas y checkout.
- Cabeceras: CSP, HSTS, X-Frame-Options, Referrer-Policy. Cookies `HttpOnly`, `Secure`, `SameSite`.
- Webhooks (pasarela, proveedor SUNAT): verificar firma y procesar de forma idempotente.

## Usuarios y sesiones
- Contraseñas gestionadas por Better Auth. 2FA para `admin` y `contador` antes de abrir la tienda virtual.
- La sesión del POS expira por inactividad; cerrar turno cierra la sesión de caja.
- Los usuarios se desactivan, no se borran.

## Datos
- Nunca almacenar datos de tarjeta: usar el formulario o los campos alojados de la pasarela.
- Datos personales de clientes y trabajadores (DNI, teléfono, dirección) según la Ley 29733: recolectar solo lo necesario, consentimiento en la web, acceso restringido por rol.
- Nunca escribir secretos, tokens, contraseñas ni datos personales en logs.

## Secretos e infraestructura
- Secretos solo en variables de entorno. `.env*` en `.gitignore`; `.env.example` sin valores reales.
- No leas ni modifiques archivos `.env` reales. Nunca uses credenciales de producción en desarrollo.
- Usuarios de base de datos con mínimo privilegio: app (esquema operativo), analytics (solo lectura), migraciones (aparte). PostgreSQL no expuesto a internet.
- Dependabot activo y `pnpm audit` en CI.
- Backups cifrados, con prueba de restauración mensual documentada.

## Código sensible
Todo cambio que toque permisos, pagos, emisión de comprobantes o datos personales se señala explícitamente en el resumen de la tarea para revisión manual.

# 0016. La tienda web es una app aparte (`apps/shop`) en el monorepo, de solo lectura y en el mismo VPS

**Estado:** Propuesta (2026-11-26) · **Módulos:** tienda web (`docs/modulos/tienda-web.md`) y catálogo · **Toca:** fronteras entre paquetes (ADR 0008), CSP (ADR 0007), usuarios de PostgreSQL e infraestructura (paso 10)

## Contexto
Andrés adelanta el catálogo web con botón de WhatsApp, que era de Fase 2, para hacerlo antes del paso 8 (roadmap, 2026-11-26). La web muestra productos, fotos, precios y disponibilidad sacados de la misma base que el ERP (`docs/negocio.md`: «sobre la misma base de datos»).

Hay que decidir dónde vive el código de la web, cómo lee los datos y dónde corre, porque es la primera parte del sistema que queda **abierta a cualquiera en internet**. Hasta ahora todo pide sesión: el ERP tiene login con Better Auth sin rutas HTTP (ADR 0001), inactividad, PIN y CSP con nonce (ADR 0007).

## Decisión
1. **App aparte en el monorepo: `apps/shop`** (Next.js, App Router), como ya prevé el stack de `CLAUDE.md`. No son rutas públicas dentro de `apps/erp`. Usa los mismos paquetes: `@aspire/core` para los datos y las reglas, `@aspire/ui` para los tokens de marca y los componentes.
2. **Solo lee.** La web no tiene login, ni formularios, ni Server Actions que escriban. Lo único que el visitante «envía» es un enlace a WhatsApp (`https://wa.me/…`), que abre su propia app.
3. **Los datos salen de funciones públicas de `core` hechas para la web** (`core/catalogo-web`). Devuelven objetos con solo los campos que se pueden mostrar. **Nunca salen:** costos, cantidades de stock, proveedores, listas de precio por cliente, SKUs o productos inactivos o no publicados, usuarios ni nada de ventas. Una prueba unitaria fija las claves exactas de esos objetos: si alguien agrega un campo, la prueba falla y hay que revisarlo.
4. **Las fronteras de la ADR 0008 valen igual:** `apps/shop` no importa `@aspire/db` (la misma regla de lint) y sus componentes cliente solo importan `@aspire/core/cliente`.
5. **Usuario de PostgreSQL propio, de solo lectura** (`aspire_shop`): `SELECT` solo sobre las tablas que lee el catálogo web (o vistas en un esquema `web`, lo que resulte más simple al implementar). Sin acceso a `auditoria`, clientes, ventas, compras ni usuarios. Así, aunque alguien encontrara un hueco en la web, no podría escribir ni leer lo demás. En local, mientras no exista el usuario, la web usa la misma conexión que el ERP; el usuario se crea con la infraestructura del VPS (pendiente técnico de `ESTADO.md`).
6. **Mismo VPS, contenedor aparte.** En el Docker Compose del paso 10: `shop` es otro servicio, Caddy reparte por dominio (dominio de la web → `shop`; subdominio del ERP → `erp`) y pone HTTPS en los dos. Si la web se cae o se reinicia, el POS sigue. PostgreSQL sigue sin verse desde internet.
7. **Caché:** las páginas se generan en el servidor y se guardan unos minutos (revalidación por tiempo de Next). La disponibilidad puede ir unos minutos atrasada; por eso la web dice «confírmalo por WhatsApp» y nunca muestra cantidades. Una revalidación al instante desde el ERP queda para después, si hace falta.
8. **Seguridad propia de la web:** CSP con nonce como la del ERP (ADR 0007), sin scripts de terceros (sin analítica, píxeles ni widgets de chat), HSTS, `X-Frame-Options: DENY`, `Referrer-Policy` y `Permissions-Policy` que bloquea cámara, micrófono y ubicación. La web no pone cookies. El límite de solicitudes por IP lo hace Caddy.
9. **Fotos en un almacenamiento de objetos compatible con S3**, en un bucket solo para fotos de producto, separado del de los backups. El detalle (librería, cómo se suben desde el ERP, cómo se guardan en local) se decide en la entrega de fotos, con su ADR si hace falta.

## Cuándo se revisa
- **Mucho tráfico o la tienda virtual con pagos** (Fase 2): primero un CDN delante de la web; si no basta, la web pasa a otro VPS conectado a la base por red privada. Como ya es un contenedor aparte con su propio usuario de base, no hay que reescribir nada.
- **Carrito, pedidos o cuentas de cliente:** la web dejaría de ser de solo lectura. Eso necesita una ADR nueva (escrituras, datos personales, Ley 29733, pasarela).

## Alternativas descartadas
- **Rutas públicas dentro de `apps/erp`:** reutiliza todo, pero mezcla lo público con lo privado en el mismo proceso, la misma CSP y las mismas cookies de sesión. Un error en la web (o un pico de visitas) podría tumbar el POS, y cada cambio de la web obligaría a desplegar el ERP.
- **Otro repositorio:** separa más, pero duplica la configuración (lint, CI, Dependabot, versiones) y pierde los tipos y las reglas de `core`. La web terminaría reimplementando cómo se elige el precio.
- **Shopify, WooCommerce u otra plataforma hecha:** más rápido para empezar, pero es otro catálogo y otro stock que sincronizar. Va contra «misma base de datos» y la regla de oro 3 (el stock solo lo cambia el kardex), y cuesta una mensualidad.
- **Una API pública del ERP que la web consuma:** agrega una superficie HTTP que hoy el ERP no tiene (ADR 0001) y no aporta nada mientras la web viva en el mismo monorepo y la misma red.

## Consecuencias
- Un tercer servicio en el Compose y un usuario de base más que mantener.
- `apps/shop` necesita su propio `next.config.ts`, `proxy.ts` (CSP) y sus pruebas e2e, con su puerto propio para no chocar con el ERP (ADR 0012 y 0014).
- Cualquier dato nuevo que la web quiera mostrar pasa por `core/catalogo-web` y por la prueba de las claves: es el lugar donde se revisa qué se hace público.

# 0007. CSP con nonce por solicitud

**Estado:** Aceptada (2026-11-11) · **Módulo:** acceso (aplica a todo el ERP)

## Contexto

`.claude/rules/seguridad.md` pide CSP, HSTS, X-Frame-Options y Referrer-Policy. Next 16 aplica un nonce a sus scripts si la solicitud trae la cabecera CSP.

## Decisión

- `apps/erp/src/proxy.ts` (el "middleware" de Next 16) genera un **nonce por solicitud** y pone la CSP en la solicitud y en la respuesta. También redirige a `/ingresar` si no hay cookie de sesión (la verificación real es `requerirSesion` en el servidor).
- `script-src 'self' 'nonce-…' 'strict-dynamic'` (más `'unsafe-eval'` solo en desarrollo, que React usa para mostrar errores).
- Estilos en **producción**: `<style>` solo con nonce; se permiten atributos `style="…"` (`style-src-attr 'unsafe-inline'`) porque los usa `next/image` y no ejecutan código. En **desarrollo**: `style-src 'self' 'unsafe-inline'`, porque Next inyecta `<style>` sin nonce para recargar en caliente.
- `frame-ancestors 'none'`, `form-action 'self'`, `object-src 'none'`; `upgrade-insecure-requests` solo en producción.
- El layout raíz llama a `connection()`: todas las páginas se generan al pedirlas (el nonce no sirve en páginas estáticas).
- X-Frame-Options, nosniff, Referrer-Policy y Permissions-Policy van en `next.config.ts`. HSTS lo pone Caddy.

## Alternativas descartadas

- **CSP estática con `'unsafe-inline'` en scripts:** no protege contra XSS.
- **Nonce también en atributos `style`:** no es posible; bloquearía `next/image`.

## Consecuencias

- Una prueba e2e revisa que la consola no tenga bloqueos de CSP; se verificó también contra la build de producción.
- Scripts de terceros (por ejemplo, una pasarela en Fase 2) necesitarán su dominio en la CSP.

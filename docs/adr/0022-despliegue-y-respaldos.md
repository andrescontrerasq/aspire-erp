# 0022. Despliegue en un VPS y respaldos cifrados

**Estado:** Aceptada (Andrés, 2026-12-24) · **Aplica a:** `infra/`, producción · **Relacionadas:** ADR 0017 y 0019

## Contexto

El piloto necesita el ERP en un servidor. Hoy lo opera una sola persona, con dos tiendas y un presupuesto pequeño. Hay que proteger los comprobantes, la caja y los datos personales, y poder recuperarlos si se pierde el servidor.

## Decisión

- **VPS:** DigitalOcean, Atlanta, 2 vCPU y 4 GB (US$ 24 al mes, más US$ 7.20 por su copia diaria; precios del 2026-12-23). Con la tienda web, 4 vCPU y 8 GB. Nada del código depende del proveedor.
- **Imágenes construidas en el VPS**, con el commit como etiqueta. La anterior se conserva para volver atrás. La CI comprueba que construyan.
- **Roles y migraciones a mano**, nunca al arrancar: una migración que falla no debe dejar al ERP reiniciándose.
- **ERP por lista de IP en Caddy.** DNS de Cloudflare sin proxy y puertos solo por IPv4, para que Caddy vea la IP real. Si una tienda no consigue IP fija, VPN.
- **`apps/api` apagada en el piloto.** Al abrir la tienda, solo su IP; lo único público es el aviso de pago, que va firmado.
- **Respaldo:** `pg_dump` con `aspire_respaldo`, cifrado con `age` y subido con `rclone` a un bucket de R2 propio. El servidor solo tiene la llave pública.
- **La protección contra el borrado es el bloqueo del bucket**, no el permiso de la llave: R2 no ofrece llaves que escriban sin poder borrar. 35 días los diarios y 12 meses los mensuales.
- **Sin respaldo configurado, el Compose no arranca.**

## Alternativas descartadas

- **Hetzner en EE. UU.:** subió sus precios en 2026, a unos US$ 73 por 4 vCPU y 8 GB según terceros. **Vultr:** precio parecido al elegido; no se pudo confirmar en su página.
- **Registro de imágenes (GHCR):** otra credencial en el servidor y un límite de espacio, para un solo servidor.
- **`restic`:** necesita borrar sus propios archivos, lo que choca con el bloqueo, y su clave quedaría en el servidor.
- **Backblaze B2:** sí separa escribir de borrar, pero suma otra cuenta. Es la salida si el bloqueo de R2 no se comporta como dice su documentación.
- **Copia del proveedor como único respaldo:** quien entre a la cuenta del VPS borra el servidor y sus copias.

## Consecuencias

- En el peor caso se pierde un día de ventas. Los comprobantes de ese día ya están en SUNAT: la guía explica por qué no se enciende la caja sin comparar las series.
- Perder la llave privada de `age` es perder los respaldos: se guarda en dos lugares.
- Construir en el VPS pide _swap_ y se hace con las tiendas cerradas.
- `infra/probar-despliegue.sh` levanta el Compose, prueba el acceso, respalda y restaura en cada PR.
- Pasos, vuelta atrás y pendientes: [`docs/despliegue.md`](../despliegue.md).

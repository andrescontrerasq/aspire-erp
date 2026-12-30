# 0019. Tienda virtual independiente

**Estado:** Aceptada (2026-11-28; propuesta el mismo día) · **Aplica a:** `Aspire-ERP` y `Aspire-Shop`

## Contexto

La tienda virtual va a recibir tráfico anónimo, cuentas de clientes y pagos. El ERP maneja costos, márgenes y caja. Se quiere que un ataque, un pico de visitas o un cambio en la web no puedan tocar al ERP ni al POS, y poder crecer (app móvil, marketplaces, otro equipo) sin reescribir. Antes se había previsto `apps/shop` dentro de este monorepo y sobre la misma base.

## Decisión

- **Repo y base propios.** La tienda es `Aspire-Shop`, carpeta hermana de `Aspire-ERP`. No importa código del ERP ni accede a su base.
- **El ERP es la fuente de verdad** de productos, precios, stock, clientes y puntos. La web guarda una copia de lectura del catálogo y sus propios datos (cuentas, carritos, pagos).
- **ERP → web, eventos firmados.** El ERP escribe el evento en `outbox` dentro de la misma transacción que el cambio; `apps/worker` lo envía con reintentos. Cada evento lleva `id` y `version` para ignorar repetidos o fuera de orden.
- **Web → ERP, API.** `apps/api` es la única superficie pública del ERP, solo para la tienda: disponibilidad al pagar, pedidos con clave de idempotencia, puntos y compras del cliente. Es delgada: valida con Zod y llama a `core/tienda`; no tiene reglas propias (regla de oro 1).
- **Contrato** en `packages/contratos` (esquemas Zod), copiado a la tienda con una prueba que falla si difieren.
- **El ERP confirma precio y stock al comprar** y reserva con vencimiento; la web nunca decide un precio ni un stock.
- **Cliente único por documento** (DNI o RUC). El ERP busca o crea al cliente al recibir un pedido y guarda `cliente_web_id`. Antes de mostrar compras de tienda física, el cliente verifica su identidad con un código al contacto que el ERP ya tiene.
- **Puntos** como movimientos que solo se insertan, en el ERP; el canje se reserva como el stock.
- **Costos y márgenes nunca salen** por la API ni por los eventos (tipos de respuesta propios, no filas).
- **Autenticación entre servicios** con token propio, rotable; límite de intentos y red restringida a la IP de la tienda.
- **Reconciliación nocturna** de catálogo, precios y disponibilidad.
- **Despliegue:** al inicio, el mismo VPS con Docker Compose y Caddy: redes y bases separadas, límites de memoria y CPU por contenedor, ERP restringido, CDN delante de la web. Se mueve a otro servidor cuando haya tráfico real.

## Alternativas descartadas

- **`apps/shop` en este monorepo con base compartida y rol restringido.** Casi la misma seguridad con mucho menos trabajo, pero la web comparte código y despliegue con el ERP; se descartó porque se quiere independencia real. Sigue siendo el camino de retirada si el costo de la separación resulta excesivo.
- **API general del ERP.** Se descartó: solo se expone lo que la tienda necesita.
- **Plataforma ya hecha (Shopify, WooCommerce) conectada por API.** Ahorra carrito y pasarela, pero cuesta mensualidad y comisiones y limita el diseño y los puntos. No elegida; puede revisarse si la construcción propia no avanza.
- **Repositorio paraguas con submódulos.** Fricción sin beneficio para una persona.

## Consecuencias

- Unas 3 o 4 veces más piezas que con base compartida: `outbox`, API, reconciliación, dos bases y dos respaldos.
- Las bases pueden desfasarse; la reconciliación y el rechazo al pagar con datos viejos no son opcionales.
- Una sola persona sostiene dos sistemas: la web no se publica hasta que el ERP esté estable en el VPS (ver `docs/roadmap-tienda.md`).
- Todo lo que toque pagos, datos personales (Ley 29733) o permisos va a revisión manual.
- `apps/api` es un servicio nuevo con **Hono** como framework (aprobado por Andrés el 2026-11-28, `docs/modulos/tienda.md`, punto 1); sus paquetes exactos se justifican en la W1c.
- El contrato (eventos, firma, API, reconciliación y alertas) se detalla en `docs/modulos/tienda.md`.
- Reemplaza lo previsto sobre `apps/shop` en la documentación anterior.

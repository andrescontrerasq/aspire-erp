# Hoja de ruta de la tienda virtual

> **Desde el 2026-12-09, el orden de trabajo lo da [`roadmap-maestro.md`](roadmap-maestro.md)** (aprobado por Andrés). Su sección 7 dice qué entrega del ERP desbloquea cada etapa de la web. Aquí siguen valiendo la arquitectura, las reglas y las puertas de control. Decisiones del 2026-12-09: pasarela **Izipay**, dominio `.pe` (comprado el 2026-12-26: `aspire.com.pe`) con Cloudflare y Resend, reglas de puntos (en `docs/modulos/tienda.md`, sección 14), y el CRM (E5c) se programa con datos de demo, sin esperar al piloto.

**Estado:** borrador para aprobar (2026-11-28). Por decisión de Andrés, la tienda es el **frente activo**: se programa en local desde ya (W0 a W3 no necesitan VPS). Lo que sí espera al ERP es **publicar y cobrar**: ver «Puertas de control». Los tiempos son estimados a ~16 h/semana, no compromisos.

## Decisión de arquitectura (resumen)

La tienda es **independiente del ERP**: repositorio propio (`Aspire-Shop`, carpeta hermana de `Aspire-ERP`) y base de datos propia. El ERP es la **fuente de verdad** de productos, precios, stock, clientes y puntos. Se hablan solo por un contrato versionado:

- **ERP → web, eventos firmados:** catálogo, modelos, tallas, precios, disponibilidad. Salen de una tabla `outbox` y los envía `apps/worker` con reintentos.
- **Web → ERP, API (`apps/api`):** disponibilidad al pagar, pedidos (con clave de idempotencia), puntos y compras del cliente.
- **Contrato** en `packages/contratos` (esquemas Zod), copiado a la tienda con una prueba que falla si difieren.
- **Reconciliación nocturna** de catálogo, precios y disponibilidad.

La decisión formal (alternativas descartadas, consecuencias) se registra en una ADR al aprobar la spec.

## Reglas

- El ERP manda: la web nunca decide un precio ni un stock. El ERP los confirma y reserva al comprar.
- Cliente único por **documento** (DNI o RUC). Al llegar un pedido, el ERP busca al cliente y lo reutiliza si ya compró en tienda, o lo crea. Sin documento, queda como cliente web sin documento hasta fusionarlo.
- Puntos como movimientos (acumular y canjear), nunca un saldo editable; el canje se reserva igual que el stock.
- Costos y márgenes nunca salen por la API ni por los eventos.
- Antes de mostrar compras de tienda física, el cliente verifica su identidad con un código al correo o WhatsApp que el ERP ya tiene.
- Todo lo que toque pagos, datos personales (Ley 29733) o permisos va a **revisión manual** en el PR.

## Despliegue

Al inicio, el mismo VPS con Docker Compose y Caddy: ERP restringido (IP o VPN), web pública, dos bases en contenedores, redes separadas, bases sin puertos abiertos, límites de memoria y CPU por contenedor, CDN delante de la web. La web pasa a otro servidor cuando haya tráfico real, sin cambiar código.

**Pago web (agregado el 2026-12-12, entrega 5.1c, `pago-web.md` sección 11):**

- **Caddy publica a internet solo `POST /v1/pasarela/aviso`** de `apps/api` (el aviso de Izipay, que se autentica por su firma). El resto de `apps/api` sigue abierto solo a la red de la tienda. Caddy debe poner la IP real al final de `X-Forwarded-For` (lo hace `reverse_proxy` por defecto): el límite de esa ruta es por IP. En el Back Office de Izipay, la «URL de notificación al final del pago» apunta a esa ruta.
- `apps/api` necesita `PASARELA` (y, con `izipay`, las cuatro `IZIPAY_*`), igual que el worker; sin `PASARELA` usa el simulador, que se niega en producción.
- **`Aspire-Shop` debe correr `pnpm contrato:sincronizar`**: rutas `POST /v1/pedidos/{id}/pago`, `POST /v1/pedidos/{id}/pago/confirmar` y `GET /v1/pedidos/{id}`, y errores `pedido_vencido`, `pedido_cancelado` y `firma_invalida` (`packages/contratos/CHANGELOG.md`).

## Pista ERP

| Etapa                                                        | Qué                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Terminada cuando                                                                                                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **E1. Cerrar facturación**                                   | Paso 8, entrega F (espera que el RUC salga de «baja de oficio»); preguntas con el contador; PSE/OSE definitivo                                                                                                                                                                                                                                                                                                                                            | Comprobante aceptado en la cuenta demo y luego en producción                                                      |
| **E2. Cierre de V1**                                         | Paso 9: dashboard básico, auditoría, backups con prueba de restauración; pendientes de seguridad (HSTS y `x-forwarded-for` en Caddy, PIN bloqueable)                                                                                                                                                                                                                                                                                                      | Respaldo restaurado en una máquina limpia                                                                         |
| **E3. VPS y piloto**                                         | Paso 10: Docker Compose, Caddy, roles de base (ADR 0017), cámara y Xprinter en equipo real, usuario admin propio                                                                                                                                                                                                                                                                                                                                          | Una tienda vendiendo con comprobantes reales                                                                      |
| **E4. Ajustes y 2.ª tienda**                                 | Lo que salga del piloto; activar la segunda tienda                                                                                                                                                                                                                                                                                                                                                                                                        | Dos tiendas operando                                                                                              |
| **E5. Clientes**                                             | Módulo de clientes: documento único, contacto, canal de origen, lista de precios por cliente, consentimiento                                                                                                                                                                                                                                                                                                                                              | Un cliente de tienda tiene una sola ficha                                                                         |
| **E5b. Pedidos por mensaje** (WhatsApp, Instagram, llamadas) | Flujo del ERP, no de la tienda: la vendedora registra el pedido (cliente por documento, SKUs, canal), el ERP reserva stock con vencimiento, se registra el pago (Yape, Plin, transferencia con número de operación) y al confirmarlo pasa a venta con comprobante y despacho o recojo. Misma `venta` con `canal` (`whatsapp`, `instagram`, `telefono`). Sin API oficial de Meta por ahora. La **reserva de stock** se construye aquí y la reutiliza la W5 | Un pedido por WhatsApp recorre reserva, pago, comprobante y despacho; Análisis puede separar las ventas por canal | E5      |
| **E5c. CRM: historial y segmentación**                       | Lectura en «Análisis» sobre la ficha de E5: compras por cliente (tienda, chat y web), frecuencia, ticket promedio, fecha de la última compra y segmentos (nuevo, frecuente, dormido) con una sola definición en `packages/core` (ADR 0018). Spec en `docs/modulos/crm.md` antes de programar. **Con datos reales del piloto** (6 a 8 semanas de ventas), igual que `analisis.md`                                                                          | Se puede listar a los clientes dormidos de una tienda y de un canal                                               | E5, E3  |
| **E6. Fase 2 del ERP**                                       | Asientos PCGE, stock mínimo, reportes por SKU (con 6 a 8 semanas de datos reales)                                                                                                                                                                                                                                                                                                                                                                         | Los que se elijan                                                                                                 |
| **E7. Puntos de beneficio**                                  | Movimientos de puntos en el ERP: acumular y canjear en caja; reglas aprobadas                                                                                                                                                                                                                                                                                                                                                                             | Una venta en tienda suma puntos y una nota de crédito los revierte                                                |
| **E8. CRM: seguimiento y campañas**                          | Notas de contacto, recordatorios de recompra, listas para escribir por WhatsApp (sin API oficial de Meta) y campañas por segmento, respetando el consentimiento de contacto (Ley 29733). Se conecta con los puntos. Su rol y permisos se deciden en la spec del CRM (candidatos: `ventas_online`, `encargada`, `gerente`)                                                                                                                                 | Una vendedora recibe la lista de clientes a contactar y registra el resultado                                     | E5c, E7 |

## Pista web

| Etapa                                 | Qué                                                                                                                                            | Terminada cuando                                                                                     | Depende de                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------ |
| **W0. Diseño** (ahora, en paralelo)   | `docs/modulos/tienda.md`, ADR de la separación, contrato de eventos y pedidos (las preguntas de puntos pasan a la E7, decisión del 2026-11-28) | Andrés las aprueba                                                                                   | Nada                           |
| **W1. Frontera en el ERP**            | `apps/api`, `core/tienda`, `outbox` y publicador en el worker, `packages/contratos`, token de servicio                                         | Un cambio de precio genera un evento firmado y reintentado; pruebas de que la API no devuelve costos | W0 aprobada                    |
| **W2. Catálogo web**                  | Repo `Aspire-Shop` con su base; catálogo desde eventos, fichas, botón de WhatsApp, caché y CDN                                                 | La web muestra el catálogo y se actualiza sola, aunque el ERP esté apagado                           | W1                             |
| **W3. Reconciliación**                | Comparación nocturna con alertas                                                                                                               | Un evento perdido a propósito se detecta y se corrige                                                | W2                             |
| **W4. Cuentas de clientes**           | Registro, login, direcciones, consentimiento                                                                                                   | Revisión manual de datos personales                                                                  | W2                             |
| **W5. Pedido y reserva**              | `POST /pedidos` idempotente; búsqueda o creación del cliente por documento; reserva de stock con vencimiento                                   | Dos compras simultáneas del último SKU y un reintento sin duplicar                                   | W4, E5, E5b (reserva de stock) |
| **W6. Pago**                          | Pasarela en modo de pruebas, webhooks firmados e idempotentes                                                                                  | Pago aprobado, rechazado y repetido sin errores                                                      | Decisión de pasarela, W5       |
| **W7. Despacho y comprobante**        | El pedido web entra al despacho y a la facturación SUNAT                                                                                       | Un pedido recorre todo hasta su comprobante                                                          | W6, E1                         |
| **W8. Vincular cuenta con historial** | Verificación por código; ver compras de tienda y web                                                                                           | Prueba de que nadie ve compras ajenas                                                                | W7, E5                         |
| **W9. Puntos en la web**              | Ver saldo y canjear con reserva                                                                                                                | Dos canjes simultáneos del mismo saldo no gastan más de lo que hay                                   | W8, E7                         |
| **W10. Endurecimiento**               | Pruebas de carga, monitoreo, prueba de fallo (ERP caído, web caída)                                                                            | La web no afecta al POS                                                                              | W9                             |

## Línea de tiempo orientativa

```
Ahora ─────────────► ~mes 3 ───────────► mes 4 ───────► mes 5-6 ──────► mes 7+
Web:  W0 · W1 · W2 · W3 · W4 · W5      W6·W7 (pago,     W8·W9·W10
      (todo en local)                   despacho; ya con
                                        el ERP en el VPS)
ERP:  E1·E2·E3 (piloto) en paralelo,    E4 (2.ª tienda)  E5·E6          E7
      con prioridad cuando salga el RUC
```

El **CRM** se construye en capas: la ficha (E5), la lectura de historial y segmentos (E5c, tras el piloto) y el seguimiento activo (E8, tras los puntos). E5 (módulo de clientes) y E5b (pedidos por mensaje, que trae la reserva de stock) deben estar listas antes de la W5; si la W5 llega primero, se adelantan. La publicación de la web (catálogo con WhatsApp) ocurre cuando se cumpla la puerta **E3 → publicar**.

## Puertas de control

**W0 → W1: cumplida el 2026-11-28** (spec `docs/modulos/tienda.md` aprobada para la W1 y ADR 0019 aceptada). El contrato de pedidos, cupones y envío se cierra antes de la W5 (puntos 8 a 30 de la spec, respondidos el 2026-11-28). Las 7 preguntas de puntos salen de la W0 y se responden antes de la E7 (punto 30).

- **W0 → W1:** spec y ADR aprobadas; contrato de eventos y de pedidos cerrado.
- **E3 → publicar la web (no para programarla):** ERP estable en el VPS, con comprobantes reales y una semana de ventas sin incidentes. Hasta entonces la tienda corre solo en local.
- **Prioridad del piloto:** cuando el RUC salga de «baja de oficio», el paso 8 F pasa antes que cualquier etapa de la web.
- **W2 → W5:** reconciliación funcionando.
- **W5 → W6:** reserva y concurrencia probadas antes de cobrar dinero real.
- **W6 → producción:** revisión manual de pagos, datos personales y permisos.

## Decisiones de Andrés que bloquean

1. **Pasarela de pago** (tarjeta, Yape, Plin): antes de W6.
2. **Preguntas de puntos:** puntos por sol, valor del punto al canjear, vencimiento, reversa por devolución o nota de crédito, mismo acumulado en tienda y web, canje en caja, base del cálculo (con IGV y descuentos). Antes de E7.
3. ~~Framework de `apps/api`~~: **Hono**, aprobado el 2026-11-28 (`docs/modulos/tienda.md`, punto 1).
4. **Dominio y correo transaccional:** dominio `aspire.com.pe` ya comprado y en Cloudflare; falta el correo transaccional (Resend).
5. **Pedidos por mensaje (E5b):** cuántas personas atienden WhatsApp e Instagram y cuántos pedidos llegan por semana. Decide si basta un registro mínimo (pedido, reserva, pago) o una bandeja con estados (nuevo, esperando pago, pagado, despachado). Antes de escribir su spec.
6. **CRM (antes de la spec de E5c):** si el uso inicial es consultar historial o hacer seguimiento activo con tareas, y qué roles lo usan.

## Ventas por mensajes (decisión del 2026-11-28)

Las ventas por WhatsApp, Instagram u otros chats **se registran en el ERP**, no en la tienda web: las atiende una persona y necesitan stock real, descuentos con tope, comprobante y despacho. Todos los canales terminan en la misma `venta` con su `canal`. Más adelante la tienda puede ofrecer enlaces de producto para enviar por chat y, después, un carrito compartido para pagar en la web lo acordado por mensaje. La integración con la API oficial de Meta queda fuera hasta que el volumen lo justifique (`docs/negocio.md`).

## Cómo se organizan los repositorios

- `Aspire-ERP` (este repo): specs, ADR, roadmap, `apps/api` y `packages/contratos`.
- `Aspire-Shop` (carpeta hermana, repo propio): solo la tienda. Su `CLAUDE.md` prohíbe acceder a la base del ERP o importar su código.
- Una sesión por repo; si una tarea toca los dos, se pide acceso a la otra carpeta en esa sesión.
- Las decisiones de negocio viven en la sección «Revisión» de `docs/modulos/tienda.md`, con fecha.

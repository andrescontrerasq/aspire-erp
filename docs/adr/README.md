# Decisiones de arquitectura (ADR)

Una ADR por decisión técnica que no se deduce del código y que costaría rehacer. Formato corto: contexto, decisión, alternativas descartadas y consecuencias.

- **Nueva decisión:** archivo `NNNN-titulo-corto.md` con el siguiente número y estado **Propuesta**; pasa a **Aceptada** cuando Andrés la aprueba.
- **Cambiar una decisión:** no se edita la ADR aceptada; se escribe una nueva que la **reemplaza** y se marca la anterior como **Reemplazada por NNNN**.
- Las decisiones de negocio (precios, tallas, permisos) viven en la spec del módulo (`docs/modulos/`), en su sección "Revisión", con fecha.

| N.° | Decisión | Estado |
|---|---|---|
| [0001](0001-autenticacion-sin-rutas-http.md) | Better Auth sin rutas HTTP: todo pasa por Server Actions | Aceptada |
| [0002](0002-permisos-en-core.md) | Permisos como lista cerrada en `core`, verificados dentro de cada función | Aceptada |
| [0003](0003-limite-de-intentos.md) | Bloqueo por usuario (5 seguidos) y límite por IP (20 fallos); el PIN de aprobación, por caja (2026-12-13) | Aceptada |
| [0004](0004-dinero-con-decimal-js.md) | Dinero con `decimal.js` detrás de `core/dinero`, siempre como texto | Aceptada |
| [0005](0005-inmutabilidad-en-la-base.md) | Inmutabilidad y reglas críticas también en la base (triggers, CHECK, índices parciales) | Aceptada |
| [0006](0006-codigo-interno-ean13-29.md) | Código de barras interno EAN-13 con prefijo 29 | Aceptada |
| [0007](0007-csp-con-nonce.md) | CSP con nonce por solicitud en `proxy.ts` | Aceptada |
| [0008](0008-fronteras-entre-paquetes.md) | Fronteras entre paquetes: las apps no tocan `@aspire/db`; el navegador usa `@aspire/core/cliente` | Aceptada |
| [0009](0009-pruebas-e2e.md) | Pruebas e2e con Playwright: 2 workers, tiempos y datos propios | Aceptada; las dos corridas, reemplazadas por 0020 |
| [0010](0010-bloqueo-de-stock.md) | Bloqueo del stock con candados consultivos y pruebas de integración locales | Aceptada |
| [0011](0011-escaneo-con-camara.md) | Escaneo con la cámara del celular: `barcode-detector`, `.wasm` servido por el ERP, `wasm-unsafe-eval` y `camera=(self)` | Aceptada |
| [0012](0012-worktrees-en-paralelo.md) | Sesiones en paralelo: un worktree, una base `aspire_wt<n>` y un puerto `300<n>` por sesión | Aceptada |
| [0013](0013-e2e-de-una-sesion-a-la-vez.md) | Las e2e corren de una sesión a la vez; el turno lo da la sesión coordinadora | Aceptada |
| [0014](0014-e2e-contra-el-build.md) | Las e2e corren contra el build de producción, en el puerto `PORT` + 100 y sin reutilizar servidores | Aceptada |
| [0015](0015-e2e-sesion-por-rol-y-datos-con-core.md) | Las e2e reutilizan la sesión de cada rol (en memoria, por worker) y preparan sus datos con `core` | Aceptada |
| [0016](0016-roles-por-area.md) | Roles por área de la empresa; `comercial` y `producto` después de V1 | Aceptada |
| [0017](0017-roles-de-base-de-datos.md) | Roles de base de datos con mínimo privilegio: migrador, app, analytics, API y respaldo | Aceptada |
| [0018](0018-menu-por-modulos-y-erp-para-decidir.md) | Menú por módulos y un ERP que sirve para operar y para decidir con datos | Aceptada |
| [0019](0019-tienda-virtual-independiente.md) | Tienda virtual independiente: repo y base propios, conectada al ERP por API y eventos | Aceptada |
| [0020](0020-orquestacion-de-agentes-y-ci-con-postgresql.md) | Orquestación de agentes por modelo (Opus coordina, Sonnet y Haiku por dificultad), aprobación una vez por módulo, una corrida de e2e por PR y CI con PostgreSQL | Aceptada |
| [0021](0021-venta-web-sin-usuario.md) | La venta web y la cancelación automática del recojo se registran sin usuario: nulos acotados por `CHECK` y triggers en venta, pago, devolución, comprobante y kardex | Aceptada (Andrés, 2026-12-12) |
| [0022](0022-despliegue-y-respaldos.md) | Despliegue en un VPS con Docker Compose y Caddy, y respaldos cifrados en R2 con bloqueo de borrado | Aceptada (Andrés, 2026-12-24) |

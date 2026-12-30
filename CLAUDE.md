# Aspire ERP

ERP propio para una empresa familiar de artículos deportivos en Lima, Perú. Una sola empresa (NO multi-tenant), 2 tiendas físicas y una tienda virtual **independiente** (repo `Aspire-Shop`, carpeta hermana de este repo, con su propia base de datos) que se comunica con el ERP por una API y eventos (ADR 0019).

Interfaz en español (Perú). Moneda PEN (S/). Zona horaria America/Lima.

## Visión (ADR 0018)
El ERP tiene dos fines con el mismo peso: **operar** (registrar bien cada venta, compra, movimiento de stock y caja) y **decidir** (convertir esos registros en información para decisiones estratégicas: qué comprar, a quién, qué liquidar, qué tienda reforzar). Todo módulo nuevo se diseña respondiendo qué registra y qué decisión ayuda a tomar. Los indicadores tienen una sola definición, en `packages/core`. El menú se organiza en módulos conectados; las lecturas para decidir viven en «Análisis».

## Dónde está cada cosa
Lee solo lo que la tarea necesite:
- `docs/ESTADO.md` — qué se hizo en la última sesión y cuál es el siguiente paso. **Léelo al iniciar cada sesión.**
- `docs/negocio.md` — contexto del negocio, roles y flujos de tienda.
- `docs/roadmap-maestro.md` — **orden de trabajo aprobado** (2026-12-09): olas, fila de migraciones, carril local y un brief por entrega con sus subtareas y modelo. **Léelo antes de abrir o repartir una entrega.**
- `docs/roadmap.md` — fases y alcance.
- `docs/roadmap-tienda.md` — etapas de la tienda virtual (pista ERP y pista web), puertas de control y decisiones pendientes. Léelo antes de trabajar en la tienda, la API o los eventos.
- `docs/organizacion.md` — áreas de la empresa y qué rol del ERP cubre cada una. Léelo antes de diseñar permisos o roles.
- `docs/modelo-datos.md` — tablas y relaciones.
- `docs/modulos/<modulo>.md` — especificación de cada módulo. Si no existe, se escribe y se aprueba ANTES de programar el módulo.
- `docs/despliegue.md` — instalar, actualizar, volver atrás y restaurar el ERP en el VPS.
- `docs/piloto.md` — piloto en dos etapas, primero ventas por chat y después la tienda física: carga inicial, ensayo, primeras boletas reales, rutina diaria y qué hacer si algo falla.
- `docs/adr/` — decisiones de arquitectura (índice en `docs/adr/README.md`). Léelas antes de tocar autenticación, permisos, dinero, la base o la CSP.
- `docs/marca/marca.md` — colores, tipografías y tono de la marca. Léelo antes de diseñar o cambiar pantallas.
- `.claude/rules/` — reglas de datos, seguridad y pruebas (se cargan solas).

Si alguno de estos archivos aún no existe, dilo y propón crearlo; no inventes su contenido.

## Stack (no cambiar sin aprobación explícita)
- Monorepo pnpm workspaces + Turborepo. TypeScript estricto en todo.
- `apps/erp` — Next.js (App Router) + React: ERP y POS.
- `apps/worker` — colas con pg-boss: SUNAT, guías, correos y, con la tienda, el envío de eventos (`outbox`).
- `apps/api` — **existe desde la W1c3** (`docs/roadmap-tienda.md`, ADR 0019; puerto 3200, rol `aspire_api`, `PORT_API`): única superficie pública del ERP, solo para la tienda. Delgada: valida con Zod y llama a `core/tienda`. Framework: **Hono** (aprobado 2026-11-28, `docs/modulos/tienda.md`, punto 1; sus paquetes se justifican en la W1c).
- `packages/contratos` — **previsto**: esquemas Zod de eventos y pedidos compartidos con la tienda.
- La tienda virtual **no** vive en este repo: es `Aspire-Shop` (repo y base propios). No importa código del ERP ni accede a su base.
- `packages/db` — PostgreSQL + Drizzle ORM + migraciones versionadas.
- `packages/core` — lógica de negocio por módulo.
- `packages/ui` — Tailwind CSS + shadcn/ui; tokens de marca en `tokens.css`.
- `packages/sunat` — cliente del proveedor PSE/OSE, detrás de una interfaz.
- Zod, React Hook Form, TanStack Table, Recharts, Better Auth, Vitest, Playwright, Sentry.
- `analytics/` — Python. Solo lee el esquema `analytics`; solo escribe en el esquema `ml`.
- Infra: VPS + Docker Compose + Caddy. Backups diarios a almacenamiento S3.

## Reglas de oro
1. **Toda regla de negocio vive en `packages/core`.** Las apps solo llaman a `core`; un módulo no toca las tablas de otro, usa sus funciones públicas.
2. **Dinero nunca en `float`.** `numeric(14,2)` en la base y aritmética decimal en el código.
3. **El stock solo cambia por movimientos de kardex.** Nunca se edita un saldo.
4. **Los documentos emitidos no se editan ni se borran.** Se anulan con nota de crédito o comunicación de baja.
5. **La autorización se verifica en el servidor** (rol × tienda × acción) y toda entrada externa se valida con Zod.
6. **Nunca se edita una migración ya aplicada.** Siempre una nueva.

El detalle está en `.claude/rules/`.

## Roles
`admin` (todo) · `operaciones` (compras, almacén, transferencias, despacho; todas las tiendas) · `encargada` (su tienda, caja, aprobaciones) · `vendedora` (POS y stock de su tienda) · `contador` (finanzas y contabilidad; sin precios ni stock) · `compras` (proveedores, órdenes y facturas de compra; no libera ni recibe contra una orden) · `gerente` (libera compras y consulta costos y reportes; no administra) · `ventas_online` (la vendedora online: arma pedidos por WhatsApp, Instagram, Facebook y teléfono; no cambia precios ni ve costos; ADR 0016).

Previstos pero **no se crean en V1**: `comercial` (jefe comercial, que cambia precios) y `producto` (ADR 0016). `ventas_online` sí se creó (2026-11-28, pedidos por mensaje). Los roles siguen las áreas de la empresa, no las personas; se agregan cuando haya quien los ocupe.

## Forma de trabajar
- Tarea no trivial: primero un plan, y espera aprobación.
- Módulo nuevo: primero su spec en `docs/modulos/`, luego pruebas, luego código, luego pantallas.
- Una funcionalidad por rama (`feat/<modulo>-<descripcion>`). Commits pequeños, Conventional Commits en español.
- Antes de dar algo por terminado: `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde. Si algo falla, repórtalo; no lo ocultes ni desactives la prueba.
- No agregues dependencias sin justificar por qué y qué alternativa descartaste.
- Nombres del dominio en español y consistentes: venta, comprobante, kardex, arqueo, asiento.
- Si una instrucción contradice estas reglas o una spec, avisa antes de proceder.
- Al cerrar la sesión, actualiza `docs/ESTADO.md`.
- Dos repos: `Aspire-ERP` (aquí: specs, ADR, roadmap, `apps/api`, `packages/contratos`) y `Aspire-Shop` (solo la tienda). Una sesión por repo; si una tarea toca los dos, se pide acceso a la otra carpeta en esa sesión. Las decisiones de negocio de la tienda viven aquí, en `docs/modulos/tienda.md`.

## Convenciones acordadas
**Entregas y PR**
- Un módulo se construye en entregas chicas, cada una con su rama y su PR: spec → reglas puras en `core` (con TDD) → tablas y seed → pantallas. Si una pantalla es grande, se parte (por ejemplo C1 y C2).
- Si una entrega depende de otra que aún no se fusiona, su PR se abre **apilado** (base = la rama anterior) y se avisa en la descripción. Se fusionan en orden.
- Andrés fusiona con **squash** y el título del PR. Las ramas se borran solas en GitHub; en local se borran solo después de comprobar que su contenido ya está en `main`.
- Descripción del PR: resumen, decisiones, **Revisión manual** (todo lo que toque permisos, contraseñas, dinero, comprobantes o datos personales) y **Pruebas** (qué se corrió y qué no).
- Auto-fix queda activo en cada PR que se abre: los fallos de CI y conflictos se corrigen sin preguntar; los comentarios de revisión se muestran antes de actuar.

**Decisiones**
- Las de negocio quedan en la sección "Revisión" de la spec del módulo, con fecha. Si una pregunta no se entiende, se explica con un ejemplo concreto antes de proponer.
- Las técnicas que no se deducen del código van en una ADR nueva (`docs/adr/`).
- Cambiar algo aprobado (un número de la spec, una regla) se pide primero y se registra con fecha.

**Antes de dar por terminada una entrega**
- `pnpm format:check`, `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde, y la CI en verde (con integración y migraciones sobre PostgreSQL cuando exista el job, ADR 0020).
- `pnpm test:e2e` en verde **una vez por PR**; **dos veces seguidas** al cerrar un módulo o si el PR toca dinero, permisos o comprobantes (ADR 0020, que reemplaza esa regla de la ADR 0009). Desde 2026-12-13 las corre la CI (job «E2e (Playwright)»): la corrida local ya no es obligatoria y las dos corridas pueden ser dos corridas verdes de la CI.
- Las pantallas nuevas se revisan a ojo en el navegador (con un usuario demo) y se corrigen los detalles de diseño.
- Lo que no se pudo probar se dice explícitamente.

**Trabajo en paralelo (ADR 0012)**
- La sesión principal coordina: escribe specs, decide, revisa y reparte. Cada tarea delegada es una sesión aparte con su **worktree, su rama y su PR**, y su brief dice qué archivos toca y cuándo está terminada.
- **Orquestación (ADR 0020):** un **coordinador Opus** divide cada entrega del roadmap maestro en subtareas y asigna el modelo, en este orden: (1) dinero, stock, caja, permisos, datos personales, comprobantes, migraciones o contrato con la tienda → **Opus**, aunque sea chico; (2) código que sigue un patrón existente con spec aprobada (pantallas, servicios calcados, e2e, CI, seeds, docs técnicas) → **Sonnet**; (3) solo leer, buscar o cambios mecánicos → **Haiku**, que nunca escribe código en `core`; (4) con duda, el de arriba.
- **Escalamiento:** Sonnet o Haiku paran y devuelven la tarea si algo es ambiguo o delicado; dos intentos con pruebas en rojo suben la tarea a Opus. Todo PR de Sonnet con «Revisión manual» lo revisa Opus antes de Andrés.
- Las reglas no cambian por delegar: el TDD sobre los casos aprobados de la spec (aprobación una vez por módulo, `.claude/rules/pruebas.md`), la sección «Revisión manual» del PR y las pruebas en verde valen igual en cada sesión.
- Los agentes en la nube no tienen la base local ni el `.env`: escriben specs, reglas con TDD, pantallas y migraciones; la CI aplica las migraciones y corre la integración; las e2e y lo real (SUNAT, VPS, R2, Izipay, equipos) se hacen en local.
- No se lanzan en paralelo dos tareas que toquen los mismos archivos, ni dos con migraciones nuevas (el número de migración chocaría). `docs/ESTADO.md` lo actualiza solo la sesión coordinadora.
- Primeros pasos en un worktree que corra integración o e2e: `pnpm install`, `pnpm worktree:preparar <n>` (el `n` del 1 al 9 lo asigna el coordinador, sin repetir entre sesiones activas; crea la base y sus roles con `ADMIN_DATABASE_URL`), `pnpm db:migrate`, `pnpm db:seed:demo`, `pnpm db:seed:usuarios`. Las e2e construyen el ERP y lo levantan en `http://localhost:310<n>` solas (ADR 0014); para verlo en el navegador, `.claude/launch.json` con `runtimeArgs: ["--filter", "@aspire/erp", "dev", "--port", "300<n>"]` y `port: 300<n>`. Al terminar: `pnpm worktree:borrar-base <n>`.
- **Las e2e corren de una sesión a la vez** (ADR 0013): el coordinador da el turno. Mientras esperan, las sesiones corren lint, typecheck, test e integración y pueden abrir su PR con las e2e pendientes. Una corrida con `--workers=1` o que coincidió con la de otra sesión no cuenta.
- Máximo 3 sesiones a la vez al empezar: cada una puede pedir aprobaciones.

**Pendientes que no se olvidan**
- Todo lo que falta está en `docs/roadmap-maestro.md` (olas, carril local y lo que hace Andrés). Si aparece algo nuevo, se agrega ahí con fecha, no aquí.

## Comandos
- Primera vez: copiar `.env.example` a `.env` (raíz), generar `BETTER_AUTH_SECRET` (comando en `.env.example`) y `pnpm install`.
- Roles de base de datos (ADR 0017): en el `.env` llena las cuatro claves `DB_*_PASSWORD` y pon cada una en su URL (`DATABASE_URL` = `aspire_app`, `MIGRATION_DATABASE_URL` = `aspire_migrator`, `API_DATABASE_URL` = `aspire_api`, la API de la tienda); luego `pnpm db:up`, `pnpm db:roles` y `pnpm db:migrate`. Sin eso, las migraciones y la app no conectan.
- `pnpm db:up` · `pnpm db:down` — encender o apagar PostgreSQL local (Docker)
- `pnpm db:reset` — borrar la base local y crearla de nuevo con la clave del `.env` (se pierden los datos locales)
- `pnpm dev` — levantar todo en local (ERP en http://localhost:3000 y worker)
- `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:e2e` · `pnpm format`
- `pnpm test:e2e` (local opcional; la CI lo corre en cada PR) corre contra el build de producción (Turbo lo reutiliza si el código no cambió) en el puerto 3100 (`310<n>` en un worktree): un `pnpm dev` encendido no estorba (ADR 0014)
- `pnpm test:integracion` — pruebas contra el PostgreSQL local (`*.integracion.test.ts`; no corren en `pnpm test`; la CI las corre en el job «Migraciones e integración» sobre una base vacía con los seeds de desarrollo, ADR 0020). Corren como `aspire_app` y una (triggers con el dueño) usa `MIGRATION_DATABASE_URL`: el `.env` debe tener las dos URL (ADR 0017)
- Probar la cámara en un celular (ADR 0011): necesita HTTPS. Opciones: `next dev --experimental-https -H 0.0.0.0` en `apps/erp` y abrir la IP de la laptop aceptando el certificado de desarrollo, o un túnel. Aún no se probó en un equipo real; anotar aquí lo que funcione.
- `pnpm db:roles` — crea o actualiza los roles `aspire_migrator`, `aspire_app`, `aspire_analytics` y `aspire_api` en la base de `ADMIN_DATABASE_URL` (idempotente; en un worktree lo hace `worktree:preparar`)
- `pnpm db:generate` · `pnpm db:migrate` — migraciones Drizzle (corren como `aspire_migrator`)
- `pnpm db:token-tienda crear|desactivar|listar <nombre>` — tokens de servicio de la tienda (se muestran una sola vez; en la base solo queda su hash) · `pnpm db:crear-admin` — crear el primer admin, solo con la base sin admins (producción); en desarrollo ya hay admins demo: el usuario propio se crea desde Usuarios · `pnpm db:seed:usuarios` — un usuario demo por rol; contraseñas en `.usuarios-demo.local.txt` (solo desarrollo)
- `pnpm db:seed` — datos base (almacén de tránsito, tallas, colores, lista base) · `pnpm db:seed:demo` — además, empresa, locales, cajas, series, categorías y marcas ficticios (solo desarrollo; lo necesitan las pruebas e2e) · `pnpm db:seed:stock` — productos demo con stock en el central y las tiendas (solo desarrollo; requiere los usuarios demo)
- `pnpm db:seed:historial` — unos 7 meses de ventas ficticias (≈840 ventas de caja con turnos, ≈85 pedidos por mensaje, devoluciones con nota de crédito, 58 clientes: frecuentes, nuevos, en riesgo, dormidos, ocasionales y empresas) para probar Análisis y el CRM. Solo desarrollo; se crea todo con las funciones de `core` y fechas pasadas; es determinista y corre una sola vez (después de `db:seed:demo` y `db:seed:usuarios`; las cajas sin turno abierto; tarda unos 4 minutos). Para repetirlo: `pnpm db:reset` y los seeds de nuevo

Versiones fijadas a propósito: TypeScript 6.0 (typescript-eslint aún no soporta TS 7) y ESLint 9 (los plugins de Next aún no soportan ESLint 10). Las versiones viven en el `catalog` de `pnpm-workspace.yaml`. pnpm bloquea paquetes publicados hace menos de un día; no se agregan excepciones.

## Fase actual
**V1 — piloto en 1 tienda.** Maestros, catálogo con variantes, inventario y transferencias, compras locales, POS con caja por turno, facturación SUNAT vía PSE/OSE, dashboard básico, auditoría y backups. No construyas nada de Fase 2 o 3 sin que se pida. El alcance completo está en `docs/roadmap.md`.

**Desde el 2026-12-09 manda `docs/roadmap-maestro.md`:** completar el ERP hasta la Fase 2 y todo lo que la tienda web necesita del ERP, en olas, con el piloto en un carril local en paralelo. Lo que no esté en ese roadmap no se construye sin que se pida.

**Frente activo desde 2026-11-28: la tienda virtual** (decisión de Andrés; adelanta esa parte de la Fase 2). Se programa en local siguiendo `docs/roadmap-tienda.md`. Lo que sigue bloqueando la salida a producción: cierre de V1 y ERP estable en el VPS (el paso 8 F se cerró el 2026-12-30; lo pendiente de boletas reales está en L8). **La web no se publica ni cobra dinero real hasta que el ERP esté en el VPS con comprobantes reales y una semana estable.** Del resto de la Fase 2 no se construye nada sin que se pida.

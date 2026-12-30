# 0020. Orquestación de agentes por modelo, aprobación por módulo y CI con PostgreSQL

**Estado:** Aceptada (2026-12-09) · **Aplica a:** forma de trabajar (no afecta producción) · **Reemplaza en parte:** ADR 0009 (la regla de las dos corridas de e2e). **Complementa:** ADR 0012 y 0013.

## Contexto

Andrés aprobó el 2026-12-09 el roadmap maestro (`docs/roadmap-maestro.md`): completar el ERP hasta la Fase 2 y lo que la tienda web necesita, repartido como trabajo de agentes de Claude (Proyectos). Con las reglas de antes, los agentes se traban:

- `.claude/rules/pruebas.md` pedía mostrar las pruebas y **esperar aprobación en cada entrega** con dinero o stock: cada agente se quedaba esperando a Andrés.
- La ADR 0009 exigía las e2e **dos veces seguidas** en toda entrega: ~6 min de la laptop por PR, y las e2e corren de una sesión a la vez (ADR 0013).
- Los agentes en la nube **no tienen el PostgreSQL local ni el `.env`**: no pueden aplicar migraciones ni correr las pruebas de integración, y la CI tampoco las corre.
- `CLAUDE.md` asignaba modelo por tipo de tarea, pero no decía quién divide las entregas ni cuándo una tarea sube de modelo.

## Decisión

### Orquestación

- **Un coordinador Opus** por proyecto. No programa: lee `docs/ESTADO.md` y el roadmap, abre la entrega de la ola, la divide en subtareas, asigna modelo y número de migración, revisa cada PR, pide las aprobaciones a Andrés, da el turno de e2e y es el único que actualiza `docs/ESTADO.md`.
- **Elección del modelo, en este orden:**
  1. Toca dinero, stock, caja, permisos, datos personales, comprobantes, migraciones o el contrato con la tienda → **Opus**, aunque sea chico.
  2. Código nuevo que sigue un patrón existente, con spec aprobada (pantallas, servicios calcados, e2e, CI, seeds, docs técnicas) → **Sonnet**.
  3. Solo leer, buscar o un cambio mecánico (inventarios de código, coherencia entre docs, formato) → **Haiku**. Haiku nunca escribe código en `packages/core`.
  4. Con duda, el modelo de arriba.
- **Escalamiento:** Sonnet o Haiku paran y devuelven la tarea si algo es ambiguo o delicado; dos intentos con pruebas en rojo suben la tarea a Opus.
- **Revisión:** todo PR de Sonnet con «Revisión manual» pasa por una revisión de Opus antes de llegar a Andrés.
- **Límites:** máximo 3 agentes a la vez y **una sola migración en curso**; dentro de una ola las migraciones van en fila (`docs/roadmap-maestro.md`, sección 4).
- Si la herramienta no permite elegir el modelo por subtarea, el coordinador lo deja escrito en el brief y se elige al abrir cada sesión.

### Aprobación una vez por módulo

Andrés aprueba **una vez** la spec del módulo **con sus casos de prueba escritos** (entradas y resultado esperado). Después, pruebas, código y pantallas siguen sin pausas; las pruebas deben calzar con esos casos. Andrés revisa el PR por su sección «Revisión manual». Si al implementar aparece un caso nuevo de dinero, stock o contabilidad, se agrega a la spec y se pide aprobación de ese caso.

### E2e

- **Una corrida en verde por PR.**
- **Dos corridas seguidas** al cerrar un módulo o cuando el PR toca dinero, permisos o comprobantes.
- Siguen valiendo las ADR 0013 (una sesión a la vez) y 0014 (contra el build).

### CI con PostgreSQL

Un job de GitHub Actions levanta un servicio PostgreSQL, crea los roles con **claves generadas solo para la prueba**, aplica todas las migraciones en una base vacía y corre `pnpm test:integracion` en cada PR. Las e2e pasan a la CI en una entrega posterior (roadmap, entrega 6.4); hasta entonces corren en local. Ningún secreto real va a la CI ni a la nube; Nubefact queda en `NUBEFACT_MODO=falso`.

### Datos de demo para análisis

Los reportes de «Análisis» y el CRM se programan con un seed de historial de ventas de demo (solo desarrollo) y se afinan cuando haya datos reales del piloto. Sus umbrales son parámetros.

## Alternativas descartadas

- **Mantener la aprobación por entrega:** con agentes en paralelo, Andrés se vuelve el cuello de botella y los agentes esperan sin avanzar.
- **Todo en local (solo ADR 0012):** funciona, pero ata todo el trabajo a la laptop encendida y a pocas sesiones a la vez.
- **Entorno de nube con PostgreSQL para cada agente:** un script de arranque por sesión que hay que mantener, arranques más lentos y e2e más frágiles. La CI resuelve la integración para cualquier origen del PR.
- **Un solo modelo para todo:** Opus en todo es caro y lento para pantallas y lecturas; Sonnet en todo ya mostró que el código de permisos pide una segunda mirada (módulo de clientes, 2026-12-09).

## Consecuencias

- `CLAUDE.md` y `.claude/rules/pruebas.md` se actualizan con estas reglas; la ADR 0009 queda reemplazada en su regla de las dos corridas.
- Las sesiones locales con worktree (ADR 0012) siguen valiendo para lo que necesita la base local, los equipos reales o servicios externos (carril local del roadmap).
- Una migración rota se detecta en la CI antes de fusionar.
- Menos puntos de control intermedios: el control está en la spec aprobada con casos, en la revisión de Opus y en la «Revisión manual» del PR.

## Nota 2026-12-13: las e2e ya corren en la CI (entrega 6.4)

El job «E2e (Playwright)» de `.github/workflows/ci.yml` corre `pnpm test:e2e` en cada PR, con su propio PostgreSQL, claves efímeras, el build de producción del ERP (ADR 0014) y Chromium; si falla, sube el reporte de Playwright como artefacto. Por eso **la corrida local de las e2e deja de ser obligatoria** (sigue disponible para depurar). La regla de «una corrida en verde por PR» la cumple la CI, y las «dos corridas seguidas» al cerrar un módulo o tocar dinero, permisos o comprobantes pueden ser **dos corridas verdes de la CI** (por ejemplo, volver a ejecutar el job). Lo que necesita equipos reales o servicios externos sigue en el carril local.

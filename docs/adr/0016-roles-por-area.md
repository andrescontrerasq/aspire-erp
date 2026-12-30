# 0016 — Roles por área de la empresa

**Estado:** Aceptada (2026-11-26)

## Contexto

La estructura de la empresa (`docs/organizacion.md`) define seis áreas. Hoy Andrés cubre varias y el equipo es de 6 a 15 personas. Los permisos son una lista cerrada en `core` (ADR 0002).

## Decisión

- Los roles del ERP siguen las **áreas**, no las personas. Un cargo nuevo se cubre con un rol existente o con uno nuevo agregado por migración.
- `admin` sigue siendo el de Andrés, con acceso a todo.
- Se prevén dos roles nuevos, `comercial` y `producto`, que **no se crean en V1**: se agregan cuando haya una persona que los ocupe, con su columna en la matriz de `docs/modulos/acceso.md`, una migración al `CHECK` del rol y aprobación.
- `comercial` podrá cambiar precios, escalas y listas directamente (sin flujo de propuesta y aprobación) mientras la empresa sea pequeña. Al crecer se revisa con una ADR nueva.
- Supply chain se muestra así en pantalla y usa `operaciones` y `compras`.
- **Actualización 2026-11-28:** se crea `ventas_online`, la vendedora online de los pedidos por chat (`docs/modulos/pedidos-mensaje.md`). Es un rol distinto de `comercial`: no cambia precios. `comercial` sigue previsto para el jefe comercial.

## Alternativas descartadas

- Una tabla de permisos editable: más riesgo de dar permisos por error, sin beneficio con pocos roles.
- Crear `comercial` y `producto` ya: roles sin personas, más matriz que probar y mantener.
- Flujo de propuesta y aprobación de precios desde el inicio: burocracia para un equipo donde quien fija precios es quien los aprueba.

## Consecuencias

- Sin cambios de código en V1.
- Cuando se creen los roles, hay que revisar auditoría de precios (ya registrada) y dejar fecha en la sección «Revisión» de `acceso.md`.

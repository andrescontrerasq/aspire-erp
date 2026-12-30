# 0002. Permisos como lista cerrada en `core`

**Estado:** Aceptada (2026-11-11) · **Módulo:** acceso

## Contexto

La regla de oro 5 exige autorizar en el servidor por rol × tienda × acción. Somos 6 a 15 personas con 5 roles. La matriz está aprobada en `docs/modulos/acceso.md`, sección 4.

## Decisión

- La matriz es **código**: `PERMISOS` en `packages/core/src/acceso/permisos.ts`, con su prueba `permisos.test.ts` que la repite como especificación (170 casos).
- `autorizar(actor, accion, { localId, creadoPor })` lanza `ErrorNoAutorizado` con el motivo (`rol`, `local`, `inactivo`, `vencido`, `separacion_funciones`).
- **Cada función de `core` que lee o cambia datos llama a `autorizar` por dentro.** Una pantalla o Server Action nunca puede olvidarse del permiso. Las pantallas usan `puedeEnAlgunLocal` solo para mostrar u ocultar menús y botones.
- El actor se arma en el servidor desde la base (`obtenerActor`), nunca con datos del cliente.
- Separación de funciones (aprobar ajuste, recibir transferencia, aprobar compra): `autorizar` exige `creadoPor` y rechaza al mismo usuario.

## Alternativas descartadas

- **Tabla de permisos editable desde la app:** abre la puerta a dar permisos por error y no aporta con pocos roles.

## Consecuencias

- Una acción nueva se agrega en `PERMISOS` **y** en la tabla de la prueba; cambiar la matriz exige cambiar antes la spec.
- Un rol nuevo (por ejemplo `soporte`) necesita una migración nueva para el `CHECK` de `usuario.rol`.

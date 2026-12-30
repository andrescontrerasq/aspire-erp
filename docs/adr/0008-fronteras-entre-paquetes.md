# 0008. Fronteras entre paquetes

**Estado:** Aceptada (2026-11-11) · **Aplica a:** todo el monorepo

## Contexto

Regla de oro 1: toda regla de negocio vive en `packages/core` y las apps solo la llaman. En Next, un componente cliente que importe código de servidor arrastra al navegador el driver de PostgreSQL.

## Decisión

- **Las apps no importan `@aspire/db`.** Lo prohíbe una regla de lint (`no-restricted-imports`). Todo acceso a datos pasa por funciones de `@aspire/core` (incluso utilidades como `cerrarConexion` para scripts y pruebas).
- **Los componentes cliente (`"use client"`) importan de `@aspire/core/cliente`**: constantes y funciones puras (roles, acciones, tipos de documento), sin base de datos. Nunca de `@aspire/core`, salvo `import type`.
- Las Server Actions viven junto a la pantalla (`acciones.ts`), validan la entrada con Zod, llaman a `core` y traducen errores con `ejecutar()` (`apps/erp/src/servidor/acciones.ts`). Un archivo `"use server"` solo exporta funciones `async`.
- Los id que viajan ligados con `.bind` se validan igual (`z.uuid()`): pasan por el cliente.
- Persistencia y reglas puras separadas dentro de `core`: las reglas puras (`permisos`, `politicas`, `precios`, `codigos`, `dinero`) se prueban sin base de datos.

## Consecuencias

- Una pantalla nueva nunca escribe SQL ni importa tablas.
- Si una pantalla cliente necesita algo de `core`, se agrega a `cliente.ts` solo si es puro.

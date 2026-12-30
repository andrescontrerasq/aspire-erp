# 0015. Las e2e reutilizan la sesión de cada rol y preparan sus datos con `core`

**Estado:** Aceptada (2026-11-22) · **Complementa:** [0009](0009-pruebas-e2e.md) y [0014](0014-e2e-contra-el-build.md) · **Módulos:** pruebas e2e (no afecta producción)

## Contexto

- Cada `ingresarComo` entraba por la pantalla: abre `/ingresar`, llena el formulario y espera la acción del servidor, que verifica la contraseña, revisa el bloqueo y el límite por IP y registra la auditoría. Son 98 llamadas en 17 specs (algunas dentro de bucles): **unos 123 ingresos por corrida**, contados en la auditoría el 2026-11-22. Casi todas solo necesitan la sesión para probar otra cosa. El ingreso en sí lo prueba `acceso.spec.ts` (usuario, correo, contraseña errada, bloqueo, cambio obligatorio y `desde`), que no usa `ingresarComo`.
- Las pruebas preparaban sus datos por la pantalla: 14 llamadas crean su producto con el formulario de `/catalogo/productos/nuevo`, y 7 crean producto y proveedor (`prepararCompra`), entrando como admin solo para eso. El formulario de producto ya lo prueban dos pruebas de `catalogo.spec.ts`, y el de proveedor, `proveedores.spec.ts`.
- Cuatro specs ya preparan stock y locales con `core` (`cargarStockDePrueba`, `crearLocalDePrueba`).

## Decisión

- **Una sesión por rol y worker, en memoria.** La primera vez que un worker necesita un rol, `ingresarComo` entra por la pantalla, como antes, y guarda las cookies de la sesión de Better Auth (`aspire.*`; `__Secure-aspire.*` en el build) en la memoria del proceso. Las siguientes veces quita las cookies de sesión del contexto, pone las guardadas y abre `/`. Si la sesión ya no vale (una prueba cerró sesión), el ERP manda a `/ingresar` y se entra de nuevo por la pantalla. En los dos casos comprueba que la barra muestre a esa persona.
- **Nada se escribe en disco**: ni `storageState` ni archivos con tokens. El caché muere con el worker, y Playwright lo reinicia tras una prueba fallida.
- **El servidor no cambia**: revisa la sesión en cada solicitud (sin `cookieCache`, con `revisarSesion`), así que una sesión cerrada, vencida o de un usuario desactivado no se puede reutilizar. No hay rutas, banderas ni variables que salten el login, los permisos o el límite por IP.
- **Solo las cookies de la sesión**: la del equipo de caja (`aspire-equipo-caja`) y la de la tienda activa (`aspire-tienda-activa`) siguen siendo de cada prueba.
- **Datos con `core`.** `crearProducto` y `prepararCompra` (`e2e/ayudas.ts`) llaman a las mismas funciones públicas que las acciones del servidor (`crearProducto`, `crearProveedor`), con el admin de las e2e como actor: se verifican los permisos (ADR 0002), se valida con Zod y queda la auditoría. `crearProducto` abre la ficha del producto, como antes, y `prepararCompra` ya no entra como admin.
- Lo que prueba una pantalla sigue por la pantalla: «el admin crea un producto…» y «operaciones crea productos pero no pone precios» usan `crearProductoPorPantalla`.
- Cada spec que usa `core`, directo o por estas ayudas, cierra su conexión en `test.afterAll`.

## Alternativas descartadas

- **`storageState` con un proyecto de preparación**, como sugiere Playwright: deja los tokens de sesión en archivos y comparte una misma sesión entre los dos workers. Además, muchas pruebas cambian de rol a mitad de camino (las de compras pasan por cuatro personas), y un `storageState` se fija por prueba.
- **Crear la sesión directo en la base o con `auth.api`**: sería más rápido, pero la sesión saldría de un camino que la app no tiene. Con el caché, la primera sesión de cada rol sale del login real.
- **Una ruta o variable solo para pruebas** que entre sin contraseña o sin límite: sería una puerta trasera que podría llegar a producción.
- **Preparar los datos con SQL directo**: se saltaría las validaciones, los permisos y la auditoría de `core`.

## Consecuencias

- Medición en la laptop (2026-11-22; 81 pruebas, 2 workers, la misma base): los ingresos por pantalla bajaron de ~123 a **30 por corrida** (la primera sesión de cada rol en cada worker, las que siguen a un «Cerrar sesión» y las de `acceso.spec.ts` y `usuarios.spec.ts`). Dos corridas seguidas: 81/81 en **2.0 y 1.8 min** (con la ADR 0014 sola, 2.5 y 2.0 min). La suma de los tiempos de cada prueba bajó de 3.6–4.5 a 3.2–3.5 min, y las de compras con varias personas, de 6–13 s a 4–10 s.
- Una prueba que necesite una sesión nueva (por ejemplo, para probar el ingreso) entra por la pantalla sin `ingresarComo`, como `acceso.spec.ts`.
- `ingresarComo` ya no falla si la prueba no cerró la sesión anterior: quita las cookies de sesión antes de entrar.
- Las sesiones guardadas no se cierran al terminar la corrida; quedan menos que antes (una por rol y worker) y `preparar.ts` las cierra al empezar la siguiente (`prepararUsuarioDePrueba`).

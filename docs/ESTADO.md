# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-14

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 6 (compras locales): spec, A0 (roles), A (reglas puras) y B1 (tablas) en `main`. **Entrega B2 en revisión**; sigue la B3 (factura del proveedor).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0011) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, hasta la B1:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras` (montos, costo según comprobante, liberación por monto, estados, recepción ciega, cuadre de factura) y migración 0011 con proveedores, montos de liberación (solo `admin`) y los candados de la base.
- **Pruebas:** 788 unitarias en `core`, 64 de integración y 54 e2e en verde.

## En revisión
- **B2 de compras** (`feat/compras-servicios`), sin pantallas ni migración: órdenes (borrador, envío a liberación, liberar, rechazar, retirar a borrador con ronda nueva, copiar, cerrar, anular), recepción contra orden (ciega, bloquea la orden, entra solo lo pendiente) y sin orden (entra al stock con su última liberación), `ingresarCompraEn` en el kardex, consultas (`obtenerOrden`, `obtenerOrdenParaRecibir`, `obtenerRecepcion`, `listarPorLiberar` y listas) y la regla `montosRecepcionDeOrden`. Decisiones en la spec (sección 14, sexta ronda, puntos 23 a 28).

## Siguiente paso
1. Fusionar la B2 de compras. El costo de las compras sin factura conviene confirmarlo con el contador.
2. Entrega B3 de compras (`feat/compras-facturas`): registrar la factura del proveedor ligada a recepciones `liberada` del mismo proveedor (cuadre con el total impreso, líneas de gasto, percepción), anularla y consultarla con sus diferencias de costo. Las pruebas se revisan con Andrés antes del código (duplicada, cuadre en S/ 0.10 y S/ 0.11, recepción de otro proveedor, el contador no ve costos por SKU). Después, las pantallas C1 a C3; en la C2, una vista sin costos para que la encargada imprima etiquetas de lo que recibió.
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- Login: ignora `?desde=` y siempre manda al inicio.
- Tienda activa (selector) y verificación del PIN con bloqueo: con el POS (paso 7).
- Asignar una lista de precios a un cliente: con el módulo de clientes.
- Devolución: que vuelva a entrar al costo de la venta original (sugerido al revisar las pruebas del paso 5): decidir en la spec del POS.
- Guía de remisión electrónica de las transferencias (motivo 04): con la facturación (paso 8); desde entonces será obligatoria para enviar.
- Andrés debe crear su propio usuario admin desde Usuarios (en local ya hay admins demo).
- El PR de C4 (#31) y el de la B1 de compras se fusionaron con *merge commit*, no con squash: revisar el botón por defecto en GitHub.
- Compras de más de S/ 5,000 creadas por operaciones o por el admin: hoy se pueden enviar a liberación aunque no haya tres personas para liberarlas (tabla de la sección 5 de `compras.md`). Decidir si se avisa al enviar.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa; confirmar guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- PostgreSQL en la CI para pruebas de integración y e2e (hoy solo locales).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.

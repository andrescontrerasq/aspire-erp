# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-12

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 6 (compras locales): **spec aprobada el 2026-11-12** (`docs/modulos/compras.md`), con los roles nuevos `compras` y `gerente` y la liberación por monto. Aún sin código. El paso 5 (inventario) está completo en `main`, salvo probar la cámara en celulares reales y los costos iniciales por Excel.

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0011) y convenciones en `CLAUDE.md`.
- **Pruebas:** 770 unitarias en `core`, 24 de integración y 54 e2e en verde.

## En revisión
- **Spec de compras** (`docs/compras-spec`, PR 32): proveedores, orden de compra, recepción ciega contra la orden o sin orden (`ingreso_compra`), etiquetas por unidad recibida y factura del proveedor con IGV. Costo según el comprobante (con factura, sin IGV; con boleta o sin comprobante, todo lo pagado). Liberación por monto: 1, 2 o 3 personas (límites S/ 1,000 y S/ 5,000; operaciones y luego gerencia, que son `admin` y `gerente`); la compra sin orden no entra al stock hasta liberarse.
- **A0 de compras** (`feat/acceso-roles-compras-gerente`, apilado sobre la spec): roles `compras` y `gerente`, `compras.liberar` en lugar de `compras.aprobar`, migración 0010, usuarios demo y e2e de los dos roles.
- **A de compras** (`feat/compras-reglas`, apilado sobre la A0): reglas puras en `packages/core/src/compras` con TDD: montos e IGV de compra, costo según el comprobante, liberación por monto, estados de la orden, recepción ciega y cuadre de la factura. 158 pruebas.

## Siguiente paso
1. Fusionar, en orden, la spec de compras (PR 32), la A0 (PR 33) y la A. El costo de las compras sin factura conviene confirmarlo con el contador.
2. Entrega B de compras: migración 0011 (tablas de compras, liberaciones y política), servicios de orden, recepción y factura, pruebas de integración (factura duplicada, recepciones simultáneas, ingreso al kardex) y proveedores demo.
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
- El PR de C4 (#31) se fusionó con *merge commit*, no con squash: revisar el botón por defecto en GitHub.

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

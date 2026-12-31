# Roadmap maestro del ERP (2026-12-09)

**Estado: aprobado por Andrés el 2026-12-09.** Este documento manda sobre el orden de trabajo; `roadmap.md` y `roadmap-tienda.md` siguen valiendo para el alcance y las puertas de control, y se les agrega un enlace a este.

**Objetivo (decisión de Andrés, 2026-12-09):** completar todo lo posible del ERP **hasta la Fase 2** y darle a la tienda web (`Aspire-Shop`) **todo lo que necesita del ERP** para que los datos fluyan. El piloto ya no es el único foco: avanza en un carril local en paralelo. La Fase 3 queda como lista, sin detalle. El trabajo propio de la web vive en su repo; aquí solo figura lo que la web le pide al ERP.

**Punto de partida (verificado en `main`, 2026-12-09):** última migración **0032**; hechos los pasos 1 a 7, el 8 hasta la E2b, la W1 de la tienda, pedidos por mensaje (E5b) con sus aprobaciones y clientes (E5). No existen aún: reconciliación, fotos, cupones, envío, pedido web, pago, stock mínimo, puntos, CRM ni contabilidad.

---

## 1. Decisiones cerradas el 2026-12-09

| #   | Tema                                  | Decisión                                                                                                                                                                                                                                                                                                                                                                                                                            | Bloquea                     |
| --- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | **Fotos**                             | Bucket **aparte** del de backups, en **Cloudflare R2** (`aspire-fotos`, privado, con su propia llave). Interfaz de almacenamiento en el código: **carpeta en local**, R2 en producción. En la base, la clave del archivo (nunca la URL); archivos inmutables con el hash en el nombre; regla de limpieza de reemplazadas a los 90 días. La web las baja una vez por `GET /v1/fotos/{id}` y las sirve desde su CDN (`tienda.md` 4.7) | Nada (en local, carpeta)    |
| 2   | **Pasarela de pago**                  | **Izipay** (ya cobra en la tienda física: un contrato, un abono, una conciliación). Detrás de una interfaz con simulador, como `packages/sunat`. Andrés pide las credenciales de prueba y la cotización online (comisión con IGV, plazo de abono, Amex/Diners, cuotas)                                                                                                                                                              | Ola 5                       |
| 3   | **Dominio y correo**                  | Dominio **`aspire.com.pe`** (comprado el 2026-12-26; falta revisar la marca en INDECOPI), DNS en **Cloudflare**. Subdominios: raíz = tienda, `erp.` (restringido por IP o VPN), `api.` (solo la tienda), `notificaciones.` (correo del sistema). Correo transaccional con **Resend**; Brevo se evalúa para campañas en la ola 8                                                                                                     | Ola 5 (correo) y despliegue |
| 4   | **Puntos**                            | Ver sección 6.7. 1 punto por S/ 1 pagado; **100 puntos = S/ 2**; mínimo 100; máximo 30% del pedido; vencen tras 12 meses sin comprar; disponibles a los 7 días; un saldo por documento en todos los canales; canje con código; solo DNI o CE, inscripción voluntaria. Todo como parámetros con historial                                                                                                                            | Ola 7                       |
| 5   | **Régimen tributario**                | **RMT probable**; se confirma con el contador antes de la spec de contabilidad. Solo afecta la ola 9                                                                                                                                                                                                                                                                                                                                | Ola 9                       |
| 6   | **CRM**                               | Empezar por **consultar + lista para contactar** (ola 7); seguimiento con tareas y campañas después (ola 8). Segmentos y roles en la sección 6.7                                                                                                                                                                                                                                                                                    | Ola 7                       |
| 7   | **Orquestación de agentes**           | Coordinador Opus que reparte entre Opus, Sonnet y Haiku por dificultad (sección 2). **La CI de GitHub corre integración y migraciones con PostgreSQL** en cada PR; e2e en local por ahora                                                                                                                                                                                                                                           | Ola 1                       |
| 8   | **Reglas de trabajo**                 | (a) Aprobación **una vez por módulo**: spec con sus casos de prueba. (b) E2e: **una corrida por PR**; dos seguidas al cerrar un módulo o si toca dinero, permisos o comprobantes. (c) Análisis y CRM se programan **con datos de demo** (seed de historial de ventas) y se afinan con datos reales                                                                                                                                  | Ola 1                       |
| 9   | **Aprobación de pedidos del central** | **Cualquier encargada** aprueba el descuento de un pedido que sale del central, **hasta su tope**; lo que pase el tope y la venta bajo costo, el admin. Nadie aprueba lo que pidió. La sección 15 de `pedidos-mensaje.md` queda aprobada                                                                                                                                                                                            | Ola 2                       |

---

## 2. Cómo se orquesta el trabajo (decisión 7)

### Papeles

| Modelo               | Papel                            | Tareas                                                                                                                                                                                                                        |
| -------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Opus coordinador** | Uno por proyecto. No programa    | Lee `ESTADO.md` y este roadmap; abre la entrega de la ola; la divide en subtareas; asigna modelo y número de migración; revisa cada PR; pide aprobaciones a Andrés; da el turno de e2e; es el único que actualiza `ESTADO.md` |
| **Opus ejecutor**    | Lo delicado                      | Specs; reglas de dinero, stock, caja, puntos, cupones y contabilidad en `core` (TDD); migraciones; permisos; API, contrato con la tienda, pagos y webhooks; seguridad y datos personales; revisión de PR de Sonnet            |
| **Sonnet**           | Lo que sigue un patrón existente | Pantallas con spec aprobada; servicios que copian un patrón; e2e; bugs acotados; CI; seeds; documentación técnica                                                                                                             |
| **Haiku**            | Lectura y lo mecánico            | Inventarios de código («qué archivos tocan X»); coherencia entre spec y docs; formato y lint; actualizar secciones de docs ya decididas. **Nunca escribe código en `core`**                                                   |

### Cómo elige el modelo el coordinador (en este orden)

1. ¿Toca dinero, stock, caja, permisos, datos personales, comprobantes, migración o el contrato con la tienda? → **Opus**, aunque sea chico.
2. ¿Es código nuevo que sigue un patrón existente, con spec aprobada? → **Sonnet**.
3. ¿Solo leer, buscar o un cambio mecánico? → **Haiku**.
4. Si hay duda → el modelo de arriba.

### Escalamiento y control

- Sonnet o Haiku **paran y devuelven** la tarea si algo es ambiguo o toca un tema delicado.
- Dos intentos con pruebas en rojo → la tarea **sube a Opus**.
- Todo PR de Sonnet con «Revisión manual» pasa por **revisión de Opus** antes de llegar a Andrés.
- **Máximo 3 agentes a la vez y uno solo con migración.** Dentro de una ola, las migraciones van **en fila** (sección 4).
- Se mantienen: rama `feat/<modulo>-<descripcion>`, PR con «Revisión manual» y «Pruebas», squash, PR apilados cuando dependen de otro.

### Dónde corre cada cosa

| Tipo de tarea                                                              | Dónde                                                                                             |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Specs, reglas puras con TDD, pantallas, docs, lint, typecheck, `pnpm test` | Agente en la nube                                                                                 |
| Migraciones e integración                                                  | Agente en la nube escribe; **la CI** las aplica en una base vacía y corre `pnpm test:integracion` |
| E2e                                                                        | Local (sesión coordinadora), hasta que pasen a la CI (entrega 6.4)                                |
| SUNAT real, VPS, R2, Izipay, dominio, cámara, Xprinter                     | **Carril local** con Andrés (sección 5)                                                           |

Ningún secreto real va a la nube ni a la CI: claves generadas para prueba y `NUBEFACT_MODO=falso`. **Aviso:** si Proyectos no permite elegir el modelo por subtarea, el coordinador lo deja escrito en el brief y se elige al abrir cada sesión.

---

## 3. Olas (vista general)

Cada ola: hasta 3 agentes en paralelo, una migración a la vez. Una ola termina cuando se cumple su «Terminada cuando»; la siguiente puede empezar con lo que no dependa de ella.

| Ola                            | Migraciones (en fila)                                                                                                                              | En paralelo, sin migración                                                                                            | Lo que gana la web                    | Terminada cuando                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **1 · Base y fotos**           | 0033 fotos · 0034 reconciliación (si hace falta tabla)                                                                                             | CI con PostgreSQL · registrar decisiones · revisión de clientes · aviso de eventos fallidos · casilla «Publicar»      | Fotos (W2c) y reconciliación (W3)     | La CI corre integración en cada PR; la web recibe fotos y reporta su reconciliación            |
| **2 · Cupones**                | 0035 cupones · 0036 aviso visto · 0037 pago con envío gratis                                                                                       | Aprobación por cualquier encargada · aviso al que armó el pedido · seed de historial de ventas · spec de stock mínimo | Cupones para el checkout              | Un cupón se valida en `core` y se crea en pantalla                                             |
| **3 · Envío y lecturas**       | 0038 envío                                                                                                                                         | Inicio por rol (dashboard) · análisis: stock parado, margen real, curva de tallas                                     | Cotizar envío                         | La web puede cotizar envío; el gerente ve el stock parado                                      |
| **4 · Pedido web**             | 0039 pedido web                                                                                                                                    | Bandeja de pedidos web · reportes de rotación y ABC                                                                   | `POST /v1/pedidos` (W5)               | Dos compras del último SKU: gana una; un reintento no duplica                                  |
| **5 · Pago y despacho**        | 0040 pago · 0041 ajustes del pago (lectura del pedido a pagar, devoluciones parciales, cerrar «a revisar»; 2026-12-12)                             | Comprobante y despacho del pedido web · correo transaccional                                                          | Pago (W6), seguimiento y correos (W7) | Un pedido web pagado en modo de pruebas llega a comprobante y despacho                         |
| **6 · Reposición y seguridad** | 0042 stock mínimo · 0043 2FA · 0044 «Mis compras» (2026-12-13) · 0045 bloqueo del PIN por caja (2026-12-13)                                        | Compras del cliente por la API · e2e en la CI · deuda técnica                                                         | «Mis compras» (W8)                    | La operación ve qué reponer; `admin` y `contador` entran con 2FA                               |
| **7 · Puntos y CRM**           | 0046 CRM (contactos y parámetros) · 0047 puntos (2026-12-15) · 0048 canje en el pedido por chat (2026-12-16) · 0049 puntos por la web (2026-12-16) | Puntos por la API · CRM: ficha con historial, segmentos y lista para contactar                                        | Puntos (W9)                           | Una venta suma puntos y la nota de crédito los revierte; se lista a los dormidos de una tienda |
| **8 · Clientes a fondo**       | 0050 fusión de duplicados · 0051 retirar `aprobacion_id` · 0052 seguimiento del CRM                                                                | Derecho de cancelación (Ley 29733)                                                                                    | —                                     | Dos fichas duplicadas se fusionan sin perder historial                                         |
| **9 · Contabilidad**           | 0065+ asientos, cuentas por cobrar y pagar, conciliación, libros                                                                                   | —                                                                                                                     | —                                     | El contador recibe asientos, registros y la conciliación de Izipay                             |
| **10 · Operación ampliada**    | una por módulo                                                                                                                                     | —                                                                                                                     | —                                     | Cada módulo con su spec aprobada y en uso                                                      |

Los números de migración son **tentativos**: el coordinador confirma el número al abrir la entrega.

---

## 4. Fila de migraciones

| N.º         | Entrega                                                                                                                                                                                                                                           | Ola               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 0033        | `producto_foto`                                                                                                                                                                                                                                   | 1                 |
| 0034        | Informe de reconciliación (solo si se guarda en tabla)                                                                                                                                                                                            | 1                 |
| 0035        | Cupones y usos                                                                                                                                                                                                                                    | 2                 |
| 0036        | `aprobacion.vista_por_solicitante_en` (aviso al que armó el pedido; decisión de Andrés, 2026-12-11)                                                                                                                                               | 2                 |
| 0037        | Validación del pago del pedido por chat que resta el envío gratis del cupón (P21; 2026-12-11)                                                                                                                                                     | 2                 |
| 0038        | Zonas, tarifas y distritos de envío                                                                                                                                                                                                               | 3                 |
| 0039        | `pedido_web` y sus líneas; `reserva_stock.origen = 'pedido_web'`                                                                                                                                                                                  | 4                 |
| 0040        | Pagos de la pasarela y eventos del webhook                                                                                                                                                                                                        | 5                 |
| 0041        | Ajustes del pago web: lectura del pedido a pagar por funciones para `aspire_api`, varias devoluciones parciales por la pasarela con tope, cerrar un pago «a revisar» sin devolver (aprobada por Andrés el 2026-12-12; corre la fila una posición) | 5                 |
| 0042        | Stock mínimo por SKU y almacén                                                                                                                                                                                                                    | 6                 |
| 0043        | Tablas de 2FA de Better Auth                                                                                                                                                                                                                      | 6                 |
| 0044        | Código y vínculo de «Mis compras» (W8; `mis-compras.md` M5, aprobado por Andrés el 2026-12-13; corre la fila una posición)                                                                                                                        | 6                 |
| 0045        | Bloqueo del PIN por caja: `pin_intento` por aprobador y caja, con el aviso del bloqueo (aprobado por Andrés el 2026-12-13; corre la fila una posición)                                                                                            | 6                 |
| 0046        | CRM: registro de contactos, parámetros de segmentos con historial y «número a revisar» (`crm.md` CR-P5, aprobado por Andrés el 2026-12-15; corre la fila una posición)                                                                            | 7                 |
| 0047        | Programa de puntos: inscripción, movimientos, parámetros                                                                                                                                                                                          | 7                 |
| 0048        | Canje de puntos en el pedido por chat: el pago descuenta el canje reservado (2026-12-16)                                                                                                                                                          | 7                 |
| 0049        | Puntos por la web: funciones para `aspire_api` y `reservado_en` del canje (`puntos.md` PP-12, aprobado por Andrés el 2026-12-16; corre la fila una posición)                                                                                      | 7                 |
| 0050        | Fusión de clientes                                                                                                                                                                                                                                | 8                 |
| 0051        | Retirar `pedido_mensaje_linea.aprobacion_id` y `usuario.pin_intentos_fallidos` y `pin_bloqueado_hasta` (plan en `pedidos-mensaje.md` §15.6, aprobado por Andrés el 2026-12-16)                                                                    | 8                 |
| 0052        | Seguimiento del CRM: tareas, recordatorios, campañas y puntos de regalo (`crm.md` §13)                                                                                                                                                            | 8                 |
| 0053        | Derecho de cancelación: solicitudes y anonimizar (`clientes.md` §14, CA-P6, aprobada por Andrés el 2026-12-16; corre la fila una posición)                                                                                                        | 8                 |
| 0054 a 0058 | Operación ampliada: personalización, trabajador, comisiones, importaciones y garantías                                                                                                                                                            | 10                |
| 0059        | Guía de remisión electrónica de las transferencias (`facturacion.md` §13, aprobada por Andrés el 2026-12-25; se confirma al abrir la G3)                                                                                                          | L9                |
| 0060        | Recojo en tienda para la web: horario del local y lectura de `aspire_api` (`recojo-tienda.md`, aprobada por Andrés el 2026-12-27)                                                                                                                 | 5                 |
| 0061        | Bolsas en la caja (ICBPER): impuesto en venta, línea y comprobante, marca en el producto y tarifa con vigencia (`bolsas.md`, aprobada por Andrés el 2026-12-28; corre la fila una posición)                                                       | Fuera de las olas |
| 0062        | Cobro web a revisar: resultado del cierre, correos a la clienta y lectura de `aspire_api` (`pago-web.md` §12, aprobada por Andrés el 2026-12-29; corre la fila una posición)                                                                      | 5                 |
| 0063        | Anonimizar a clientas de la web: cuenta web vacía solo en pedidos anonimizados y correos sin destinatario (`clientes.md` §14.7, aprobada por Andrés el 2026-12-29; corre la fila una posición)                                                    | 8                 |
| 0064        | Completar el derecho de cancelación: solicitudes y pedidos web sin ficha, documento de los cupones, contacto de las garantías y borrado automático (`clientes.md` §14.8, CA-P13, aprobada por Andrés el 2026-12-29; corre la fila una posición)   | 8                 |
| 0065+       | Contabilidad (una por entrega)                                                                                                                                                                                                                    | 9                 |
| 0066 | Facebook como canal de pedidos por mensaje (`modulos/pedidos-mensaje.md` §17.3, 2026-12-30). El envío gratis (`modulos/facturacion.md` §14) pasa a la siguiente libre | |
| —           | Borrar `usuario.pin_intentos_fallidos` y `usuario.pin_bloqueado_hasta`, sin uso desde la 0045 (destructivo: plan de migración aprobado antes; 2026-12-13). Va en la 0051 (aprobado 2026-12-16)                                                    | 8                 |

---

## 5. Carril local (con Andrés, en paralelo a las olas)

No lo hacen agentes en la nube. **L1 se cerró el 2026-12-30** (la demo no envía el resumen diario: lo de boletas se comprueba en L8).

| #      | Qué                                                                                                                                                                                                                | Depende de                     | Terminado cuando                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------- |
| **L1** | Paso 8 F: pasada contra Nubefact (`total_descuento`, VARIOS, fecha del QR, qué `21` pausan la cola), con una venta por chat (B003/F003) y una nota 01                                                              | RUC fuera de «baja de oficio»  | Comprobante aceptado en la cuenta demo. **Cerrado el 2026-12-30**                        |
| **L2** | Reunión con el contador: régimen, contabilidad completa, SIRE, puntos (canje y pasivo), `facturacion.md` sección 11, `pos.md` pregunta 13                                                                          | Andrés                         | Respuestas anotadas en las specs                              |
| **L3** | Cuentas y servicios: dominio `aspire.com.pe` y DNS en Cloudflare (hechos el 2026-12-26); faltan R2 con dos buckets, Resend y credenciales de prueba de Izipay                                                      | Andrés                         | Claves en el `.env` del VPS, nunca en el repo                 |
| **L4** | Despliegue en el VPS: Docker Compose, Caddy (HSTS, `x-forwarded-for`, subdominios), roles de base (ADR 0017), red restringida de `apps/api`, rol del worker para `pg-boss`, rotación de token y secreto de eventos | L1, L3                         | ERP en `erp.<dominio>` solo desde IP permitidas               |
| **L5** | Backups cifrados a su bucket (sin permiso de borrar) y prueba de restauración en una máquina limpia                                                                                                                | L4                             | Respaldo restaurado y documentado                             |
| **L6** | Cámara (Android, iPhone) e impresora Xprinter en equipos reales                                                                                                                                                    | HTTPS (L4 o certificado local) | Lectura de EAN-13 y Code 128; ticket correcto                 |
| **L7** | Usuario admin propio de Andrés                                                                                                                                                                                     | L4                             | Admins demo fuera de producción                               |
| **L8** | Piloto: una tienda vendiendo con comprobantes reales. **Antes de abrir (viene de L1):** Nubefact confirma la boleta con QR antes de la aceptación, y se aceptan una boleta, su nota de crédito y una baja reales (`facturacion.md` §12, 2026-12-30)                                                                                                                                                               | L1 a L7                        | Una semana estable → **puerta para publicar la web y cobrar** |
| **L9** | Guía de remisión electrónica de transferencias (motivo 04): código en la nube (Opus), prueba real aquí                                                                                                             | L1                             | Una transferencia con guía aceptada                           |

**Guía de L8:** [`piloto.md`](piloto.md). **Decisión de Andrés (2026-12-30): L8 empieza solo online (WhatsApp, Instagram y Facebook) y las tiendas físicas van después.** La cuenta bancaria de la empresa se abre el 2027-01-05. **Bloquean el arranque online**, aprobado el 2026-12-30 en `modulos/pedidos-mensaje.md` §17: crear en pantalla el local virtual y sus series, imprimir la boleta de un pedido por chat y sumar Facebook como red (con migración). **Para la etapa de tienda, sin fecha:** marcar productos «sin cambio» y cambiar el fondo de la caja. La baja de una boleta real se comprueba en la etapa de tienda.

**Lo que hace Andrés (no lo hacen agentes):** abrir Resend e Izipay de pruebas (el dominio y Cloudflare ya están); reunión con el contador; revisar la marca en INDECOPI; textos de ayuda y términos de la web; aprobar specs y PR.

---

## 6. Briefs por entrega

Formato de cada brief: **Objetivo** · **Subtareas (modelo)** · **Área** · **Pruebas** · **Terminado cuando** · **Revisión manual**. Toda entrega cierra con `pnpm format:check`, `lint`, `typecheck`, `test` y la CI en verde, y una corrida de e2e (dos si lo exige la decisión 8b).

### 6.1 Ola 1 · Base y fotos

**1.0 Registrar las decisiones** (sin migración)

- Objetivo: dejar escrito lo decidido el 2026-12-09 antes de que trabajen los agentes.
- Subtareas: Opus redacta la ADR 0020 «Orquestación de agentes y CI con PostgreSQL» y los cambios de `CLAUDE.md`, `.claude/rules/pruebas.md` (decisión 8a) y ADR 0009 (8b); Haiku agrega a `tienda.md` las decisiones 1 a 4, marca aprobada la sección 15 de `pedidos-mensaje.md` (decisión 9), enlaza este roadmap desde `roadmap.md` y `roadmap-tienda.md`, y quita la pausa de `analisis.md` (8c).
- Terminado cuando: Andrés aprueba el PR de documentación.

**1.1 CI con PostgreSQL** (Sonnet, sin migración)

- Objetivo: que cualquier agente sepa en su PR si rompió la base.
- Subtareas: Haiku inventaría `ci.yml`, `pnpm db:roles`, `db:migrate` y las variables que piden; Sonnet agrega un job con un servicio PostgreSQL que crea los roles con claves de prueba, aplica todas las migraciones en una base vacía y corre `pnpm test:integracion`.
- Área: `.github/workflows/ci.yml`, scripts de `packages/db`.
- Pruebas: el job falla con una migración rota a propósito (en una rama de prueba) y pasa en `main`.
- Terminado cuando: el job corre en cada PR en menos de ~10 min.
- Revisión manual: sí (secretos de la CI: solo valores de prueba).

**1.2 Revisión manual del módulo de clientes** (Opus, sin migración)

- Objetivo: la segunda mirada que pidió el módulo escrito por Sonnet.
- Subtareas: Opus revisa permisos `clientes.ver`, `clientes.ver_contacto`, `clientes.editar`, la migración 0032 y el manejo de datos personales (Ley 29733); arregla lo que encuentre en un PR.
- Terminado cuando: informe en el PR y hallazgos corregidos o anotados.
- Revisión manual: sí.

**1.3 Aviso de eventos fallidos** (Sonnet, sin migración)

- Objetivo: `admin` y `operaciones` ven en el encabezado cuando un evento quedó `fallido` o la tienda respondió `422` (`tienda.md`, punto 29).
- Área: `apps/erp/src/app/(erp)/layout.tsx`, como `avisos-facturacion.tsx`; lectura en `core/tienda`.
- Pruebas: integración de la lectura; e2e del aviso.
- Terminado cuando: un evento fallido muestra el aviso y desaparece al reintentarse.

**1.4 Casilla «Publicar» en el alta, el Excel y la lista** (Sonnet, sin migración)

- Objetivo: publicar en la web sin entrar al detalle del producto.
- Área: pantallas de catálogo y la importación por Excel en `core/catalogo`.
- Pruebas: la importación con la columna nueva; e2e del alta.
- Terminado cuando: un producto se publica desde el alta y desde el Excel, y la lista muestra una insignia.

**1.5 Fotos de producto** (migración 0033)

- Objetivo: una foto principal por producto y color, que la web descarga por la API (`tienda.md` 4.7; decisión 1).
- Subtareas:
  1. Opus: sección «Fotos» en `catalogo.md` con sus casos de prueba → **Andrés aprueba**.
  2. Opus: interfaz de almacenamiento (carpeta en local, R2 en producción), validación (JPG o PNG real, máximo 5 MB, sin EXIF, ancho y alto), migración `producto_foto` y evento `producto` con `foto_principal`.
  3. Opus: `GET /v1/fotos/{id}` en `apps/api` con el token de la tienda.
  4. Sonnet: subida y reemplazo en el detalle del producto; miniatura en la lista.
  5. Sonnet: e2e de la subida.
- Área: `packages/core/src/catalogo`, `core/tienda`, `apps/api/src`, `packages/contratos`, pantallas de catálogo.
- Pruebas: archivo que dice ser JPG y no lo es; más de 5 MB; EXIF eliminado; cambio de foto cambia el hash y emite evento.
- Terminado cuando: la tienda en local recibe el evento y descarga la foto.
- Revisión manual: sí (subida de archivos, API pública).

**1.6 Reconciliación: `POST /v1/reconciliacion`** (Opus; migración 0034 solo si se guarda en tabla)

- Objetivo: recibir el informe nocturno de la tienda y avisar si hay diferencias o si no corrió.
- Subtareas: Opus esquema en `packages/contratos`, servicio en `core/tienda` y ruta en `apps/api`; Sonnet suma el caso al aviso del 1.3.
- Pruebas: informe con diferencias; informe que no llega en 24 h; token inválido.
- Terminado cuando: un evento perdido a propósito se detecta y se corrige con la tienda en local.
- Revisión manual: sí (API).

### 6.2 Ola 2 · Cupones

**Terminada el 2026-12-11** (#154 a #165, migraciones 0035 a 0037).

**2.1 Cupones** (migración 0035; `tienda.md` sección 9)

- Subtareas:
  1. Haiku: inventario de descuentos, topes, aprobaciones y bajo costo en `core/ventas` y `core/pedidos`.
  2. Opus: casos de prueba en la spec → **Andrés aprueba**.
  3. Opus: reglas puras (porcentaje, monto fijo, envío gratis; alcance por pedido, categoría o marca; nunca en liquidación; vigencia; usos totales y por documento; compra mínima; tope; canales; uno por pedido; redondeo por canal; bajo costo).
  4. Opus: migración, servicios y permiso `cupones.gestionar` (`admin` y `gerente`). La 0035 agrega además la casilla `producto.en_liquidacion` (decisión P1 de `cupones.md`, 2026-12-09): se marca en el alta, el Excel y la lista del catálogo, y viaja en el evento `producto` (contrato con la tienda).
  5. Sonnet: pantallas de alta, lista y usos; cupón en la caja y en el pedido por mensaje.
  6. Sonnet: e2e. 7. Opus: revisión del PR.
- Pruebas: tope exacto y un céntimo por encima; compra mínima en el límite; usos por documento entre canales; cupón que deja la venta bajo costo.
- Terminado cuando: un cupón se crea, se usa en caja y en chat, y la función de `core` queda lista para el pedido web.
- Revisión manual: sí (dinero, permisos).

**2.2 Aprobación por cualquier encargada** (Opus, sin migración; decisión 9)

- Objetivo: una encargada de cualquier tienda aprueba, hasta su tope, el descuento de un pedido del central.
- Área: `core/pedidos/aprobaciones.ts` (`aprobadorRequerido`, `validarAprobadorDePedido`), `listarPorAprobarPedidos`.
- Pruebas: encargada de otra tienda aprueba hasta su tope; no aprueba sobre el tope ni bajo costo; no aprueba lo que pidió.
- Revisión manual: sí (permisos).

**2.3 Aviso al que armó el pedido** (Opus, migración 0036; antes «Sonnet, sin migración»: el 2026-12-11 Andrés eligió guardar en la base cuándo la vio quien la pidió, y los números siguientes corrieron uno)

- Objetivo: la vendedora online se entera de que le aprobaron o rechazaron sin abrir el detalle (aviso en el encabezado).
- Terminado cuando: el aviso aparece en cualquier página y se limpia al abrir el pedido.

**2.4 Seed de historial de ventas de demo** (Sonnet, sin migración; decisión 8c)

- Objetivo: meses de ventas ficticias con clientes frecuentes, dormidos y nuevos, varias tallas y canales, para probar análisis y CRM.
- Área: seeds de `packages/db`, comando `pnpm db:seed:historial`. Solo desarrollo; usa `core` para crear las ventas.
- Terminado cuando: el seed corre en una base limpia y deja datos para cada segmento.

**2.5 Spec de stock mínimo** (Opus, sin código)

- Objetivo: sección en `inventario.md`: mínimo por SKU y almacén, alerta, sugerencia de reposición o transferencia, qué decisión ayuda a tomar.
- Terminado cuando: Andrés la aprueba con sus casos.

### 6.3 Ola 3 · Envío y lecturas

**3.1 Envío** (migración 0038; `tienda.md` sección 10)

- Subtareas: Opus casos → **Andrés aprueba**; Opus reglas puras (zona por distrito, tarifa por departamento, envío gratis desde un monto después del cupón, plazo en días hábiles, recojo en tienda con 7 días), migración y servicios; Sonnet pantallas de zonas y tarifas; Opus esquema de cotización en `packages/contratos` y ruta en `apps/api`.
- Pruebas: envío gratis en el monto exacto y un céntimo debajo; departamento sin tarifa; distrito en una sola zona.
- Terminado cuando: la web cotiza el envío de un carrito.
- Revisión manual: sí (dinero, API).

**3.2 Inicio por rol (dashboard básico)** (Opus spec, Sonnet pantallas, sin migración)

- Objetivo: cada rol entra a una página con sus pendientes y sus números (ventas del día, por aprobar, por recibir, cola de facturación, eventos fallidos).
- Subtareas: Opus spec corta con los indicadores definidos en `core` (ADR 0018); Sonnet pantallas.
- Terminado cuando: cada rol demo ve su inicio con datos del seed 2.4.

**3.3 Análisis: stock parado, margen real y curva de tallas** (sin migración; `analisis.md`)

- Subtareas: Opus cierra la spec y escribe las definiciones en `core` con pruebas; Sonnet pantallas en «Análisis» con filtros y Excel.
- Pruebas: margen con costo promedio y notas de crédito; stock parado por días sin venta.
- Terminado cuando: el gerente ve qué liquidar y qué tallas reponer con los datos del seed.
- Revisión manual: sí (costos visibles solo con `costos.ver`).

### 6.4 Ola 4 · Pedido web

**Specs (2026-12-12):** `pedido-web.md` (4.1 y 4.2) y `analisis.md` sección 11 (4.3, que suma GMROI y el stock parado comparado, pendientes de la 3.3).

**4.1 `POST /v1/pedidos` y `/cancelar`** (migración 0039; `tienda.md` secciones 6 a 8 y 11)

- Subtareas: Opus casos → **Andrés aprueba**; Opus esquema en `packages/contratos`; reglas y servicios en `core/tienda`: clave de idempotencia, cliente por documento (se actualiza la ficha al pagar), cupón (2.1), envío (3.1), reserva con `origen = 'pedido_web'` y vencimiento de 30 min, almacén de salida (`tienda.md` 155); ruta en `apps/api`.
- Pruebas: dos compras simultáneas del último SKU; reintento con la misma clave sin duplicar; reserva a los 29:59 y a los 30:00; sin documento rechazado; la respuesta nunca trae costos.
- Terminado cuando: la tienda en local crea y cancela pedidos.
- Revisión manual: sí (API, datos personales, stock).

**4.2 Pedidos web en la bandeja** (Sonnet, sin migración; `tienda.md` 11b)

- Objetivo: los pedidos web aparecen en «Pedidos» con canal `web` y los mismos estados del chat.
- Terminado cuando: un pedido web se ve y se filtra por canal.

**4.3 Reportes de rotación y ABC** (Opus definiciones, Sonnet pantallas, sin migración)

- Terminado cuando: rotación y ABC por SKU, tienda y canal, con Excel.

### 6.5 Ola 5 · Pago y despacho

**Specs (aprobadas por Andrés el 2026-12-12):** `docs/modulos/pago-web.md` (5.1 y 5.2; una sola migración 0040, genérica para la pasarela) y `docs/modulos/correo.md` (5.3).

**5.1 Pago con Izipay** (migración 0040; decisión 2)

- Subtareas: Haiku resume la documentación de Izipay que entregue Andrés; Opus interfaz de pasarela con simulador; verificación del aviso de pago firmado, idempotente; pago con reserva vencida igual que el chat (`tienda.md` punto 9); devolución por la pasarela; Opus conexión con las credenciales de prueba (carril local).
- Pruebas: pago aprobado, rechazado, repetido, con firma inválida y con la reserva vencida.
- Terminado cuando: un pedido se paga en modo de pruebas de Izipay.
- Revisión manual: sí (pagos).

**5.2 Comprobante y despacho del pedido web** (Opus servicios, Sonnet pantallas, sin migración)

- Objetivo: el pedido pagado emite comprobante (serie del local virtual) y entra al despacho; despacho desde una tienda física con permiso limitado a su tienda (`tienda.md` 156); recojo con recordatorio al día 5 y cancelación con nota de crédito al día 7.
- Revisión manual: sí (comprobantes, permiso nuevo).

**5.3 Correo transaccional** (Sonnet con revisión de Opus, sin migración; decisión 3)

- Objetivo: interfaz de correo en el worker (Resend en producción, archivo en local): confirmación de pedido, despacho, recojo, alertas de reconciliación y copia del Libro de Reclamaciones.
- Pruebas: reintento sin duplicar; nunca datos personales en los logs.
- Revisión manual: sí (datos personales).

### 6.6 Ola 6 · Reposición y seguridad

**6.1 Stock mínimo y alertas** (migración 0042; spec de 2.5) — Opus reglas y migración; Sonnet pantallas. Terminado cuando: operaciones ve qué reponer por tienda y puede crear la transferencia o la orden de compra.

**6.2 2FA para `admin`, `contador` y `gerente`** (spec `acceso.md` §13, aprobada el 2026-12-13; migración 0043; obligatorio antes de abrir la tienda) — Opus. Revisión manual: sí.

**6.3 Compras del cliente por la API** (Opus; spec `mis-compras.md`, aprobada el 2026-12-13; migración 0044) — código al contacto anterior de la ficha; nadie ve compras ajenas. Revisión manual: sí.

**6.4 E2e en la CI** (Sonnet) — las e2e corren en GitHub con su base; la corrida local deja de ser obligatoria.

**6.5 Deuda técnica** (Sonnet, con Opus en lo de dinero) — PIN de la encargada bloqueable por una vendedora; lecturas entre módulos (`caja` lee `venta`, `compras` lee `existencia`); `?? "0"` en costos; devolución parcial con total 0.00; prueba inestable `descuentos.spec.ts:106`; `pnpm audit`; logo en SVG.

- **PIN bloqueable por una vendedora:** resuelto con el bloqueo por caja y el aviso (aprobado por Andrés el 2026-12-13; migración 0045, `pos.md` sección 7). Queda pendiente borrar las columnas viejas de `usuario` (fila de migraciones).
- Queda (2026-12-13): `compras` lee `existencia` en `referenciasCostoCompra` (`compras/consultas-compras.ts`, el costo promedio por almacén). Se pasa a una función pública de `inventario` cuando nadie más trabaje en `packages/core/src/inventario` (la 6.5 corrió en paralelo con el stock mínimo). `caja` ya usa `ventas/turno-ventas.ts`.

### 6.7 Ola 7 · Puntos y CRM

**7.1 Programa de puntos** (migración 0047; decisión 4)

- Reglas aprobadas el 2026-12-09:
  - Gana **1 punto por cada S/ 1** pagado en dinero (sin céntimos), con IGV y después de descuentos y cupones; no suman el envío ni la parte pagada con puntos.
  - **100 puntos = S/ 2.** Mínimo 100 para canjear; con puntos se paga **máximo el 30%** del pedido.
  - Los puntos se pueden usar **a los 7 días** de la compra.
  - **Vencen** si pasan 12 meses sin comprar.
  - Devolución: se quitan en proporción a lo devuelto; los puntos usados vuelven; el saldo negativo se compensa con compras futuras, nunca con dinero.
  - **Un saldo por documento** en tienda, chat y web.
  - Canje con **código** al correo o celular de la ficha.
  - Solo DNI o carné de extranjería, con **inscripción voluntaria** y términos aceptados (Ley 29733).
  - Todos los números son **parámetros** con historial.
  - Pendiente del contador (L2): canje como descuento en el comprobante y registro del pasivo.
- Subtareas: Opus casos → **Andrés aprueba**; Opus reglas puras, migración (movimientos, nunca saldo editable) y servicios; Sonnet inscripción y canje en caja; Opus revisión.
- Pruebas: compra con cupón y envío; canje en el 30% exacto y un céntimo por encima; devolución parcial con puntos usados; dos canjes simultáneos del mismo saldo; vencimiento a los 12 meses.
- Revisión manual: sí (dinero, datos personales).

**7.2 Puntos por la API** (Opus, migración 0049 por PP-12) — saldo y canje con reserva para la web (W9).

**7.3 CRM: ficha, segmentos y lista para contactar** (migración 0046, aprobada el 2026-12-15; spec `crm.md`; decisión 6)

- Subtareas: Opus spec `crm.md` → **Andrés aprueba**; Opus definiciones en `core`; Sonnet pantallas.
- Ficha: total comprado, número de compras, ticket promedio, última compra, canal y tienda principal, categorías, marcas y tallas.
- Segmentos (parámetros ajustables):
  - **Nuevo:** primera compra hace menos de 60 días.
  - **Frecuente:** 3 o más compras en 12 meses.
  - **En riesgo:** compraba seguido y lleva 3 a 6 meses sin comprar.
  - **Dormido:** 2 o más compras y más de 6 meses sin comprar.
  - **Ocasional:** el resto.
- Lista para contactar: filtra por segmento, tienda y canal; solo clientes con consentimiento; botón «Escribir por WhatsApp» (enlace con mensaje armado, sin API de Meta); el resultado se registra en el historial de contacto.
- Roles:
  - `admin` y `gerente`: todo, con el margen por cliente.
  - `ventas_online`: todas las listas, sin costos.
  - `encargada`: lo mismo, solo su tienda.
  - `vendedora`: el segmento y lo que suele comprar el cliente, en la caja.
  - `contador`, `compras` y `operaciones`: nada.
- Revisión manual: sí (datos personales, permisos).

### 6.8 Ola 8 · Clientes a fondo

- **8.1 Fusión de duplicados** (migración 0050; Opus): spec en `clientes.md`; une ventas, pedidos, puntos e historial; queda auditada. Revisión manual: sí.
- **8.2 Retirar `pedido_mensaje_linea.aprobacion_id`** (migración 0051; Opus): plan de migración aprobado antes.
- **8.3 CRM: seguimiento y campañas** (migración 0052): recordatorios (por ejemplo, uniformes en marzo), tareas por vendedora, campañas por segmento con puntos de regalo, medición de quién volvió a comprar. Se evalúa Brevo para campañas. Spec: `crm.md` §13 (aprobada 2026-12-16; Brevo no se integra aún, SG-P5).
- **8.4 Derecho de cancelación** (Opus): anonimizar al titular conservando los comprobantes (Ley 29733). Revisión manual: sí.

### 6.9 Ola 9 · Contabilidad (después de L2)

Opus para todo lo de `core`; Sonnet para pantallas y exportaciones. Cada entrega con su migración, en fila.
**2026-12-30, tras la reunión L2:** la empresa está en el RER y el contador registra los asientos en su sistema. **El alcance de esta ola está por redefinir** antes de programar; se agrega el cuadro de movimientos de banco y efectivo (`contabilidad.md` §11) y quedan por confirmar CONT-1 a CONT-4 (`reunion-contador.md`), entre ellas flete gratis en el comprobante y guías de venta.

1. Spec `contabilidad.md`: régimen confirmado, plan PCGE, qué documento genera qué asiento → **Andrés y el contador aprueban**.
2. Asientos automáticos en la misma transacción de cada operación y exportación al contador.
3. Cuentas por cobrar y por pagar.
4. Conciliación bancaria y de pagos: Yape, Plin e **importación de abonos de Izipay** para cuadrar con el arqueo y la web.
5. Registros del SIRE y libros electrónicos.
6. Cierres mensuales y estados financieros.

### 6.10 Ola 10 · Operación ampliada (cada una con su spec primero)

Pedidos de personalización con adelanto (sublimado) · ficha de trabajador y asistencia por turno · comisiones de vendedoras · importaciones con costeo · número de serie y garantía.

- **10.1 Personalización con adelanto** (2026-12-17): spec `personalizacion.md` (aprobada 2026-12-17, casos PZ-01 a PZ-38 y decisiones PZ-P1 a PZ-P12). Entregas: 10.1b reglas puras (Opus), 10.1c migración **0054** y servicios con anticipo y regularización en Nubefact (Opus), 10.1d pantallas (Sonnet). PZ-P1, PZ-P6 y PZ-P11 se confirman con el contador (L2) antes de emitir comprobantes reales. Revisión manual: sí.
- **10.2 Ficha de trabajador y asistencia** (2026-12-17): spec `trabajador.md` (aprobada 2026-12-17, casos AS-01 a AS-30 y decisiones AS-P1 a AS-P12). Entregas: 10.2b reglas puras (Opus), 10.2c migración **0055** y servicios (Opus), 10.2d pantallas con «Marcar asistencia» en el equipo de caja (Sonnet), 10.2e Análisis → Personal (Sonnet). AS-P1 y AS-P9 se confirman con el contador. Revisión manual: sí (datos personales de trabajadores y permisos).
- **10.3 Comisiones de vendedoras** (2026-12-17): spec `comisiones.md` (aprobada 2026-12-18, casos CM-01 a CM-26 y decisiones CM-P1 a CM-P12). Entregas: 10.3b reglas puras (Opus), 10.3c migración **0056** y servicios (Opus), 10.3d pantallas (Sonnet). CM-P10 se confirma con el contador. Revisión manual: sí (dinero y permisos).
- **10.4 Importaciones con costeo** (2026-12-19): spec `importaciones.md` (aprobada 2026-12-19, casos IM-01 a IM-44 y decisiones IM-P1 a IM-P14; IM-P6 con la alternativa: sobre S/ 5,000 liberan admin y gerente, y si lo creó el admin, solo el gerente). Entregas: 10.4b reglas puras y ajuste de costo del kardex (Opus), 10.4c migración **0057** y servicios (Opus), 10.4d pantallas y Análisis → Importaciones (Sonnet). IM-P1, IM-P5 e IM-P10 se confirman con el contador (L2) antes de liquidar una importación real. Revisión manual: sí (dinero, costo y kardex).
- **10.5 Número de serie y garantía** (2026-12-19): spec `garantias.md` (aprobada 2026-12-19, casos GS-01 a GS-40 y decisiones GS-P1 a GS-P14). Entregas: 10.5b reglas puras (Opus), 10.5c migración **0058** y servicios (Opus), 10.5d pantallas de garantías y Análisis → Garantías (Sonnet), 10.5e escaneo de series en las pantallas existentes (Sonnet), **en espera del primer producto tecnológico** (GS-P1). GS-P2, GS-P6 y GS-P12 se confirman con el contador o el asesor legal. Revisión manual: sí (stock, notas de crédito y datos personales).

### 6.11 Diseño intuitivo (agregado 2026-12-18, fuera de las olas)

Revisión de diseño del 2026-12-18 (informe en Claude Docs, capturas en la carpeta del proyecto `revision-diseno/`). Solo pantallas, sin migraciones. Andrés eligió empezar por D1 y D3.

- **D1 · Navegación:** menú por rol y plegado, pendientes en el menú, «Mi espacio», encabezado de una fila y panel lateral en celular, barra inferior para vendedora y ventas online (ADR 0018 actualizada).
- **D3 · Stock por producto:** agrupado por producto, con grilla talla × color de la tienda propia en celular.
- **Pendientes, sin aprobar aún:** D2 inicio (pendientes con algo arriba, acción principal del rol), D4 caja (directo a vender, búsqueda agrupada por producto; la versión para celular depende de si la caja se usará en celular o tablet), D5 formularios (nuevo pedido con productos antes y resumen fijo, filtros plegables en celular, buscador general).

### 6.12 Bolsas en la caja · ICBPER (agregado 2026-12-28, fuera de las olas)

Spec `bolsas.md` (aprobada 2026-12-28, casos BO-01 a BO-12 y decisiones BO-P1 a BO-P4). Va antes del primer comprobante real. **Construida y probada en la demo de Nubefact el 2026-12-28 (#297 a #299).** Entregas: B1 reglas puras (Opus), B2 migración **0061**, servicios y documento de Nubefact (Opus), B3 botón en la caja, ticket y reporte mensual (Sonnet, revisa Opus). Revisión manual: sí (dinero, stock y comprobantes).

### Fase 3 (solo lista)

Forecast de demanda y reposición sugerida · precios dinámicos · asistente de IA sobre los datos · fidelización avanzada · planilla completa · app y wearables.

---

## 7. Lo que la web necesita del ERP

| Etapa de la web (`Aspire-Shop`) | Entrega del ERP                            | Ola          |
| ------------------------------- | ------------------------------------------ | ------------ |
| W2c fotos en ficha y tarjetas   | 1.5 Fotos                                  | 1            |
| W3 reconciliación nocturna      | 1.6 `POST /v1/reconciliacion`              | 1            |
| W5 checkout: cupón              | 2.1 Cupones                                | 2            |
| W5 checkout: envío y recojo     | 3.1 Envío                                  | 3            |
| W5 crear el pedido              | 4.1 `POST /v1/pedidos`                     | 4            |
| W6 pago                         | 5.1 Pago con Izipay                        | 5            |
| W7 seguimiento y correos        | 5.2 y 5.3                                  | 5            |
| W8 «Mis compras»                | 6.3 Compras del cliente por la API         | 6            |
| W9 puntos                       | 7.2 Puntos por la API                      | 7            |
| Publicar y cobrar               | L8 piloto con una semana estable + 6.2 2FA | carril local |

Cuando el ERP cambia `packages/contratos`, la web corre `pnpm contrato:sincronizar` antes de su siguiente tarea. **La web no se publica ni cobra hasta que el ERP esté en el VPS con comprobantes reales y una semana estable.**

---

## 8. Riesgos

- **El cuello de botella son las migraciones** (una a la vez): si una se atrasa, se corre toda la fila. Por eso cada ola tiene trabajo sin migración en paralelo.
- **El RUC:** si L1 se atrasa, se atrasan el piloto, la guía de remisión, el comprobante del pedido web en real y la contabilidad. La web se programa entera en local de todos modos.
- **Aprobaciones de Andrés:** cada módulo pide una aprobación de spec con casos. Si se acumulan, los agentes esperan; el coordinador las agrupa por ola.
- **E2e en la laptop** hasta la 6.4: una corrida por PR, de una sesión a la vez (ADR 0013).

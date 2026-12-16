# Módulo: CRM (ficha comercial, segmentos y lista para contactar)

**Estado:** **aprobada por Andrés el 2026-12-15** (reglas, casos de la sección 9 y propuestas CR-P1 a CR-P5; sección 12).
**Roadmap:** `roadmap-maestro.md` §6.7, entrega 7.3 (decisión 6: «empezar por consultar + lista para contactar»); `roadmap-tienda.md` E5c. El seguimiento con tareas, recordatorios y campañas es la 8.3 (ola 8), con su propia entrega.
**Revisión manual: sí** (datos personales y permisos).
**Relacionadas:** `clientes.md` (la ficha, el consentimiento de marketing y el historial de contacto), `analisis.md` (reglas comunes: una sola definición en `core`, fechas en Lima), `pos.md` (caja), `pedidos-mensaje.md` y `pedido-web.md` (canales), ADR 0018 (operar y decidir).

## 1. Qué registra y qué decisión ayuda a tomar
Hoy el ERP sabe todo lo que compró cada cliente, pero nadie lo ve junto. El CRM convierte esas ventas en una **ficha comercial** y en **segmentos**, y arma la **lista de a quién escribir hoy**.

- **Registra:** cada contacto que se hace desde la lista (quién escribió, a quién, cuándo y qué pasó) y los parámetros de los segmentos, con historial.
- **Decisiones que ayuda a tomar:** a quién escribir esta semana para que vuelva (los «en riesgo» antes de que se duerman), qué ofrecerle (lo que suele comprar, en su talla), qué tienda o canal cuida mejor a sus clientes y cuántos clientes nuevos se están quedando.

## 2. Alcance
**Entra (7.3)**
1. **Ficha comercial** dentro de la ficha del cliente: total comprado, número de compras, ticket promedio, primera y última compra, canal y tienda principal, categorías, marcas y tallas que más compra y, solo para `admin` y `gerente`, el margen.
2. **Segmentos** calculados en `core` (nuevo, frecuente, en riesgo, dormido, ocasional), con sus números como parámetros.
3. **Resumen por segmento** en «Análisis → Clientes»: cuántos hay en cada uno, por tienda y canal.
4. **Lista para contactar:** filtra por segmento, tienda y canal; solo clientes con consentimiento de marketing; botón «Escribir por WhatsApp» con mensaje armado; registrar el resultado.
5. **En la caja:** la vendedora ve el segmento del cliente y lo que suele comprar.

**No entra**
- Tareas por vendedora, recordatorios por fecha (uniformes en marzo), campañas por segmento, puntos de regalo y medir quién volvió: 8.3 (ola 8).
- Envío automático por la API de WhatsApp (Meta) o por correo masivo: el botón solo abre WhatsApp con el texto; quien escribe es una persona.
- Fusión de fichas duplicadas: 8.1. Hasta entonces, un cliente con DNI y RUC aparece como dos.
- Puntos en la ficha: llegan con la 7.1.

## 3. Definiciones (una sola, en `packages/core/src/crm`)
Todas son funciones puras con TDD. Las fechas se cuentan en días calendario de America/Lima; la **fecha de corte** es hoy salvo que se pida otra (pruebas y Excel).

**Compra**
1. Una **compra** es una **venta emitida y no anulada**, de cualquier canal (`tienda`, `whatsapp`, `instagram`, `telefono`, `web`), con un cliente identificado. Las ventas a `VARIOS` no son de nadie y no cuentan.
2. Un pedido (chat o web) es **una** compra: la de su venta.
3. Una venta **devuelta por completo** (sus notas de crédito suman el total) **no cuenta** como compra. Una devolución parcial sí cuenta, con su monto neto.
4. La **fecha** de la compra es la de la venta (`venta.fecha`) en Lima.

**Indicadores de la ficha** (todos sobre las compras de la regla 1, de toda la historia salvo que se diga otra cosa)
5. **Total comprado** = suma de los totales **con IGV** de sus compras **menos** sus notas de crédito. Es lo que el cliente pagó; por eso lleva IGV (a diferencia de Análisis, que mide sin IGV porque mira el ingreso de la empresa).
6. **Número de compras** = cuántas compras tiene.
7. **Ticket promedio** = total comprado ÷ número de compras, a 2 decimales (redondeo half up, como el resto de `core/dinero`). Sin compras, no se muestra.
8. **Primera y última compra:** fecha de la más antigua y de la más reciente, y **días desde la última**.
9. **Canal principal** = el canal con más compras; si empatan, el de la compra más reciente. Los tres canales de mensaje se muestran por separado.
10. **Tienda principal** = el local con más compras (la web cuenta como su local «Web»); si empatan, el de la compra más reciente.
11. **Lo que suele comprar:** las **3 categorías**, las **3 marcas** y las **3 tallas** con más **unidades netas** (vendidas menos devueltas) en los **últimos 24 meses**; si empatan, la de compra más reciente. Las líneas de servicio (envío) no cuentan.
12. **Margen del cliente** (solo `admin` y `gerente`) = venta neta **sin IGV** − costo, y su porcentaje, con la **misma definición** de margen real de `analisis.md` §5 (lo devuelto resta al costo original). Se reutiliza la función de `core/analisis`, no se escribe otra.

**Segmentos** (se evalúan en este orden; el primero que se cumple gana)
| Orden | Segmento | Condición (con los valores por defecto) | Parámetro |
|---|---|---|---|
| 1 | **Nuevo** | La primera compra fue hace **menos de 60 días** | `nuevo_dias` = 60 |
| 2 | **Dormido** | **2 o más** compras y la última hace **más de 180 días** | `dormido_min_compras` = 2, `dormido_dias` = 180 |
| 3 | **En riesgo** | La última compra fue hace **90 a 180 días** (ambos inclusive) y tuvo **3 o más** compras en los 365 días que terminan en esa última compra («compraba seguido») | `riesgo_desde_dias` = 90, `riesgo_min_compras` = 3, `ventana_dias` = 365 |
| 4 | **Frecuente** | **3 o más** compras en los últimos 365 días y la última hace **menos de 90 días** | `frecuente_min_compras` = 3 |
| 5 | **Ocasional** | El resto | — |
| — | **Sin compras** | Ficha sin ninguna compra (por ejemplo, creada y nunca usada) | — |

13. **Tres meses = 90 días, seis meses = 180 días y doce meses = 365 días**, contados como días calendario entre la fecha de la compra y la de corte.
14. El orden resuelve los cruces: un cliente con 3 compras que lleva 120 días sin comprar es **en riesgo**, no frecuente; uno con una sola compra hace 200 días es **ocasional** (para estar dormido hacen falta 2).
15. Las fichas **desactivadas** no se segmentan ni aparecen en listas.
16. **Personas y empresas:** los clientes con RUC que empieza en `20` se segmentan igual, pero la lista tiene el filtro «Persona / Empresa» porque a una empresa no se le escribe igual que a una persona (pregunta CR-P4).

**Parámetros con historial**
17. Los valores de la tabla son **parámetros**: cambiarlos cierra el vigente y abre otro con `vigente_desde` (como las tarifas de envío). Solo `admin` los cambia; queda en la auditoría. Las listas siempre usan el vigente a la fecha de corte.
18. Validación: todos son enteros positivos; `nuevo_dias` < `riesgo_desde_dias` < `dormido_dias` ≤ `ventana_dias`; `riesgo_min_compras` y `frecuente_min_compras` ≥ 2. Un juego inválido no se guarda.

## 4. Lista para contactar
19. **Quién entra:** clientes activos, del segmento y filtros elegidos, con `acepta_marketing = verdadero` **y** un teléfono que se pueda usar en WhatsApp (regla 22). Los que no tienen consentimiento **no aparecen**, ni siquiera tachados (Ley 29733: no se usa el dato para un fin que no aceptó).
20. **Filtros:** segmento (uno o varios), tienda principal, canal principal, persona o empresa, y «sin contactar en los últimos N días» (por defecto **30**, parámetro `contacto_pausa_dias`), para no escribirle dos veces seguidas a la misma persona.
21. **Orden:** por segmento (en riesgo primero, luego dormido, nuevo, frecuente y ocasional) y dentro de cada uno por **total comprado** de mayor a menor. 50 por página.
22. **Teléfono para WhatsApp:** se quitan espacios, guiones, paréntesis y el `+`. Un celular peruano de 9 dígitos que empieza en `9` se escribe `51` + número; uno que ya empieza en `51` y tiene 11 dígitos se usa tal cual. Cualquier otro (fijo, extranjero o incompleto) **no** sirve para el botón: el cliente aparece con «Teléfono no apto para WhatsApp» solo si se marca el filtro «Mostrar también sin WhatsApp».
23. **Botón «Escribir por WhatsApp»:** abre `https://wa.me/<número>?text=<mensaje>` en una pestaña nueva. El mensaje sale de una **plantilla por segmento** con el **primer nombre** del cliente y el nombre de la tienda; quien escribe lo puede cambiar en WhatsApp antes de enviar. Plantillas iniciales (pregunta CR-P3):
    - En riesgo: «Hola Rosa, te saludamos de Aspire. Hace tiempo no te vemos por la tienda de San Miguel y tenemos novedades en lo que sueles llevar. ¿Te mandamos fotos?»
    - Dormido: «Hola Rosa, te saludamos de Aspire. Te extrañamos: ¿quieres que te enviemos lo nuevo de la temporada?»
    - Nuevo: «Hola Rosa, gracias por tu primera compra en Aspire. ¿Todo bien con tu pedido? Cualquier duda, escríbenos por aquí.»
    - Frecuente y ocasional: «Hola Rosa, te saludamos de Aspire. Llegó mercadería nueva y pensamos en ti. ¿Te mandamos fotos?»
    El enlace no se guarda ni se registra en logs (lleva el teléfono).
24. **Registrar el resultado:** al volver de WhatsApp, la fila pide el resultado: **Escrito** (sin respuesta aún), **Respondió**, **No le interesa**, **Número equivocado** o **Pidió no recibir mensajes**, con una nota opcional (máximo 300 caracteres). Se guarda quién, cuándo, el segmento de ese momento y el resultado. **No se edita ni se borra**; un resultado nuevo es otra fila.
25. **«Pidió no recibir mensajes»** retira el consentimiento de marketing en la misma transacción, con la función de `clientes` (regla 8 de `clientes.md`), y queda en la auditoría. El cliente sale de la lista desde ese momento.
26. **«Número equivocado»** no borra el teléfono: marca la ficha con un aviso «Número a revisar» para quien tiene `clientes.editar`, y el cliente sale de la lista hasta que el teléfono cambie.
27. **Historial de contactos** en la ficha (con `clientes.ver_contacto`): fecha, quién, segmento, resultado y nota, del más reciente al más antiguo.

## 5. Permisos (nuevos; revisión manual)
**L** = solo clientes cuya **tienda principal** es una de las suyas o que compraron en una de ellas en los últimos 365 días (pregunta CR-P1). **✔** = todos. **—** = no.

| Acción | admin | operaciones | encargada | vendedora | contador | compras | gerente | ventas_online |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `crm.ver` (ficha comercial, segmentos y resumen) **nueva** | ✔ | — | L | — | — | — | ✔ | ✔ |
| `crm.ver_margen` (margen por cliente) **nueva** | ✔ | — | — | — | — | — | ✔ | — |
| `crm.contactar` (lista con teléfono, WhatsApp y registrar resultado) **nueva** | ✔ | — | L | — | — | — | — | ✔ |
| `crm.parametros` (segmentos, pausa y plantillas) **nueva** | ✔ | — | — | — | — | — | — | — |
| `crm.ver_en_caja` (segmento y lo que suele comprar, en la caja) **nueva** | ✔ | — | L | L | — | — | — | — |

- El **gerente** ve todo lo que sirve para decidir (ficha, segmentos, resumen y margen) pero **no** la lista con teléfonos, porque hoy no tiene `clientes.ver_contacto` (`clientes.md`, decisión 4) y no es quien escribe (pregunta CR-P2).
- `ventas_online` ve todas las listas, sin costos ni margen.
- `crm.contactar` exige además `clientes.ver_contacto` (la prueba de permisos lo fija, como hoy con `clientes.editar`).
- La vendedora, en la caja, ve el **segmento** (una etiqueta) y **lo que suele comprar** (categorías, marcas y tallas); nunca totales, margen ni teléfono.
- Todo se verifica en el servidor; la lista se filtra en la consulta por la tienda del usuario, no en la pantalla.

## 6. Pantallas
- **Ficha del cliente** (`/clientes/[id]`): bloque «Compras» con los indicadores de la sección 3, el segmento como etiqueta y, con permiso, el margen y el historial de contactos.
- **Análisis → Clientes** (`/analisis/clientes`): cuántos clientes hay en cada segmento, por tienda y canal, y cuánto compraron en los últimos 12 meses; exportación a Excel con los mismos números (sin teléfonos).
- **Clientes → Para contactar** (`/clientes/contactar`): la lista de la sección 4, con filtros, botón de WhatsApp y registrar el resultado. Pensada para el celular (la vendedora online escribe desde el suyo).
- **Administración → Parámetros del CRM** (`/administracion/crm`): los valores de la sección 3 y las plantillas, con su historial.
- **Caja** (`apps/erp/src/app/caja/vender/cliente.tsx`): bajo el nombre del cliente, la etiqueta del segmento y «Suele llevar: Polos · Nike · Talla M».

Diseño, colores y tono según `docs/marca/marca.md`. Cada segmento tiene un color fijo y su nombre escrito (no solo color).

## 7. Modelo de datos (pide migración; pregunta CR-P5)
El roadmap puso la 7.3 «sin migración», pero registrar el resultado de un contacto (regla 24) y guardar los parámetros con historial (regla 17) necesitan tablas:
```
crm_parametro              -- un juego vigente; cambiarlo cierra el anterior
  id uuid PK, nuevo_dias int, dormido_min_compras int, dormido_dias int,
  riesgo_desde_dias int, riesgo_min_compras int, frecuente_min_compras int,
  ventana_dias int, contacto_pausa_dias int, plantilla_en_riesgo, plantilla_dormido,
  plantilla_nuevo, plantilla_general text,
  vigente_desde timestamptz, vigente_hasta timestamptz NULL, created_by, created_at
cliente_contacto           -- solo se inserta
  id uuid PK, cliente_id FK, usuario_id FK, local_id FK NULL, segmento text,
  resultado text CHECK (escrito|respondio|no_interesa|numero_equivocado|no_contactar),
  nota text NULL (≤ 300), created_at
cliente.telefono_equivocado text NULL   -- regla 26: el teléfono marcado; «a revisar» mientras siga igual
```
Más índices para las consultas por cliente de las ventas (`venta(cliente_id, fecha)` si no existe) y los permisos nuevos de la sección 5 (están en `core`, no en la base). Los segmentos **no se guardan**: se calculan al consultar, así nunca quedan viejos. Si con datos reales la consulta pasa de 2 segundos, se evalúa una vista materializada en el esquema `analytics`.

## 8. Entregas
| Entrega | Qué | Modelo |
|---|---|---|
| 7.3a | Esta spec → Andrés aprueba | Opus |
| 7.3b | Reglas puras en `core/crm` con los casos de la sección 9 (TDD) y permisos | Opus |
| 7.3c | Migración (sección 7), servicios de ficha, segmentos, lista y contacto, con integración | Opus |
| 7.3d | Pantallas de la sección 6 y e2e (registrar un contacto; la vendedora ve el segmento en caja) | Sonnet, revisión Opus |

## 9. Casos de prueba (fecha de corte 2026-12-14 salvo que se diga otra)
**Compras e indicadores (puros)**
| N.º | Caso | Resultado |
|---|---|---|
| CR-01 | Ventas: 2026-10-01 S/ 100.00 (tienda San Miguel), 2026-11-15 S/ 59.90 (WhatsApp) | 2 compras; total S/ 159.90; ticket S/ 79.95; última hace 29 días |
| CR-02 | Venta S/ 120.00 con nota de crédito parcial de S/ 40.00 | 1 compra; total comprado S/ 80.00 |
| CR-03 | Venta S/ 80.00 devuelta por completo (nota de S/ 80.00) | 0 compras; segmento «sin compras» si no tiene otras |
| CR-04 | Venta anulada (comunicación de baja) | No cuenta |
| CR-05 | Venta a VARIOS | No pertenece a ningún cliente |
| CR-06 | Pedido web con línea de envío S/ 10.00 y producto S/ 89.90 | 1 compra de S/ 99.90 (el envío lo pagó: cuenta en el total); el envío no cuenta en «lo que suele comprar» |
| CR-07 | 3 compras en tienda Surco y 3 en San Miguel, la última en San Miguel | Tienda principal: San Miguel (empate, gana la más reciente) |
| CR-08 | Tallas: M 5 unidades, L 5 unidades (la última compra fue L), S 1, y XL 1 comprada y devuelta | Tallas: L, M, S (XL queda en 0 neto) |
| CR-09 | Una talla comprada hace 25 meses | No cuenta en «lo que suele comprar» |
| CR-10 | Ticket de S/ 100.00 en 3 compras | S/ 33.33 |

**Segmentos (puros, en el límite)**
| N.º | Historial de compras (días antes del corte) | Segmento |
|---|---|---|
| CR-11 | Una compra hace 59 días | Nuevo |
| CR-12 | Una compra hace 60 días | Ocasional |
| CR-13 | Primera hace 40 días, otras hace 20 y 5 | Nuevo (nuevo gana a frecuente) |
| CR-14 | Hace 200, 150 y 89 días | Frecuente |
| CR-15 | Hace 200, 150 y 90 días | En riesgo (90 inclusive) |
| CR-16 | Hace 300, 250 y 180 días | En riesgo (180 inclusive) |
| CR-17 | Hace 300, 250 y 181 días | Dormido |
| CR-18 | Hace 400 y 181 días | Dormido (2 compras bastan) |
| CR-19 | Una compra hace 181 días | Ocasional (le falta la segunda) |
| CR-20 | Hace 500, 200 y 120 días (solo 2 dentro de los 365 que terminan en la última) | Ocasional (no «compraba seguido») |
| CR-21 | Hace 100 y 30 días | Ocasional (2 compras en 12 meses) |
| CR-22 | Ficha activa sin compras | Sin compras |
| CR-23 | Ficha desactivada con 5 compras recientes | No se segmenta |
| CR-24 | Parámetro `nuevo_dias` cambiado a 90 desde 2026-12-01; corte 2026-12-14; una compra hace 70 días | Nuevo; con corte 2026-11-30 (parámetro anterior, 60) sería ocasional |
| CR-25 | Guardar `nuevo_dias` = 120 con `riesgo_desde_dias` = 90 | Rechazado (regla 18) |

**Lista para contactar**
| N.º | Caso | Resultado |
|---|---|---|
| CR-26 | En riesgo, con teléfono `987 654 321` y marketing aceptado | Aparece; enlace `https://wa.me/51987654321?text=…` con «Hola Rosa» |
| CR-27 | En riesgo, sin consentimiento de marketing | No aparece |
| CR-28 | Teléfono `+51 (987) 654-321` | `51987654321` |
| CR-29 | Teléfono fijo `01 4567890` | No apto; solo con «Mostrar también sin WhatsApp» |
| CR-30 | Contactado hace 29 días con pausa de 30 | No aparece; a los 30 días sí |
| CR-31 | Resultado «Pidió no recibir mensajes» | Fila de contacto + `acepta_marketing` falso + auditoría, en una transacción; sale de la lista |
| CR-32 | Resultado «Número equivocado» | Aviso «Número a revisar»; sale de la lista hasta que cambie el teléfono |
| CR-33 | Nota de 301 caracteres | Rechazada |
| CR-34 | Orden: dos en riesgo (S/ 900 y S/ 300) y un dormido (S/ 2 000) | S/ 900, S/ 300, luego el dormido |

**Permisos (integración)**
| N.º | Caso | Resultado |
|---|---|---|
| CR-35 | Encargada de San Miguel pide la lista | Solo clientes con tienda principal San Miguel o que compraron ahí en 365 días |
| CR-36 | Encargada pide la ficha comercial de un cliente que solo compra en Surco | 403 en la ficha comercial (la ficha básica de `clientes.ver` sigue igual) |
| CR-37 | Gerente pide la lista para contactar | 403; ve ficha, resumen y margen |
| CR-38 | `ventas_online` abre una ficha | Ve los indicadores sin margen |
| CR-39 | Vendedora en caja con un cliente frecuente | Ve «Frecuente» y lo que suele comprar; la respuesta del servidor no trae totales, margen ni teléfono |
| CR-40 | Contador u operaciones llaman a cualquier acción `crm.*` | 403 |

## 10. Indicadores para decidir (qué se mira cada semana)
- Clientes **en riesgo** este mes frente al anterior (si crece, se está perdiendo gente).
- **Nuevos** de hace 60 a 120 días que hicieron una segunda compra (si se quedan).
- Contactos de la semana por resultado y por quién escribió. Medir quién volvió a comprar después de un contacto es la 8.3.

## 11. Preguntas para Andrés
**CR-P1. ¿Qué clientes ve la encargada?** Ejemplo: Rosa compró 5 veces en Surco y una vez en San Miguel este año. ¿La encargada de San Miguel la ve en su lista? **Propuesta:** sí: la ve si su tienda principal es la suya **o** si compró ahí en los últimos 12 meses. Así no se pierde a quien empieza a venir.

**CR-P2. ¿El gerente ve la lista con teléfonos?** Hoy el gerente no ve teléfonos ni correos de clientes (`clientes.md`, decisión 4). **Propuesta:** ve todo lo de decidir (segmentos, ficha y margen), pero no la lista con teléfonos, porque no es quien escribe.

**CR-P3. Plantillas de los mensajes.** **Propuesta:** las cuatro de la regla 23, editables por `admin` en Parámetros del CRM. Si prefieres otro tono o firmar con el nombre de la vendedora, dímelo.

**CR-P4. Empresas.** Los clientes con RUC 20 (colegios, clubes) se segmentan igual, con el filtro «Persona / Empresa». **Propuesta:** sí, y que la lista por defecto muestre solo personas.

**CR-P5. Migración.** El roadmap dice que la 7.3 no lleva migración, pero registrar el resultado del contacto y guardar los parámetros con historial la necesitan (sección 7). Como los puntos esperan tus respuestas, **propuesta:** el CRM toma la **0046** ahora y los puntos pasan a la **0047** (la fila corre una: fusión 0048, retirar `aprobacion_id` 0049, seguimiento del CRM 0050). Si prefieres no mover la fila, el CRM espera a que entre la de puntos.

## 12. Revisión
**Decisiones de Andrés, 2026-12-15** («ok» a todas las propuestas):
1. **CR-P1:** la encargada ve a los clientes con tienda principal en una de sus tiendas o que compraron en ella en los últimos 365 días.
2. **CR-P2:** el gerente ve ficha comercial, segmentos, resumen y margen, pero no la lista con teléfonos.
3. **CR-P3:** las cuatro plantillas de la regla 23, editables por `admin`.
4. **CR-P4:** las empresas (RUC 20) se segmentan igual; la lista muestra solo personas por defecto.
5. **CR-P5:** el CRM toma la migración **0046** y los puntos pasan a la **0047**; la fila corre una (fusión 0048, retirar `aprobacion_id` 0049, seguimiento del CRM 0050).

# Módulo: CRM (ficha comercial, segmentos y lista para contactar)

**Estado:** **aprobada por Andrés el 2026-12-15** (reglas, casos de la sección 9 y propuestas CR-P1 a CR-P5; sección 12). La sección 13 (seguimiento y campañas, 8.3) fue **aprobada el 2026-12-16** (13.15).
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

**Indicadores de la ficha** (todos sobre las compras de la regla 1, de toda la historia salvo que se diga otra cosa) 5. **Total comprado** = suma de los totales **con IGV** de sus compras **menos** sus notas de crédito. Es lo que el cliente pagó; por eso lleva IGV (a diferencia de Análisis, que mide sin IGV porque mira el ingreso de la empresa). 6. **Número de compras** = cuántas compras tiene. 7. **Ticket promedio** = total comprado ÷ número de compras, a 2 decimales (redondeo half up, como el resto de `core/dinero`). Sin compras, no se muestra. 8. **Primera y última compra:** fecha de la más antigua y de la más reciente, y **días desde la última**. 9. **Canal principal** = el canal con más compras; si empatan, el de la compra más reciente. Los tres canales de mensaje se muestran por separado. 10. **Tienda principal** = el local con más compras (la web cuenta como su local «Web»); si empatan, el de la compra más reciente. 11. **Lo que suele comprar:** las **3 categorías**, las **3 marcas** y las **3 tallas** con más **unidades netas** (vendidas menos devueltas) en los **últimos 24 meses**; si empatan, la de compra más reciente. Las líneas de servicio (envío) no cuentan. 12. **Margen del cliente** (solo `admin` y `gerente`) = venta neta **sin IGV** − costo, y su porcentaje, con la **misma definición** de margen real de `analisis.md` §5 (lo devuelto resta al costo original). Se reutiliza la función de `core/analisis`, no se escribe otra.

**Segmentos** (se evalúan en este orden; el primero que se cumple gana)

| Orden | Segmento        | Condición (con los valores por defecto)                                                                                                                         | Parámetro                                                                |
| ----- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1     | **Nuevo**       | La primera compra fue hace **menos de 60 días**                                                                                                                 | `nuevo_dias` = 60                                                        |
| 2     | **Dormido**     | **2 o más** compras y la última hace **más de 180 días**                                                                                                        | `dormido_min_compras` = 2, `dormido_dias` = 180                          |
| 3     | **En riesgo**   | La última compra fue hace **90 a 180 días** (ambos inclusive) y tuvo **3 o más** compras en los 365 días que terminan en esa última compra («compraba seguido») | `riesgo_desde_dias` = 90, `riesgo_min_compras` = 3, `ventana_dias` = 365 |
| 4     | **Frecuente**   | **3 o más** compras en los últimos 365 días y la última hace **menos de 90 días**                                                                               | `frecuente_min_compras` = 3                                              |
| 5     | **Ocasional**   | El resto                                                                                                                                                        | —                                                                        |
| —     | **Sin compras** | Ficha sin ninguna compra (por ejemplo, creada y nunca usada)                                                                                                    | —                                                                        |

13. **Tres meses = 90 días, seis meses = 180 días y doce meses = 365 días**, contados como días calendario entre la fecha de la compra y la de corte.
14. El orden resuelve los cruces: un cliente con 3 compras que lleva 120 días sin comprar es **en riesgo**, no frecuente; uno con una sola compra hace 200 días es **ocasional** (para estar dormido hacen falta 2).
15. Las fichas **desactivadas** no se segmentan ni aparecen en listas.
16. **Personas y empresas:** los clientes con RUC que empieza en `20` se segmentan igual, pero la lista tiene el filtro «Persona / Empresa» porque a una empresa no se le escribe igual que a una persona (pregunta CR-P4).

**Parámetros con historial** 17. Los valores de la tabla son **parámetros**: cambiarlos cierra el vigente y abre otro con `vigente_desde` (como las tarifas de envío). Solo `admin` los cambia; queda en la auditoría. Las listas siempre usan el vigente a la fecha de corte. 18. Validación: todos son enteros positivos; `nuevo_dias` < `riesgo_desde_dias` < `dormido_dias` ≤ `ventana_dias`; `riesgo_min_compras` y `frecuente_min_compras` ≥ 2. Un juego inválido no se guarda.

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

| Acción                                                                         | admin | operaciones | encargada | vendedora | contador | compras | gerente | ventas_online |
| ------------------------------------------------------------------------------ | :---: | :---------: | :-------: | :-------: | :------: | :-----: | :-----: | :-----------: |
| `crm.ver` (ficha comercial, segmentos y resumen) **nueva**                     |   ✔   |      —      |     L     |     —     |    —     |    —    |    ✔    |       ✔       |
| `crm.ver_margen` (margen por cliente) **nueva**                                |   ✔   |      —      |     —     |     —     |    —     |    —    |    ✔    |       —       |
| `crm.contactar` (lista con teléfono, WhatsApp y registrar resultado) **nueva** |   ✔   |      —      |     L     |     —     |    —     |    —    |    —    |       ✔       |
| `crm.parametros` (segmentos, pausa y plantillas) **nueva**                     |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |       —       |
| `crm.ver_en_caja` (segmento y lo que suele comprar, en la caja) **nueva**      |   ✔   |      —      |     L     |     L     |    —     |    —    |    —    |       —       |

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

| Entrega | Qué                                                                                          | Modelo                |
| ------- | -------------------------------------------------------------------------------------------- | --------------------- |
| 7.3a    | Esta spec → Andrés aprueba                                                                   | Opus                  |
| 7.3b    | Reglas puras en `core/crm` con los casos de la sección 9 (TDD) y permisos                    | Opus                  |
| 7.3c    | Migración (sección 7), servicios de ficha, segmentos, lista y contacto, con integración      | Opus                  |
| 7.3d    | Pantallas de la sección 6 y e2e (registrar un contacto; la vendedora ve el segmento en caja) | Sonnet, revisión Opus |

## 9. Casos de prueba (fecha de corte 2026-12-14 salvo que se diga otra)

**Compras e indicadores (puros)**

| N.º   | Caso                                                                                         | Resultado                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CR-01 | Ventas: 2026-10-01 S/ 100.00 (tienda San Miguel), 2026-11-15 S/ 59.90 (WhatsApp)             | 2 compras; total S/ 159.90; ticket S/ 79.95; última hace 29 días                                          |
| CR-02 | Venta S/ 120.00 con nota de crédito parcial de S/ 40.00                                      | 1 compra; total comprado S/ 80.00                                                                         |
| CR-03 | Venta S/ 80.00 devuelta por completo (nota de S/ 80.00)                                      | 0 compras; segmento «sin compras» si no tiene otras                                                       |
| CR-04 | Venta anulada (comunicación de baja)                                                         | No cuenta                                                                                                 |
| CR-05 | Venta a VARIOS                                                                               | No pertenece a ningún cliente                                                                             |
| CR-06 | Pedido web con línea de envío S/ 10.00 y producto S/ 89.90                                   | 1 compra de S/ 99.90 (el envío lo pagó: cuenta en el total); el envío no cuenta en «lo que suele comprar» |
| CR-07 | 3 compras en tienda Surco y 3 en San Miguel, la última en San Miguel                         | Tienda principal: San Miguel (empate, gana la más reciente)                                               |
| CR-08 | Tallas: M 5 unidades, L 5 unidades (la última compra fue L), S 1, y XL 1 comprada y devuelta | Tallas: L, M, S (XL queda en 0 neto)                                                                      |
| CR-09 | Una talla comprada hace 25 meses                                                             | No cuenta en «lo que suele comprar»                                                                       |
| CR-10 | Ticket de S/ 100.00 en 3 compras                                                             | S/ 33.33                                                                                                  |

**Segmentos (puros, en el límite)**

| N.º   | Historial de compras (días antes del corte)                                                      | Segmento                                                             |
| ----- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| CR-11 | Una compra hace 59 días                                                                          | Nuevo                                                                |
| CR-12 | Una compra hace 60 días                                                                          | Ocasional                                                            |
| CR-13 | Primera hace 40 días, otras hace 20 y 5                                                          | Nuevo (nuevo gana a frecuente)                                       |
| CR-14 | Hace 200, 150 y 89 días                                                                          | Frecuente                                                            |
| CR-15 | Hace 200, 150 y 90 días                                                                          | En riesgo (90 inclusive)                                             |
| CR-16 | Hace 300, 250 y 180 días                                                                         | En riesgo (180 inclusive)                                            |
| CR-17 | Hace 300, 250 y 181 días                                                                         | Dormido                                                              |
| CR-18 | Hace 400 y 181 días                                                                              | Dormido (2 compras bastan)                                           |
| CR-19 | Una compra hace 181 días                                                                         | Ocasional (le falta la segunda)                                      |
| CR-20 | Hace 500, 200 y 120 días (solo 2 dentro de los 365 que terminan en la última)                    | Ocasional (no «compraba seguido»)                                    |
| CR-21 | Hace 100 y 30 días                                                                               | Ocasional (2 compras en 12 meses)                                    |
| CR-22 | Ficha activa sin compras                                                                         | Sin compras                                                          |
| CR-23 | Ficha desactivada con 5 compras recientes                                                        | No se segmenta                                                       |
| CR-24 | Parámetro `nuevo_dias` cambiado a 90 desde 2026-12-01; corte 2026-12-14; una compra hace 70 días | Nuevo; con corte 2026-11-30 (parámetro anterior, 60) sería ocasional |
| CR-25 | Guardar `nuevo_dias` = 120 con `riesgo_desde_dias` = 90                                          | Rechazado (regla 18)                                                 |

**Lista para contactar**

| N.º   | Caso                                                           | Resultado                                                                                     |
| ----- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| CR-26 | En riesgo, con teléfono `987 654 321` y marketing aceptado     | Aparece; enlace `https://wa.me/51987654321?text=…` con «Hola Rosa»                            |
| CR-27 | En riesgo, sin consentimiento de marketing                     | No aparece                                                                                    |
| CR-28 | Teléfono `+51 (987) 654-321`                                   | `51987654321`                                                                                 |
| CR-29 | Teléfono fijo `01 4567890`                                     | No apto; solo con «Mostrar también sin WhatsApp»                                              |
| CR-30 | Contactado hace 29 días con pausa de 30                        | No aparece; a los 30 días sí                                                                  |
| CR-31 | Resultado «Pidió no recibir mensajes»                          | Fila de contacto + `acepta_marketing` falso + auditoría, en una transacción; sale de la lista |
| CR-32 | Resultado «Número equivocado»                                  | Aviso «Número a revisar»; sale de la lista hasta que cambie el teléfono                       |
| CR-33 | Nota de 301 caracteres                                         | Rechazada                                                                                     |
| CR-34 | Orden: dos en riesgo (S/ 900 y S/ 300) y un dormido (S/ 2 000) | S/ 900, S/ 300, luego el dormido                                                              |

**Permisos (integración)**

| N.º   | Caso                                                                     | Resultado                                                                                            |
| ----- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| CR-35 | Encargada de San Miguel pide la lista                                    | Solo clientes con tienda principal San Miguel o que compraron ahí en 365 días                        |
| CR-36 | Encargada pide la ficha comercial de un cliente que solo compra en Surco | 403 en la ficha comercial (la ficha básica de `clientes.ver` sigue igual)                            |
| CR-37 | Gerente pide la lista para contactar                                     | 403; ve ficha, resumen y margen                                                                      |
| CR-38 | `ventas_online` abre una ficha                                           | Ve los indicadores sin margen                                                                        |
| CR-39 | Vendedora en caja con un cliente frecuente                               | Ve «Frecuente» y lo que suele comprar; la respuesta del servidor no trae totales, margen ni teléfono |
| CR-40 | Contador u operaciones llaman a cualquier acción `crm.*`                 | 403                                                                                                  |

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

## 13. Seguimiento y campañas (entrega 8.3, ola 8; migración 0052)

**Estado:** **aprobada por Andrés el 2026-12-16** (sección 13.15). Reglas S1 a S30, casos CS-01 a CS-30 y preguntas SG-P1 a SG-P6.
**Revisión manual: sí** (datos personales, permisos y puntos de regalo, que son dinero).

### 13.1 Qué registra y qué decisión ayuda a tomar

La 7.3 dice **a quién** escribir hoy. La 8.3 agrega **cuándo** y **si sirvió**:

- **Tareas:** quién tiene que escribirle a quién y para cuándo, y si lo hizo.
- **Recordatorios de temporada:** cada año, en la fecha elegida, se crean tareas para los clientes que compraron cierta categoría o marca en esa temporada (por ejemplo, uniformes y zapatillas escolares en febrero y marzo).
- **Campañas:** un mensaje a un segmento, con o sin puntos de regalo, y la **medición** de cuántos volvieron a comprar frente a un grupo que no recibió nada.
- **Decisiones:** qué campañas repetir (las que hicieron volver a más gente que el grupo de control), si los puntos de regalo pagan lo que cuestan, quién del equipo cumple sus tareas y qué temporada conviene preparar con stock.

**No entra:** envío automático por la API de WhatsApp o correo masivo (sección 13.8, Brevo), SMS, campañas en la web de la tienda (banners) y cupones por campaña (se puede usar un cupón existente y nombrarlo en el mensaje).

### 13.2 Tareas

S1. Una **tarea** es «escribirle a este cliente por este motivo antes de esta fecha». Tiene cliente, **asignada a** (un usuario activo), motivo (de 5 a 200 caracteres), **fecha límite** (día en Lima), origen (`manual`, `recordatorio` o `campaña`) y estado (`pendiente`, `hecha` o `descartada`).
S2. **Tarea manual:** la crea quien tiene `crm.contactar`, desde la ficha o la lista para contactar, para sí o para otra persona de su tienda (la encargada) o de cualquier tienda (`admin`). Sirve también para lo que el cliente **pidió** («avisarle cuando llegue la talla 42»): ese aviso no es marketing, así que la tarea manual **no** exige el consentimiento de marketing, pero su motivo queda escrito y la pantalla lo recuerda: «Si no aceptó promociones, escríbele solo por lo que pidió».
S3. Las tareas de **recordatorio** y de **campaña** solo se crean para clientes **activos, con consentimiento de marketing y teléfono apto para WhatsApp** (reglas 19 y 22), fuera de la pausa de contacto (regla 20) y sin otra tarea pendiente del mismo origen.
S4. **Cerrar una tarea** = registrar el resultado del contacto (regla 24) desde la tarea: en **una transacción** se crea la fila de `cliente_contacto` y la tarea pasa a `hecha` con ese contacto. «Pidió no recibir mensajes» y «Número equivocado» hacen lo mismo que en la 7.3 (reglas 25 y 26) y, además, **descartan las demás tareas pendientes** de marketing de ese cliente (no las manuales).
S5. **Descartar** una tarea pide un motivo (de 5 a 200 caracteres). Una tarea hecha o descartada no se edita ni se reabre; si hace falta, se crea otra.
S6. **Vencida** = pendiente con fecha límite anterior a hoy. Se sigue pudiendo cerrar; los indicadores la cuentan como «cerrada tarde».
S7. **Reasignar:** la encargada, entre las personas de su tienda; `admin`, a cualquiera con permiso para recibirla. Queda en la auditoría (quién, de quién a quién).
S8. **Quién recibe las tareas automáticas** (recordatorio y campaña; SG-P1 y SG-P6): si el canal principal del cliente es de mensaje o web, la recibe una persona con rol `ventas_online`; si no, una de su **tienda principal**, de los roles elegidos en el recordatorio o la campaña. Entre varias personas posibles, la que tenga **menos tareas pendientes** (empate: orden alfabético). Si no hay nadie activo, la tarea queda **sin asignar** y la ve la encargada (o `admin`) para asignarla.
S9. **Mis tareas** (`/clientes/tareas`): las pendientes de quien entra, vencidas primero y luego por fecha límite; con el nombre, el segmento, lo que suele comprar, el motivo y el botón «Escribir por WhatsApp» con el mensaje del origen (o el de su segmento si es manual).

### 13.3 Recordatorios de temporada

S10. Un **recordatorio** tiene nombre («Vuelta al cole»), **qué compraron** (una o más categorías y, si se quiere, marcas), **en qué meses** (por ejemplo, de febrero a marzo), **la fecha de aviso** de cada año (día y mes, por ejemplo 20 de enero), **días para hacerlo** (fecha límite = aviso + N días, por defecto 14), los roles que reciben las tareas, una tienda opcional y el texto del mensaje.
S11. **Quién entra:** los clientes que cumplen la regla S3 y que tienen una **compra** (regla 1, con unidades netas mayores que cero en esas categorías o marcas) en esos meses de **cualquiera de los 2 años anteriores** al aviso. Ejemplo: aviso el 20 de enero de 2027 y meses febrero a marzo → cuentan las compras de febrero y marzo de 2025 y de 2026.
S12. **Cuándo corre:** una tarea diaria del worker (después de las 6:00 a. m. de Lima) crea las tareas de cada recordatorio activo cuya fecha de aviso es hoy o ya pasó este año y que **todavía no corrió este año** (una corrida por recordatorio y año; si el worker no corrió ese día, lo hace al siguiente). Un recordatorio creado después de su fecha de aviso corre recién el año siguiente, salvo que se pida «Correr ahora».
S13. Cambiar un recordatorio no cambia las tareas ya creadas. Se desactiva; no se borra.

### 13.4 Campañas

S14. Una **campaña** tiene nombre, **a quién** (los mismos filtros de la lista para contactar: segmento, tienda principal, canal principal y persona o empresa; reglas 19 a 21), mensaje (plantilla con el primer nombre y, si hay regalo, los puntos), fecha límite de las tareas, roles que las reciben, **puntos de regalo** opcionales y la **ventana de medición** (por defecto **30 días**, SG-P4).
S15. **Estados:** `borrador` (se edita y se ve cuántos clientes entrarían, sin crear nada) → `lanzada` (ya no se edita) → `cerrada` (al terminar la ventana; las tareas pendientes se descartan con «La campaña terminó»). Un borrador se puede eliminar; una campaña lanzada no.
S16. **Al lanzar**, en **una transacción**: se fija la **audiencia** (la lista de clientes de ese momento, con su segmento), se separa el **grupo de control** (S17), se crean las tareas del grupo objetivo (S3 y S8) y se abonan los puntos de regalo (S19). Lanzar dos veces la misma campaña no crea nada nuevo.
S17. **Grupo de control** (SG-P3): si la audiencia tiene **50 o más** clientes, el **10 %** (redondeado hacia abajo) se elige **al azar** y **no recibe nada** (ni tarea ni puntos). Sirve para saber si la gente volvió por la campaña o habría vuelto igual. Con menos de 50 no hay control y el resultado se muestra sin comparación.
S18. Un cliente puede estar en varias campañas, pero no en dos **lanzadas** con ventanas que se cruzan: la segunda lo deja fuera (y lo dice al ver el borrador). Así la medición no se mezcla.

### 13.5 Puntos de regalo

S19. Solo para clientes del grupo objetivo **inscritos en puntos** con cuenta vigente (no retirada). Se abonan **al lanzar** como movimiento nuevo **`regalo`**, con la campaña como referencia, **disponibles al instante** y con la regla de vencimiento normal (regla 23 de `puntos.md`), salvo que **nada vence hasta pasados 30 días del regalo** (regla 25-A, 2026-12-25). Los no inscritos reciben la tarea sin regalo.
S20. **Tope:** de 1 a **500 puntos** por cliente y campaña (S/ 10.00 al valor actual), parámetro de `crm.parametros`. El borrador muestra el **costo máximo** = puntos × valor vigente del punto × clientes inscritos de la audiencia (antes de separar el control).
S21. Solo `admin` lanza una campaña con puntos (SG-P2). Queda en la auditoría con la cantidad de clientes y de puntos, sin datos personales.
S22. **Contabilidad:** los puntos de regalo son, como el canje, **pendiente del contador (L2)**; el ERP registra el movimiento y el costo máximo, y el asiento se define en la ola 9.

### 13.6 Medición

S23. **Volvió** = tiene al menos una **compra** (regla 1) con fecha entre el **lanzamiento** y el fin de la ventana (ambos inclusive, días de Lima). Se mide igual en el grupo objetivo y en el de control, desde el lanzamiento (no desde el contacto), para que la comparación sea justa.
S24. **Resultado de la campaña** (una sola definición en `core/crm`):

- Audiencia, objetivo y control.
- **Contactados** = clientes del objetivo con un contacto registrado desde su tarea; y por resultado (regla 24).
- **Tasa de vuelta** de cada grupo = volvieron ÷ clientes del grupo, en porcentaje con 1 decimal.
- **Diferencia** = tasa del objetivo − tasa del control, en puntos porcentuales. Es «lo que hizo la campaña».
- **Venta de los que volvieron** = total comprado (regla 5) dentro de la ventana, por grupo, y **por cliente** de la audiencia.
- **Puntos de regalo:** abonados, canjeados dentro de la ventana y costo (puntos abonados × valor del punto al lanzar).
  S25. La medición se calcula al consultar mientras la campaña está lanzada; al **cerrarse** se guarda una copia del resultado (para que una devolución tardía o una fusión no cambie lo que se informó).
  S26. **Fuera de campañas:** el informe semanal de contactos (sección 10) suma «volvió a comprar en 30 días» por resultado y por quién escribió.
  S27. **Tareas por persona:** creadas, hechas a tiempo, hechas tarde, descartadas y pendientes vencidas, por persona y mes. Sirve para repartir mejor, no para sancionar: no se muestra a las vendedoras la de otras.

### 13.7 Relación con fusión y cancelación

S28. **Fusión (8.1):** las tareas **pendientes** de la ficha absorbida pasan a la que queda (si ya tiene una pendiente del mismo origen, la de la absorbida se descarta); las cerradas y la audiencia de campañas se quedan donde estaban (son historia). Se agrega a la función de la 0050 en la 0052.
S29. **Cancelación (8.4):** al anonimizar, se descartan las tareas pendientes y se borran sus motivos y notas (pueden tener datos personales); la audiencia de campañas queda sin datos personales (solo el id).
S30. Nunca se registran en logs el teléfono, el enlace de WhatsApp, el motivo ni las notas.

### 13.8 Brevo (evaluación pedida por el roadmap)

- **Qué ofrece:** correo masivo con plantillas, bajas automáticas y estadísticas; también SMS y WhatsApp (por la API oficial de Meta). Plan gratis: 300 correos al día con el pie «Powered by Brevo»; Starter desde unos US$ 9 al mes por 20 000 correos, sin el pie. WhatsApp se paga aparte por mensaje: en Perú, Meta cobra S/ 0.2339 por mensaje de marketing (tarifa vigente desde el 2026-10-01).
- **Qué implica:** enviar a Brevo el nombre, el correo o el teléfono de los clientes con consentimiento (un **flujo transfronterizo** de datos personales según la Ley 29733 y su reglamento, que hay que informar en la política de privacidad y revisar con quien lleve lo legal); sincronizar bajas en los dos sentidos (una baja en Brevo debe quitar el consentimiento en el ERP) y validar las firmas de sus webhooks.
- **Hoy:** el ERP ya envía correos transaccionales por Resend; muchos clientes de tienda no tienen correo, y en el chat se vende por WhatsApp. Un correo masivo desde el mismo dominio que los comprobantes puede dañar la entrega de esos correos.
- **Propuesta (SG-P5):** **no integrar Brevo en la 8.3.** Las campañas salen por WhatsApp escrito por una persona (como la 7.3) y se miden aquí. Brevo se reevalúa cuando la web esté en producción y haya **500 o más** clientes con correo y consentimiento; entonces sería su propia entrega, con subdominio de envío aparte y la sincronización de bajas. El modelo de campaña deja un campo `canal` (`whatsapp_manual` hoy) para sumarlo sin rehacer nada.

### 13.9 Permisos (nuevos; revisión manual)

**L** = su tienda (como en la sección 5). **Propias** = solo las tareas asignadas a ella.

| Acción                                                                  | admin | operaciones | encargada | vendedora | contador | compras | gerente |       ventas_online        |
| ----------------------------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :------: | :-----: | :-----: | :------------------------: |
| `crm.tareas` (ver y cerrar tareas; crear manuales) **nueva**            |   ✔   |      —      |     L     |  Propias  |    —     |    —    |    —    |          Propias           |
| `crm.tareas_asignar` (reasignar y ver las de otros) **nueva**           |   ✔   |      —      |     L     |     —     |    —     |    —    |    —    |             —              |
| `crm.recordatorios` (crear, editar, desactivar, correr ahora) **nueva** |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |             —              |
| `crm.campanas` (crear y lanzar; con puntos solo admin) **nueva**        |   ✔   |      —      |     —     |     —     |    —     |    —    |    —    |             —              |
| Ver resultados de campañas y tareas por persona (`crm.ver`)             |   ✔   |      —      |     L     |     —     |    —     |    —    |    ✔    | ✔ (sin tareas por persona) |

- **La vendedora de tienda** (SG-P1) ve en «Mis tareas» solo sus tareas abiertas: el nombre, el segmento, lo que suele comprar, el motivo y el botón de WhatsApp (que lleva el teléfono). No ve la lista para contactar, ni totales, ni el teléfono de otros clientes; al cerrarse la tarea, deja de verlo. Esto le da a `vendedora` una lectura acotada del teléfono que hoy no tiene (`clientes.md`, decisión 4): por eso se pregunta.
- Crear una tarea manual para otra persona exige `crm.tareas_asignar`.
- Todo se verifica en el servidor; las consultas filtran por usuario o tienda en la base, no en la pantalla.

### 13.10 Pantallas

- **Clientes → Mis tareas** (`/clientes/tareas`): S9, pensada para el celular. Con `crm.tareas_asignar`, pestaña «Del equipo» con filtros por persona y estado, y reasignar.
- **Ficha del cliente:** bloque «Tareas» (pendientes y cerradas) y «Crear tarea».
- **Clientes → Campañas** (`/clientes/campanas`): lista, borrador con conteo y costo máximo, lanzar (con confirmación) y resultado (S24) con exportación a Excel sin datos personales.
- **Administración → Parámetros del CRM:** pestaña «Recordatorios» (S10) y el tope de puntos de regalo (S20).

### 13.11 Modelo de datos (migración 0052)

```
crm_tarea                  -- se actualiza solo para cerrar o reasignar (auditado)
  id, cliente_id FK, asignada_a FK usuario NULL, local_id FK NULL, origen text CHECK (manual|recordatorio|campana),
  recordatorio_id FK NULL, recordatorio_anio int NULL, campana_id FK NULL, motivo text (5-200),
  vence_el date, estado text CHECK (pendiente|hecha|descartada), contacto_id FK cliente_contacto NULL,
  motivo_descarte text NULL, cerrada_por FK NULL, cerrada_en NULL, created_by, created_at, updated_at
  UNIQUE parcial (cliente_id, campana_id) y (cliente_id, recordatorio_id, recordatorio_anio)
  índice (asignada_a, estado, vence_el)
crm_recordatorio           -- id, nombre, categorias uuid[], marcas uuid[], mes_desde, mes_hasta, aviso_dia, aviso_mes,
                           -- dias_para_hacer, roles text[], local_id NULL, plantilla, activo, created_by, created_at, updated_at
crm_recordatorio_corrida   -- (recordatorio_id, anio) PK, corrida_en, tareas int; solo se inserta
crm_campana                -- id, nombre, filtros jsonb, plantilla, canal (whatsapp_manual), roles text[], vence_el,
                           -- puntos_regalo int NULL, ventana_dias, estado, lanzada_en/por, cierra_el, resultado jsonb NULL, ...
crm_campana_cliente        -- (campana_id, cliente_id) PK, grupo (objetivo|control), segmento, puntos_movimiento_id NULL; solo se inserta
crm_parametro + puntos_regalo_max int (nuevo juego vigente)
puntos_movimiento.tipo     -- suma «regalo» (positivo) al CHECK
```

Más la función de fusión (S28) y la cola diaria `crm_recordatorios` del worker.

### 13.12 Entregas

| Entrega | Qué                                                                                                                     | Modelo                |
| ------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 8.3a    | Esta sección → Andrés aprueba                                                                                           | Opus                  |
| 8.3b    | Reglas puras en `core/crm` (audiencia, control, asignación, recordatorio, medición, regalo) con los casos CS y permisos | Opus                  |
| 8.3c    | Migración 0052, servicios, tarea diaria del worker e integración                                                        | Opus                  |
| 8.3d    | Pantallas de 13.10 y e2e (cerrar una tarea; lanzar una campaña)                                                         | Sonnet, revisión Opus |

### 13.13 Casos de prueba (hoy = 2026-12-16 salvo que se diga otra cosa)

**Tareas**

| N.º   | Caso                                                                                                                            | Resultado                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CS-01 | La encargada de San Miguel crea una tarea manual «Avisar que llegó la talla 42» para un cliente sin consentimiento de marketing | Se crea; la pantalla muestra el aviso de S2                                                               |
| CS-02 | Motivo de 4 caracteres                                                                                                          | Rechazado                                                                                                 |
| CS-03 | Cerrar una tarea con «Respondió»                                                                                                | En una transacción: contacto nuevo y tarea `hecha` con ese contacto                                       |
| CS-04 | Cerrar con «Pidió no recibir mensajes» teniendo otra tarea de campaña y una manual pendientes                                   | Consentimiento retirado; la de campaña se descarta; la manual sigue                                       |
| CS-05 | Cerrar una tarea ya hecha                                                                                                       | Rechazado (TAREA_CERRADA)                                                                                 |
| CS-06 | Tarea con fecha límite 2026-12-15, cerrada el 2026-12-16                                                                        | `hecha`; cuenta como «cerrada tarde»                                                                      |
| CS-07 | La vendedora pide una tarea de otra vendedora                                                                                   | 403                                                                                                       |
| CS-08 | La vendedora abre su tarea                                                                                                      | Ve nombre, segmento, hábitos, motivo y enlace de WhatsApp; la respuesta no trae totales ni otros clientes |
| CS-09 | La encargada de San Miguel reasigna una tarea a una vendedora de Surco                                                          | Rechazado (fuera de su tienda)                                                                            |

**Asignación**

| N.º   | Caso                                                                                   | Resultado                       |
| ----- | -------------------------------------------------------------------------------------- | ------------------------------- |
| CS-10 | Cliente con tienda principal San Miguel; vendedoras de San Miguel con 3 y 1 pendientes | La recibe la de 1               |
| CS-11 | Cliente con canal principal WhatsApp                                                   | La recibe `ventas_online`       |
| CS-12 | Tienda sin nadie activo de los roles elegidos                                          | Sin asignar; la ve la encargada |

**Recordatorios**

| N.º   | Caso                                                                                                                              | Resultado                                       |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| CS-13 | Recordatorio «Vuelta al cole», categoría Zapatillas escolares, febrero a marzo, aviso 20/01; cliente compró 2 pares el 2026-03-05 | Tarea el 2027-01-20 con fecha límite 2027-02-03 |
| CS-14 | Compró el 2025-02-10 (no en 2026)                                                                                                 | Entra (2 años anteriores)                       |
| CS-15 | Compró el 2024-03-01                                                                                                              | No entra                                        |
| CS-16 | Compró el 2026-03-05 y lo devolvió completo                                                                                       | No entra (unidades netas 0)                     |
| CS-17 | El worker no corrió el 20/01 y corre el 21/01                                                                                     | Crea las tareas el 21; el 22 no repite          |
| CS-18 | Cliente contactado hace 10 días (pausa 30)                                                                                        | No entra                                        |

**Campañas y regalo**

| N.º   | Caso                                                                                                                                          | Resultado                                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CS-19 | Borrador «En riesgo, San Miguel» con 120 clientes                                                                                             | Muestra 120 y no crea nada                                                                                                                                        |
| CS-20 | Lanzarla                                                                                                                                      | 12 en control, 108 en objetivo con tarea; audiencia fija                                                                                                          |
| CS-21 | Audiencia de 49                                                                                                                               | Sin control; 49 tareas                                                                                                                                            |
| CS-22 | 200 puntos de regalo; la audiencia tiene 45 inscritos (y 1 retirado del programa); tras separar el control quedan 40 inscritos en el objetivo | Borrador: costo máximo S/ 180.00 (45 × 200 × S/ 0.02). Al lanzar: 40 movimientos `regalo` de 200, disponibles al instante; costo S/ 160.00; el retirado no recibe |
| CS-23 | 501 puntos                                                                                                                                    | Rechazado (tope S20)                                                                                                                                              |
| CS-24 | Encargada lanza con puntos                                                                                                                    | 403                                                                                                                                                               |
| CS-25 | Lanzar dos veces                                                                                                                              | La segunda no crea nada                                                                                                                                           |
| CS-26 | Cliente en una campaña lanzada que mide hasta el 2027-01-15; otra se lanza el 2027-01-10                                                      | Queda fuera de la segunda                                                                                                                                         |

**Medición**

| N.º   | Caso                                                           | Resultado                                               |
| ----- | -------------------------------------------------------------- | ------------------------------------------------------- |
| CS-27 | Objetivo 108 (27 volvieron), control 12 (2 volvieron)          | Objetivo 25.0 %, control 16.7 %, diferencia +8.3 puntos |
| CS-28 | Compra el último día de la ventana / el día siguiente          | Cuenta / no cuenta                                      |
| CS-29 | Volvió solo con una compra devuelta por completo               | No volvió (regla 3)                                     |
| CS-30 | Campaña cerrada; luego una devolución de un cliente que volvió | El resultado guardado no cambia                         |

### 13.14 Preguntas para Andrés

**SG-P1. ¿La vendedora de tienda recibe tareas?** El roadmap dice «tareas por vendedora». Hoy la vendedora no ve teléfonos. **Propuesta:** sí, solo sus tareas abiertas, con el botón de WhatsApp (que lleva el teléfono) y sin lista ni totales. Alternativa: solo encargada y `ventas_online`.

**SG-P2. Puntos de regalo.** **Propuesta:** se abonan al lanzar, solo a inscritos, disponibles al instante, tope 500 puntos (S/ 10) por cliente y campaña, y solo `admin` lanza con puntos. Alternativa: «el doble de puntos en la próxima compra» (más complejo y difícil de medir).

**SG-P3. Grupo de control.** Ejemplo: de 120 clientes en riesgo, 12 no reciben nada; si vuelve el 25 % de los contactados y el 17 % de los que no, la campaña sumó unos 8 puntos. **Propuesta:** 10 % al azar con 50 o más clientes. Sin control no se sabe si la campaña sirvió.

**SG-P4. Ventana de medición.** **Propuesta:** 30 días desde el lanzamiento, editable por campaña (de 7 a 90).

**SG-P5. Brevo.** **Propuesta:** no en la 8.3 (sección 13.8); se reevalúa con la web en producción y 500 o más correos con consentimiento.

**SG-P6. Reparto automático.** **Propuesta:** regla S8 (canal de mensaje → `ventas_online`; si no, su tienda principal; la persona con menos pendientes).

### 13.15 Revisión

**Decisiones de Andrés, 2026-12-16** («Ok a todo» a las propuestas SG-P1 a SG-P6, con las reglas S1 a S30 y los casos CS-01 a CS-30):

1. **SG-P1:** la vendedora de tienda recibe tareas; ve solo las suyas abiertas, con el botón de WhatsApp, sin lista ni totales.
2. **SG-P2:** puntos de regalo al lanzar, solo a inscritos, disponibles al instante, tope 500 por cliente y campaña; solo `admin` lanza con puntos.
3. **SG-P3:** grupo de control del 10 % al azar con 50 o más clientes.
4. **SG-P4:** ventana de medición de 30 días desde el lanzamiento, editable por campaña de 7 a 90.
5. **SG-P5:** Brevo no entra en la 8.3; se reevalúa con la web en producción y 500 o más correos con consentimiento.
6. **SG-P6:** reparto automático de la regla S8.
7. **2026-12-25:** los puntos de regalo duran al menos 30 días («Sí, 30 días»). Sin esto, el regalo a un dormido con más de 365 días sin comprar vencía esa misma noche. Detalle y casos PT-50 a PT-56 en `puntos.md`, reglas 25-A y 25-B.

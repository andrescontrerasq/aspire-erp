# Módulo: compras del cliente desde la web («Mis compras», W8)

**Estado:** aprobada por Andrés el 2026-12-13 (sección 8).
**Roadmap:** `roadmap-maestro.md` §6.6, entrega 6.3; `roadmap-tienda.md` W8 («Prueba de que nadie ve compras ajenas»). **Revisión manual: sí** (datos personales y frontera con la tienda).
**Relacionadas:** `tienda.md` 6 (código al contacto anterior al cambio web) y 7 (nada de costos), `clientes.md` regla 22 (historial de contacto), `correo.md` (cola y adaptadores), ADR 0019.

## 1. Qué hace y qué decisión ayuda a tomar

Una clienta con cuenta en la web ve en «Mis compras» todo lo que compró con su documento: en las tiendas físicas, por chat y en la web. Para verlo prueba que es ella con un código que el ERP envía al correo que **la ficha ya tenía en el ERP**, no a uno que llegó por la web (cualquiera puede escribir un DNI ajeno).

- **Registra:** el vínculo verificado entre la cuenta de la web y la ficha del cliente, y cada código pedido y usado.
- **Decisión que ayuda a tomar:** cuántos clientes de tienda se vinculan a la web (omnicanalidad) y cuántos intentos fallidos hay (señal de abuso). Es la base de los puntos (W9, ola 7).

## 2. Flujo

1. En la web, la clienta (ya con cuenta) pide «Ver mis compras de tienda» y escribe su tipo y número de documento.
2. La tienda llama `POST /v1/clientes/verificacion` con `cliente_web_id`, tipo y número de documento.
3. El ERP busca la ficha y su **correo verificable** (regla 3). Si lo hay, encola un correo con un código de 6 dígitos y responde `{ enviado: true, correo: "a****@gmail.com" }`. Si no hay ficha o no tiene correo verificable, responde **lo mismo en forma** `{ enviado: false }` sin decir cuál de los dos pasó, para no revelar quién es cliente (pregunta M4).
4. La clienta escribe el código; la tienda llama `POST /v1/clientes/verificacion/confirmar` con `cliente_web_id` y el código. Si es correcto, el ERP **vincula** la cuenta con la ficha.
5. Desde entonces, la tienda llama `GET /v1/clientes/{cliente_web_id}/compras?cursor=` y muestra la lista. Sin vínculo responde 404.

## 3. Reglas (propuestas)

1. **Solo por la API de la tienda** (`apps/api`, token de servicio, rol `aspire_api` con funciones `SECURITY DEFINER` como en la 0041). El ERP no tiene pantalla nueva salvo lo de la regla 9.
2. **Código:** 6 dígitos al azar (`crypto`), vence a los **10 minutos**, sirve **una vez**, **5 intentos** por código. Se guarda solo su hash. Un código nuevo anula el anterior de esa cuenta.
3. **Correo verificable = el correo actual de la ficha, si su último cambio vino del ERP** (historial con origen `erp`, o la ficha se creó en caja, chat o el ERP con ese correo). Si el último cambio del correo vino de la web, se usa el **valor anterior** de origen `erp`; si no lo hay, no se puede verificar por la web (regla 8). Así se cumple `tienda.md` 6.
4. **Solo correo** (no SMS ni WhatsApp): es el único canal que el ERP ya envía (pregunta M1).
5. **Límites:** 3 códigos por documento por hora y 10 por cuenta web por día; además el límite por IP de la API. Al pasarse: `429` con el mismo mensaje para todos.
6. **Vínculo:** una ficha tiene **una** cuenta web vinculada y una cuenta web, **una** ficha. Si otra cuenta verifica la misma ficha, el vínculo **pasa a la nueva** (probó tener el correo) y la anterior deja de ver (pregunta M3). Queda en la auditoría.
7. **Qué se devuelve** (pregunta M2), con esquemas `.strict()` de `packages/contratos` y sin costo, margen, almacén, proveedor ni quién vendió (`tienda.md` 7):
   - Por compra: fecha, canal (`tienda`, `chat`, `web`), nombre del local, comprobante (tipo, serie y número), total, estado (`emitido`, `anulado`) y número de pedido si lo hay.
   - Por línea: producto, talla, color, cantidad, precio unitario con IGV, descuento y total de la línea.
   - Notas de crédito de esa venta: serie y número, fecha, monto y líneas devueltas.
   - **Todo el historial**, de la más reciente a la más antigua, 20 por página.
   - Ventas a `VARIOS` (sin documento) nunca aparecen: no son de nadie.
8. **Sin correo verificable:** la web muestra «Acércate a una tienda con tu DNI para registrar tu correo». En la caja o la ficha, quien tiene `clientes.editar` registra el correo (origen `erp`) y la clienta ya puede verificarse.
9. **Desvincular:** la cuenta web puede desvincularse (`DELETE /v1/clientes/{cliente_web_id}/vinculo`). En el ERP, la ficha del cliente muestra «Vinculada a la web desde …» a quien tiene `clientes.ver_contacto`, y `admin` puede quitar el vínculo.
10. **Logs:** nunca el documento completo, el correo ni el código (`core/errores/registro.ts`).

## 4. Modelo de datos (pide migración; pregunta M5)

```
cliente_vinculo_web            -- una fila viva por ficha y por cuenta
  id uuid PK, cliente_id FK UNIQUE, cliente_web_id uuid UNIQUE,
  vinculado_en timestamptz, desvinculado_en timestamptz NULL
cliente_codigo_web             -- solo se inserta y se marca usado o vencido
  id uuid PK, cliente_id FK, cliente_web_id uuid, codigo_hash text,
  correo_enmascarado text, vence_en, intentos int, usado_en NULL, created_at
```

El correo sale por la cola de `correo.md` (tipo nuevo `codigo_verificacion`). Como el cuerpo no se guarda, el código viaja **cifrado** en la fila del correo y el worker lo borra al enviarlo. `cliente.cliente_web_id` (de la 0040) no cambia: sigue diciendo con qué cuenta se creó la ficha.

## 5. Casos de prueba

| N.º   | Caso                                                                                                    | Resultado                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| MC-01 | DNI con ficha creada en caja con correo `ana@x.pe`                                                      | Correo encolado a `ana@x.pe`; respuesta `a**@x.pe`                                               |
| MC-02 | Misma ficha, pero el correo se cambió desde la web a `otro@y.pe`                                        | El código va a `ana@x.pe` (anterior de origen `erp`)                                             |
| MC-03 | Ficha creada por la web, sin cambios en el ERP                                                          | `enviado: false`                                                                                 |
| MC-04 | DNI que no es cliente                                                                                   | `enviado: false`, misma forma y tiempo parecido que MC-03                                        |
| MC-05 | Código correcto                                                                                         | Vínculo creado; `GET …/compras` responde                                                         |
| MC-06 | Código incorrecto 5 veces                                                                               | Código anulado; hay que pedir otro                                                               |
| MC-07 | Código de hace 11 minutos                                                                               | Rechazado (vencido)                                                                              |
| MC-08 | Código ya usado                                                                                         | Rechazado                                                                                        |
| MC-09 | 4.º código del mismo DNI en una hora                                                                    | `429`                                                                                            |
| MC-10 | Cuenta B verifica la ficha vinculada a la cuenta A                                                      | Vínculo pasa a B; A recibe 404 en `…/compras`                                                    |
| MC-11 | Cuenta sin vínculo pide `…/compras`                                                                     | 404                                                                                              |
| MC-12 | **Nadie ve compras ajenas:** cuenta A vinculada a la ficha 1 pide compras; existen ventas de la ficha 2 | Solo ventas de la ficha 1                                                                        |
| MC-13 | Venta en tienda con 2 líneas y una nota de crédito parcial                                              | La compra lista las 2 líneas y la nota con su línea devuelta                                     |
| MC-14 | Ninguna respuesta                                                                                       | Ninguna clave con `costo`, `margen`, `almacen`, `proveedor`, `vendedor` (prueba de los esquemas) |
| MC-15 | Venta anulada                                                                                           | Aparece con estado `anulado`                                                                     |
| MC-16 | Logs de las tres rutas                                                                                  | Sin documento completo, correo ni código                                                         |
| MC-17 | `aspire_api` lee `venta` directo                                                                        | Sin permiso: solo por las funciones de la migración                                              |

## 6. Preguntas para Andrés

- **M1. ¿Solo por correo?** Propuesta: sí. Ejemplo: una señora que compró en la Tienda 1 y dio su correo en caja recibe el código ahí. Si no dio correo, debe ir a la tienda a registrarlo. SMS o WhatsApp costarían un proveedor más.
- **M2. ¿Qué ve?** Propuesta: todo el historial, con productos, tallas, precio pagado y devoluciones. Ejemplo: «12/03/2026 · Tienda 1 · B001-000245 · Zapatilla running talla 40 · S/ 289.90 · devuelta el 15/03». ¿O solo el último año?
- **M3. Si otra cuenta verifica el mismo DNI**, ¿el vínculo pasa a la nueva? Propuesta: sí, porque demostró tener el correo. Ejemplo: la hija abrió una cuenta con el DNI de la mamá y luego la mamá crea la suya: la mamá verifica y la hija deja de ver.
- **M4. ¿La web dice «no eres cliente»?** Propuesta: no. Ejemplo: alguien prueba DNIs de famosos; la respuesta es igual exista o no la ficha («Si tienes compras con nosotros y un correo registrado, te enviamos un código»).
- **M5. Migración.** El roadmap decía «sin migración salvo que el código lo pida»: lo pide (código y vínculo). Propuesta: **0044** para esto, y la fila corre una posición (puntos pasa a 0045, fusión de clientes a 0046, y así).

## 7. Entregas

- **6.3a** (Opus): reglas puras (correo verificable, enmascarado, límites, armado de la respuesta) con TDD sobre la sección 5; migración 0044 con sus funciones `SECURITY DEFINER`; servicios e integración.
- **6.3b** (Opus): rutas de `apps/api`, esquemas en `packages/contratos`, correo `codigo_verificacion` y la marca «Vinculada a la web» en la ficha. Aspire-Shop luego corre `pnpm contrato:sincronizar`.

## 8. Revisión

Respuesta de Andrés (2026-12-13): aprobó la spec y los casos MC-01 a MC-17 tal cual, con las propuestas de la sección 6:

- M1: código **solo por correo**.
- M2: **todo el historial**, con productos, tallas, precio pagado y devoluciones.
- M3: si otra cuenta verifica la misma ficha, **el vínculo pasa a la nueva**.
- M4: la respuesta **no dice** si el documento es cliente.
- M5: migración **0044** para el código y el vínculo; la fila corre una posición (puntos 0045, fusión 0046, retirar `aprobacion_id` 0047, seguimiento del CRM 0048, contabilidad 0049+).

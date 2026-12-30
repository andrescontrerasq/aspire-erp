# 0003. Bloqueo por usuario y límite por IP

**Estado:** Aceptada (2026-11-12) · **Módulo:** acceso

## Contexto

Hay que frenar a quien intenta adivinar contraseñas sin dejar sin acceso a una tienda. Todas las cajas de una tienda salen a internet con **la misma IP pública**.

La primera versión del límite por IP contaba todos los intentos y bloqueaba al llegar a 5, incluso a quien escribía bien su contraseña. Bastaban 5 errores de cualquiera para dejar la tienda sin poder entrar 15 minutos. Se detectó en las pruebas e2e y se corrigió.

## Decisión

- **Por usuario (en la base):** 5 fallos **seguidos** bloquean ese usuario 15 minutos. Un ingreso correcto reinicia la cuenta. Columnas `intentos_fallidos` y `bloqueado_hasta`; reglas puras en `core` (`registrarFallo`, `estaBloqueado`).
- **Por IP (en memoria del servidor):** solo cuentan los **fallos**; 20 en 15 minutos bloquean esa IP. Los aciertos no suman ni borran fallos (si borraran, una cuenta válida serviría para "limpiar" la IP). `crearLimitador` en `core`.
- Sin IP conocida no se limita por IP; el bloqueo por usuario sigue activo. En producción Caddy envía la IP en `x-forwarded-for`.
- El mensaje de error nunca dice si el usuario existe; cada fallo queda en la auditoría con su motivo.
- **Agregado el 2026-12-30:** tampoco lo dicen el bloqueo ni el tiempo de respuesta. Lo que se escribe y no es una cuenta que pueda entrar (no existe, inactiva o vencida) se bloquea con la misma regla de 5 fallos, en memoria del servidor (`crearIntentosSinCuenta`, hasta 10 000 identificadores), y gasta un hash de contraseña antes de responder (`revisarIngreso`).

## Alternativas descartadas

- **Límite por IP igual al de usuario (5):** bloquea tiendas enteras.
- **Rate limit de Better Auth:** solo aplica a sus rutas HTTP, que no publicamos (ADR 0001).
- **Límite por IP en la base o en Redis:** innecesario con un solo servidor; si algún día hay varios, se mueve a la base.

## Consecuencias

- Al reiniciar el servidor se pierde el conteo por IP (aceptable: el bloqueo por usuario persiste).
- En desarrollo Next también envía la IP (`::1`), así que todas las pruebas e2e comparten IP; por eso el límite cuenta solo fallos.

## PIN de aprobación por caja (2026-12-13)

**Estado:** Aceptada (aprobada por Andrés el 2026-12-13) · reemplaza, para el PIN, el bloqueo por usuario.

**Contexto.** El PIN de aprobación usaba la misma regla que el ingreso: 5 errados seguidos bloqueaban el PIN de esa persona 15 minutos en todo lado (columnas `pin_intentos_fallidos` y `pin_bloqueado_hasta` de `usuario`). Quien está en una caja elige a la aprobadora de una lista y escribe PIN: una vendedora podía dejar a la encargada sin poder aprobar en toda la tienda con 5 intentos.

**Decisión.**

- El contador del PIN es **por aprobador y por caja**: tabla `erp.pin_intento` (migración 0045), una fila por par `(aprobador_id, caja_id)` con `UNIQUE NULLS NOT DISTINCT`. La caja es la del equipo vinculado desde donde se pide.
- El PIN pedido **fuera de una caja** («Quitar 2FA» en la ficha de un usuario, en la sesión del propio admin) usa la fila con `caja_id` nula: es el ámbito más estrecho que existe ahí.
- La regla pura no cambia (`intentarPin`: 5 fallos, 15 minutos, el correcto no entra mientras dura). El servicio bloquea la fila con `FOR UPDATE` en su propia transacción (la crea si no existe, con `ON CONFLICT DO NOTHING`), igual que antes.
- Cada bloqueo guarda en la fila cuándo (`bloqueado_en`), quién lo pidió (`bloqueo_solicitado_por`) y la tienda (`local_id`), y deja `aviso_visto_en` en nulo: es el aviso del encabezado del admin y de la encargada de esa tienda, hasta que alguien lo marca como visto. Un índice parcial lee solo los no vistos. Además, una fila `bloquear` en la auditoría.
- Definir o borrar el PIN reinicia los contadores de todas sus filas.

**Alternativas descartadas.**

- **Por equipo vinculado:** una caja puede tener más de un equipo; contar por caja es lo que se aprobó y cuesta lo mismo.
- **Seguir con las columnas de `usuario` y un JSON por caja:** sin `FOR UPDATE` por caja y sin índice para el aviso.
- **Solo el aviso, sin cambiar el ámbito:** la encargada seguía bloqueada en toda la tienda.

**Consecuencias.**

- Quien quiera adivinar un PIN puede probar 5 veces por caja (con 2 cajas por tienda, 10 en vez de 5) antes de que alguien vea el aviso. Con 6 dígitos sigue siendo improbable, y el aviso lo hace visible.
- `pin_intentos_fallidos` y `pin_bloqueado_hasta` de `usuario` quedan sin uso. Borrarlas es destructivo: se hará en una migración aparte (pendiente en `docs/roadmap-maestro.md`).

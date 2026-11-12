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

## Alternativas descartadas
- **Límite por IP igual al de usuario (5):** bloquea tiendas enteras.
- **Rate limit de Better Auth:** solo aplica a sus rutas HTTP, que no publicamos (ADR 0001).
- **Límite por IP en la base o en Redis:** innecesario con un solo servidor; si algún día hay varios, se mueve a la base.

## Consecuencias
- Al reiniciar el servidor se pierde el conteo por IP (aceptable: el bloqueo por usuario persiste).
- En desarrollo Next también envía la IP (`::1`), así que todas las pruebas e2e comparten IP; por eso el límite cuenta solo fallos.

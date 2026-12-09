# Reglas de pruebas

## TDD donde hay dinero, stock o contabilidad
En `packages/core`, para cálculo de IGV, escalas de precio, descuentos, cupones, puntos, kardex, costo promedio, arqueo de caja y asientos:
1. **La aprobación es una vez por módulo** (ADR 0020): Andrés aprueba la spec del módulo con sus **casos de prueba escritos** (entradas y resultado esperado). Esos casos son la especificación del negocio.
2. Escribe primero las pruebas, una por caso aprobado, y comprueba que fallan.
3. Implementa el código mínimo que las pasa.
4. Refactoriza con las pruebas en verde.
5. Si al implementar aparece un caso de dinero, stock o contabilidad que la spec no cubre, **para**: agrégalo a la spec y pide la aprobación de ese caso antes de seguir.

En pantallas no se exige TDD estricto.

## Casos que siempre se cubren
- IGV con redondeo: totales que no dividen exacto; suma de líneas frente a total del comprobante.
- Escalas por volumen en el límite (por ejemplo 5, 6, 11 y 12 unidades).
- Descuento en el tope exacto y un céntimo por encima.
- Devolución parcial y devolución total con nota de crédito.
- Transferencia con faltante en la recepción.
- Costo promedio tras varios ingresos a distinto costo y salidas intercaladas.
- Arqueo con diferencia por cada medio de pago.
- Stock insuficiente y dos ventas simultáneas del último SKU.

## Diseño que facilita probar
- Funciones de dominio puras (sin base de datos ni HTTP) siempre que sea posible; la persistencia va en una capa aparte.
- Errores de negocio con tipos propios y mensajes claros. Nunca tragar excepciones.

## Extremo a extremo
Playwright en los flujos críticos del POS: venta, devolución, apertura y cierre de caja.

## Honestidad en resultados
- No desactives, saltes ni debilites una prueba para que pase. Si una prueba falla y no sabes por qué, repórtalo.
- No des una tarea por terminada sin haber ejecutado las pruebas; si no pudiste ejecutarlas, dilo.

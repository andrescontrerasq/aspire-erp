# Módulo: ficha de trabajador y asistencia por turno

**Estado:** **aprobada por Andrés el 2026-12-17** (casos AS-01 a AS-30 y las recomendaciones AS-P1 a AS-P12, sección 11). Las preguntas marcadas «contador» tocan la planilla o la ley laboral: se programan con la recomendación y se confirman con el contador (reunión L2, `roadmap-maestro.md`) antes de usar el registro como prueba ante SUNAFIL.
**Roadmap:** `roadmap-maestro.md`, sección 6.10, entrega 10.2 (segunda de la ola 10). Migración **0055**.
**Relacionadas:** `negocio.md` (las vendedoras trabajan por turnos; las temporales tienen usuario solo mientras dura su contrato), `organizacion.md` (la planilla la lleva el contador fuera del ERP; planilla completa es Fase 3), `acceso.md` (usuarios, `vigente_hasta`, datos personales), `pos.md` sección 3 (equipo de caja vinculado), `analisis.md`.

## 1. Qué registra y qué decisión ayuda a tomar

**Registra:** quién trabaja en la empresa (datos laborales mínimos), qué horario tiene en qué tienda, y a qué hora entró y salió cada día, marcado en el equipo de caja de la tienda.

**Ayuda a decidir:**

- **Cuántas personas poner en cada tienda y franja horaria:** ventas por hora-persona por tienda, día y hora (sección 8). Hoy se decide a ojo.
- **Puntualidad y faltas** por persona y tienda, con datos y no con recuerdos.
- **Lo que el contador necesita para la planilla:** horas, tardanzas, faltas, horas extra y feriados trabajados del mes, en un Excel (sin que el ERP calcule sueldos).
- **Comisiones (10.3):** saber quién estaba trabajando cuando se vendió.

**Obligación legal que también cubre:** el empleador debe llevar un registro de control de asistencia con la hora de entrada y salida, que puede ser electrónico, que el trabajador puede consultar y que se conserva cinco años ([D. S. 004-2006-TR](https://lpderecho.pe/disposiciones-registro-control-asistencia-salida-regimen-laboral-privada-decreto-supremo-004-2006-tr/)). El ERP lo lleva y no permite borrar marcas (sección 5). Que este registro reemplace al que se use hoy lo confirma el contador (AS-P1).

## 2. Alcance

**Entra (10.2):**

- Ficha de trabajador, con o sin usuario del ERP.
- Horario semanal por trabajador y tienda, con cambios por día (descanso, cambio de turno, vacaciones, licencia).
- Marcación de entrada y salida en el equipo de caja vinculado de la tienda.
- Corrección de marcas por la encargada o el admin, con motivo y sin borrar la original.
- Resumen diario y mensual por trabajador (horas, tardanzas, faltas, horas extra, feriados), «Mi asistencia» para cada trabajador y Excel para el contador.
- Análisis → Personal: ventas por hora-persona.

**No entra:**

- Cálculo de sueldos, gratificaciones, CTS, descuentos, boletas de pago ni el PLAME: los hace el contador (planilla completa es Fase 3).
- Marcación con huella, rostro o foto (datos biométricos; AS-P4).
- Marcación desde el celular o desde fuera de la tienda.
- Marcar el refrigerio (AS-P6).
- Comisiones (10.3, con su spec).

## 3. Entregas propuestas

| Entrega   | Qué                                                                                                                         | Modelo               | Migración |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| **10.2a** | Esta spec                                                                                                                   | Opus                 | —         |
| **10.2b** | Reglas puras en `core/personal/` (horas, tardanza, falta, extra, cruce con horario) con TDD sobre AS-01 a AS-30, y permisos | Opus                 | —         |
| **10.2c** | Migración **0055**: ficha, horarios, marcas, correcciones, feriados; servicios                                              | Opus                 | 0055      |
| **10.2d** | Pantallas: «Marcar asistencia» en la caja, fichas, horarios, asistencia del día y del mes, «Mi asistencia», Excel; e2e      | Sonnet (revisa Opus) | —         |
| **10.2e** | Análisis → Personal (ventas por hora-persona)                                                                               | Sonnet (revisa Opus) | —         |

## 4. Ficha de trabajador

- **Trabajador** es una persona que trabaja en la empresa. **Puede tener usuario del ERP o no** (por ejemplo, un apoyo de almacén que solo marca). Un usuario tiene como máximo una ficha; una ficha, como máximo un usuario.
- **Datos (lo mínimo, Ley 29733; AS-P2):**
  - Nombres y apellidos; tipo y número de documento (DNI o carné de extranjería), único.
  - Teléfono y un contacto de emergencia (nombre y teléfono).
  - Cargo (texto corto: «Vendedora», «Encargada de tienda», «Almacén»), tienda base y tipo de vínculo: `planilla`, `temporal` (plazo fijo, por campaña), `practicas` o `honorarios` (recibo por honorarios: no marca asistencia, AS-P8).
  - Fecha de ingreso y, al terminar, fecha de cese con motivo corto. Jornada pactada en horas por semana (por defecto 48; tiempo parcial menos).
  - **No se guardan:** dirección, fecha de nacimiento, estado civil, cuenta bancaria, datos de salud ni sueldo (AS-P3). Los lleva el contador en su sistema de planilla.
- **Cese:** con fecha de cese, el trabajador ya no puede marcar desde el día siguiente y su usuario (si tiene) se desactiva ese mismo día (mismo efecto que `vigente_hasta`, `acceso.md` sección 3). La ficha no se borra: se conserva con su asistencia (5 años).
- **Reingreso:** se reabre la misma ficha con nueva fecha de ingreso; el periodo anterior queda en su historial.
- Quién ve qué (sección 9): el número de documento, el teléfono y el contacto de emergencia los ven solo `admin` y `contador`; la encargada ve nombre, cargo, horario y asistencia de su tienda.

## 5. Horario y marcación

### 5.1 Horario

- **Horario semanal** por trabajador: para cada día de la semana, tienda, hora de entrada, hora de salida y minutos de refrigerio (por defecto 45 si el turno pasa de 6 horas; 0 si no). O «descanso». Vale desde una fecha; un cambio de horario crea uno nuevo desde otra fecha (el anterior se conserva para los meses pasados).
- **Cambios de un día** (excepción): descanso, cambio de turno (otra hora u otra tienda), **vacaciones**, **licencia** (con goce o sin goce; para un descanso médico solo se anota «licencia por salud», sin diagnóstico ni certificado: AS-P2) o **feriado no laborable** para ese trabajador.
- No hay turnos que crucen la medianoche (las tiendas cierran antes): un horario con salida antes de la entrada se rechaza (`HORARIO_INVALIDO`).
- **Feriados:** el admin mantiene la lista de feriados nacionales del año (fecha y nombre). Un feriado no cambia el horario (la tienda abre); el resumen marca las horas trabajadas en feriado para el contador (AS-P9).

### 5.2 Marcación

- **Dónde:** solo en un **equipo de caja vinculado** (`pos.md` sección 3; la cookie del equipo dice la tienda). Así no se marca desde la casa ni desde un celular. Con la caja cerrada también se marca (no hace falta turno abierto).
- **Cómo (AS-P5):** pantalla «Marcar asistencia» en la caja: el trabajador escribe su **usuario y contraseña** del ERP. Quien no tiene usuario marca con su **número de documento y un PIN de asistencia** de 6 dígitos (con hash, como el PIN de aprobación), que le da el admin y que cambia en su primera marca. Marcar **no abre sesión** en el ERP ni cierra la de quien está en la caja.
- **Qué marca:** el sistema decide entrada o salida: si no tiene una entrada abierta ese día, es **entrada**; si la tiene, es **salida**. Antes de guardar muestra «Entrada 8:57 en TDA1, ¿confirmar?» (así no se marca de más por error).
- **Bloqueos:** 5 errores seguidos de usuario o PIN bloquean marcar a esa persona 15 minutos (como el login). Una segunda marca a menos de **2 minutos** de la anterior se rechaza (`MARCA_REPETIDA`): es el doble clic.
- **Hora:** la del servidor (Lima), nunca la del equipo.
- **Inmutable:** una marca no se edita ni se borra. Guarda trabajador, tienda, equipo de caja, tipo, hora del servidor y quién marcó.
- **Varias entradas en el día:** se permite (salió y volvió, turno partido). Cada par entrada–salida suma horas.
- **Tienda distinta a la del horario:** se acepta (apoyo en la otra tienda) y el resumen la muestra como «en TDA2 (horario TDA1)».
- **Sin horario ese día:** se acepta y cuenta como día extra (aviso a la encargada).

### 5.3 Correcciones

- Si alguien olvidó marcar o marcó mal, la **encargada de su tienda o el admin** agrega una **corrección**: tipo (entrada o salida), hora y motivo obligatorio. O **anula** una marca con motivo. La marca original queda visible y tachada; la corrección dice quién la hizo y cuándo (auditoría).
- **Nadie corrige su propia asistencia** (separación de funciones, `acceso.md` sección 4). La de una encargada la corrige el admin.
- Las correcciones se hacen hasta el **día 5 del mes siguiente** (AS-P10); después el mes queda cerrado para el contador y solo el admin corrige, con motivo.

## 6. Cálculo del día (funciones puras, con TDD)

Para cada trabajador y día (calendario de Lima):

- **Programado:** el horario vigente ese día con sus excepciones. Minutos programados = salida − entrada − refrigerio.
- **Trabajado:** suma de pares entrada–salida (marcas no anuladas + correcciones), menos el refrigerio programado si se trabajó más de 6 horas en el día (AS-P6).
- **Tardanza:** minutos entre la entrada programada y la primera entrada, si pasan la **tolerancia de 10 minutos** (AS-P7). A las 10:10:00 (entrada 10:00) no es tardanza; a las 10:10:01 sí, y cuenta 11 minutos: desde la hora de entrada, no desde el fin de la tolerancia, redondeado hacia arriba al minuto.
- **Salida anticipada:** minutos entre la última salida y la salida programada, si es antes.
- **Falta:** día con horario (no descanso, vacaciones, licencia ni feriado no laborable) **sin ninguna entrada**. Se cuenta cuando el día ya terminó.
- **Sin salida:** día con una entrada sin salida al terminar el día. No suma horas de ese tramo hasta que se corrija; sale en la bandeja de la encargada al día siguiente.
- **Horas extra:** minutos trabajados por encima de los programados del día, solo si pasan **30 minutos** (AS-P11). Informativo para el contador: el ERP no decide si se pagan (el sobretiempo es voluntario y se paga solo si se autorizó; [TUO D. S. 007-2002-TR](https://lpderecho.pe/tuo-ley-jornada-trabajo-horario-trabajo-sobretiempo-decreto-supremo-007-2002-tr)). La encargada marca «autorizado» o no.
- **Feriado trabajado:** minutos trabajados en un día de la lista de feriados.
- **Resumen del mes:** días programados, días trabajados, faltas, minutos de tardanza (y cuántas), salidas anticipadas, horas trabajadas, horas extra autorizadas y no autorizadas, horas en feriado, vacaciones y licencias.

## 7. Casos de prueba (los aprueba Andrés)

**Datos de los casos.** Ana, vendedora de TDA1, horario de lunes a sábado 10:00–19:00 con 60 minutos de refrigerio (8 horas programadas); domingo descanso. Tolerancia 10 minutos. Lunes 2026-12-14.

### 7.1 Marcación

| #     | Caso                                                       | Resultado esperado                                                                 |
| ----- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| AS-01 | Ana marca a las 9:55 en el equipo de TDA1                  | Entrada 9:55, tienda TDA1                                                          |
| AS-02 | Ana marca de nuevo a las 9:56                              | `MARCA_REPETIDA` (menos de 2 minutos)                                              |
| AS-03 | Ana marca a las 19:05                                      | Salida 19:05 (tenía una entrada abierta)                                           |
| AS-04 | Ana intenta marcar desde un navegador sin equipo vinculado | `EQUIPO_NO_VINCULADO`; no se guarda                                                |
| AS-05 | Ana escribe mal su contraseña 5 veces                      | Bloqueada para marcar 15 minutos; la sexta, aunque sea correcta, `MARCA_BLOQUEADA` |
| AS-06 | Trabajador sin usuario marca con DNI y PIN correcto        | Entrada guardada; marcar no abre sesión                                            |
| AS-07 | Ana cesada el 2026-12-13 marca el 14                       | `TRABAJADOR_CESADO`                                                                |
| AS-08 | Trabajador con vínculo `honorarios` marca                  | `NO_MARCA_ASISTENCIA`                                                              |
| AS-09 | Ana marca en TDA2 (su horario es TDA1)                     | Se acepta; el día dice «en TDA2 (horario TDA1)»                                    |
| AS-10 | La hora del equipo está adelantada 20 minutos              | Se guarda la hora del servidor                                                     |

### 7.2 Cálculo del día

| #     | Caso                                                     | Resultado esperado                                                                              |
| ----- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| AS-11 | Entrada 9:55, salida 19:05                               | Trabajado 8 h 10 min (9 h 10 min − 60 de refrigerio); sin tardanza; sin extra (10 min < 30)     |
| AS-12 | Entrada 10:10:00                                         | Sin tardanza (en el límite de la tolerancia)                                                    |
| AS-13 | Entrada 10:10:30                                         | Tardanza de 11 minutos                                                                          |
| AS-14 | Entrada 10:25                                            | Tardanza de 25 minutos                                                                          |
| AS-15 | Entrada 10:00, salida 18:30                              | Salida anticipada 30 minutos; trabajado 7 h 30 min                                              |
| AS-16 | Entrada 10:00, salida 13:00, entrada 14:00, salida 19:00 | Trabajado 8 h (dos tramos; con dos tramos no se descuenta refrigerio: ya está la pausa marcada) |
| AS-17 | Entrada 10:00, salida 19:45                              | Extra 45 minutos (pasa de 30), «por autorizar»                                                  |
| AS-18 | Entrada 10:00, salida 19:25                              | Extra 0 (25 minutos no pasa de 30); trabajado 8 h 25 min                                        |
| AS-19 | Sin ninguna marca el lunes                               | Falta (al terminar el día)                                                                      |
| AS-20 | Sin marcas el domingo (descanso)                         | No es falta                                                                                     |
| AS-21 | Sin marcas con vacaciones registradas ese día            | Vacaciones, no falta                                                                            |
| AS-22 | Entrada 10:00 y sin salida                               | «Sin salida»: 0 horas hasta corregir; aparece en la bandeja del día siguiente                   |
| AS-23 | Turno de 5 horas (10:00–15:00) sin refrigerio programado | Trabajado 5 h; no se descuenta refrigerio                                                       |
| AS-24 | Trabaja 8 h el 25 de diciembre (feriado)                 | 8 h en feriado en el resumen                                                                    |
| AS-25 | Marca un domingo sin horario                             | Día extra: horas trabajadas y todas como extra «por autorizar»                                  |

### 7.3 Correcciones y permisos

| #     | Caso                                                                           | Resultado esperado                                                                          |
| ----- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| AS-26 | La encargada de TDA1 agrega la salida 19:00 a AS-22 con motivo «olvidó marcar» | Trabajado 8 h; la corrección guarda quién y cuándo; no se borra nada                        |
| AS-27 | La encargada corrige su propia asistencia                                      | `NO_SE_CORRIGE_LA_PROPIA`                                                                   |
| AS-28 | La encargada de TDA1 corrige a una vendedora de TDA2                           | `ErrorNoAutorizado`                                                                         |
| AS-29 | La encargada corrige diciembre el 6 de enero                                   | `MES_CERRADO` (solo el admin, con motivo)                                                   |
| AS-30 | La encargada abre la ficha de Ana                                              | Ve nombre, cargo, horario y asistencia; no ve documento, teléfono ni contacto de emergencia |

## 8. Lecturas

- **Asistencia del día** (por tienda): quién debía venir, quién marcó y a qué hora, tardanzas, faltas y «sin salida» pendientes. Para la encargada, cada mañana.
- **Asistencia del mes** (por trabajador): el resumen de la sección 6, con el detalle por día. **Excel para el contador** con una fila por trabajador y una hoja con el detalle diario.
- **Mi asistencia:** cada trabajador con usuario ve sus marcas, correcciones y su resumen del mes (derecho a consultar su registro).
- **Análisis → Personal** (10.2e): por tienda, día de la semana y franja de una hora: **ventas (sin IGV) por hora-persona** = venta de la franja ÷ personas presentes (según marcas) en esa franja. Muestra las franjas con más venta por persona (falta gente) y con menos (sobra gente). Por persona: horas trabajadas, venta atendida y venta por hora (base para comisiones). Lo ven `admin` y `gerente`.

## 9. Permisos (revisión manual)

| Acción                                                                        | Quién                                                                                          |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `personal.fichas` (crear y editar fichas, cese, PIN de asistencia, feriados)  | admin                                                                                          |
| `personal.datos_personales` (ver documento, teléfono, contacto de emergencia) | admin, contador                                                                                |
| `personal.horarios` (horarios y cambios de un día)                            | encargada (su tienda); admin                                                                   |
| `personal.corregir` (corregir y anular marcas, autorizar extra)               | encargada (su tienda, no la propia); admin                                                     |
| `personal.asistencia` (ver asistencia y resúmenes, Excel)                     | encargada (su tienda); admin, contador, gerente (todas)                                        |
| `personal.analisis` (Análisis → Personal)                                     | admin, gerente                                                                                 |
| Marcar                                                                        | cualquier trabajador activo que marca asistencia, en un equipo vinculado, con sus credenciales |
| Mi asistencia                                                                 | cada usuario, solo la suya                                                                     |

`operaciones`, `compras`, `vendedora` y `ventas_online` no ven la asistencia de otros.

## 10. Decisiones para Andrés (recomendación primero)

| #                    | Pregunta                                             | Recomendación                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **AS-P1** (contador) | ¿Este registro es el registro de asistencia oficial? | **Sí**, desde que el contador lo confirme: cumple entrada, salida, consulta del trabajador y conservación de 5 años. Hasta entonces convive con el que usen hoy.                                                                                                                                                                                                               |
| **AS-P2**            | ¿Qué datos del trabajador se guardan?                | **Solo los de la sección 4.** Para salud, solo «licencia por salud» sin diagnóstico. Lo demás lo tiene el contador.                                                                                                                                                                                                                                                            |
| **AS-P3**            | ¿Se guarda el sueldo?                                | **No en la 10.2.** Sin sueldo no hay «costo de personal por tienda», pero se evita guardar un dato sensible que solo vería el admin. Se puede sumar luego con su propia aprobación.                                                                                                                                                                                            |
| **AS-P4**            | ¿Foto o huella al marcar?                            | **No.** Son datos biométricos (más obligaciones de la Ley 29733) y la marca solo en el equipo de la tienda ya evita marcar desde la casa. Si aparece que una marca por otra, se revisa.                                                                                                                                                                                        |
| **AS-P5**            | ¿Con qué se marca?                                   | **Usuario y contraseña del ERP**; quien no tiene usuario, documento y PIN de 6 dígitos. Se descarta el PIN para todas: es más fácil de prestar que la contraseña.                                                                                                                                                                                                              |
| **AS-P6**            | ¿Se marca el refrigerio?                             | **No:** se descuenta el refrigerio programado (por defecto 45 min en turnos de más de 6 h) si no hay pausa marcada. Marcar 4 veces al día suele fallar. El refrigerio de 45 minutos como mínimo y fuera de la jornada ([TUO D. S. 007-2002-TR](https://lpderecho.pe/tuo-ley-jornada-trabajo-horario-trabajo-sobretiempo-decreto-supremo-007-2002-tr)) lo confirma el contador. |
| **AS-P7**            | Tolerancia de tardanza                               | **10 minutos**; pasada la tolerancia, la tardanza cuenta desde la hora de entrada. Descuentos por tardanza, si los hay, los aplica el contador.                                                                                                                                                                                                                                |
| **AS-P8**            | ¿Quiénes marcan?                                     | Vínculo `planilla`, `temporal` y `practicas`. `honorarios` no (no tiene horario de trabajador dependiente). Andrés, su hermano y el otro gerente no marcan salvo que se les cree ficha.                                                                                                                                                                                        |
| **AS-P9** (contador) | Feriados                                             | Lista de feriados que mantiene el admin; el ERP solo informa las horas trabajadas en feriado. El pago lo calcula el contador.                                                                                                                                                                                                                                                  |
| **AS-P10**           | Cierre para el contador                              | Correcciones de la encargada hasta el **día 5** del mes siguiente; después, solo el admin.                                                                                                                                                                                                                                                                                     |
| **AS-P11**           | Horas extra                                          | Cuentan si pasan **30 minutos** sobre lo programado del día y la encargada las marca «autorizadas» o no. Lo informativo va al contador.                                                                                                                                                                                                                                        |
| **AS-P12**           | ¿La encargada arma los horarios de su tienda?        | **Sí** (con `personal.horarios`); el admin para todas. Las vendedoras solo ven el suyo en «Mi asistencia».                                                                                                                                                                                                                                                                     |

## 10b. Agregado al implementar la 10.2b (2026-12-17)

- Reglas en `packages/core/src/personal/reglas.ts`; permisos `personal.*` en la matriz de `acceso`.
- El refrigerio se descuenta solo con **un tramo** de más de 6 horas trabajadas: el del turno o, sin turno, 45 minutos. Con dos tramos o más, la pausa ya está marcada.
- Un turno de más de 6 horas propone 45 minutos de refrigerio; uno de 6 horas exactas, ninguno.
- En un **día extra** (descanso o sin horario) todo lo trabajado es extra, aunque sean menos de 30 minutos: el umbral es sobre un turno programado.
- Una salida sin entrada abierta (por una corrección mal puesta) no suma minutos.
- El trabajador cesado marca hasta su fecha de cese inclusive.
- La encargada corrige hasta el día 5 del mes siguiente inclusive (Lima).
- AS-04, AS-05, AS-06, AS-10, AS-28 y AS-30 necesitan la base y el equipo de caja: se prueban en la integración de la 10.2c.

## 10c. Agregado al implementar la 10.2c, migración 0055 (2026-12-17)

- **Tablas:** `trabajador`, `horario` y `horario_dia`, `asistencia_excepcion` (cambio de un día), `feriado`, `marca_asistencia` (marcas del equipo y correcciones en la misma tabla, con `origen`) y `asistencia_extra`. La API de la tienda y analytics no las leen.
- **Inmutables en la base:** una marca solo se anula una vez, con motivo; horarios y cambios de un día solo se anulan; los días de un horario no cambian. Nada se borra. El documento de la ficha no cambia después de crearla.
- **Horario:** uno nuevo empieza hoy o después (el primero, desde el ingreso). Solo se anula uno que aún no empieza (`HORARIO_YA_EMPEZO`).
- **Cambio de un día:** uno por día; para cambiarlo se anula y se pone otro. Las licencias quedan como «con goce», «sin goce» o «salud» (sin diagnóstico). Sigue el cierre del día 5 como las correcciones.
- **Marcar:** primero se muestra qué se va a marcar (`confirmar: false`) y luego se guarda. El bloqueo por 5 errores es por trabajador (por usuario o documento). La corrección se guarda en la tienda base del trabajador.
- **Cese:** el usuario vence el día del cese (si no vencía antes) y queda en la auditoría. **Reingreso:** la misma ficha con nueva fecha de ingreso.
- **Auditoría:** las fichas no guardan documento, teléfono ni contacto de emergencia (solo «cambiaron»); el PIN nunca.

## 10d. Agregado al implementar la 10.2d, pantallas (2026-12-17)

- **Marcar:** `/marcar`, pública (sin sesión) y solo en un equipo de caja vinculado; enlace desde la caja y desde «Ingresar». Primero muestra qué se marca y pide confirmar; quien marca por primera vez con PIN elige uno nuevo ahí.
- **Menú «Personal»:** Trabajadores (lista y ficha nueva del admin), Asistencia (del día por tienda y resumen del mes con Excel), Feriados (admin) y Mi asistencia (cada usuario, la suya).
- **Ficha:** asistencia del mes con autorizar o no las horas extra, marcas del mes con anular (motivo) y «agregar una marca que faltó», horario semanal (nuevo horario de 7 días; refrigerio vacío = por defecto; anular solo uno que no empezó), cambios de un día, y para el admin editar, PIN de asistencia (solo sin usuario), cese y reingreso. La encargada no ve documento, teléfono ni contacto de emergencia.
- **Hoy:** una entrada sin salida del día en curso se muestra «Trabajando», no «Sin salida» (el cálculo no cambia: al terminar el día sí cuenta como sin salida).
- **Excel del mes:** hoja «Resumen» (una fila por trabajador) y «Detalle diario», con horas como h:mm y las mismas cifras que la pantalla.

## 10e. Agregado al implementar la 10.2e, Análisis → Personal (2026-12-17)

- Pantalla **Análisis → Venta por persona** (`/analisis/personal`, `personal.analisis`) y su Excel (hojas «Franjas» y «Personas»). Por defecto, las últimas 4 semanas (cada día de la semana 4 veces).
- **Venta:** solo la de caja (canal tienda), completada, sin IGV; las devoluciones no se restan (mide lo atendido en la franja).
- **Presencia:** pares entrada → salida del mismo día (marcas no anuladas y correcciones), en la tienda de la entrada; una entrada sin salida no cuenta. Es presencia: el refrigerio no se descuenta.
- **Venta por hora-persona** = venta de la franja ÷ horas-persona presentes en ella. «Más» y «menos» venta por persona listan 5 franjas cada una, solo con al menos 2 horas-persona. La venta de franjas sin nadie marcado se muestra aparte.
- **Por persona:** horas presente, venta atendida (ventas de caja donde figura como vendedora, si su ficha tiene usuario) y venta por hora.

## 11. Revisión

- **2026-12-17, Andrés:** «Ok a todo lo recomendado». Aprobados los casos AS-01 a AS-30 (sección 7) y las decisiones AS-P1 a AS-P12 tal como las recomienda la sección 10. AS-P1, AS-P6 y AS-P9 se programan así y se confirman con el contador (L2).

# Guía del piloto: abrir la primera tienda

Pasos para que una tienda venda con el ERP y con boletas reales (L8 de `roadmap-maestro.md` §5). Escrita el 2026-12-30. Lo del servidor está en [`despliegue.md`](despliegue.md); aquí solo se dice cuándo hacerlo.

**Este repo es público:** claves, IP, RUC, nombres y teléfonos no se anotan aquí. Van en el gestor de contraseñas.

**Alcance del piloto:** venta en caja en una sola tienda. No entran la tienda web, los pedidos por chat (sección 9), los puntos (sus términos siguen en borrador) ni la guía de remisión desde el ERP.

## 1. Datos por completar

| Dato                                                                                     | Valor             |
| ---------------------------------------------------------------------------------------- | ----------------- |
| Tienda del piloto                                                                        | **Por elegir**    |
| Código de establecimiento de esa tienda en la ficha RUC (4 dígitos)                      | Por completar     |
| ¿Se carga también el almacén central?                                                    | Por decidir       |
| Encargada que abre y cierra, y quién la reemplaza                                        | Por completar     |
| Segunda persona con PIN presente o ubicable (nadie aprueba lo que pidió)                 | Por completar     |
| Medios de cobro del primer día (la empresa aún no tiene cuenta bancaria: ver sección 3)  | Por decidir       |
| Fecha del ensayo · fecha de la primera boleta real · fecha de apertura                   | Por completar     |

## 2. Antes de empezar

No se emite ninguna boleta real hasta marcar todo.

**Trámites (Andrés)**

- [ ] Tienda elegida y declarada en el RUC con su código de establecimiento. **Va primero:** en el ERP, el código de establecimiento de un local no se puede cambiar después de crearlo.
- [ ] Empresa afiliada en SUNAT como emisor electrónico, con Nubefact como PSE.
- [ ] Cuenta de producción de Nubefact activa, con su ruta y su token. Nubefact puede pedir documentos de prueba antes de activarla.
- [ ] Series creadas en esa cuenta, una fila por tipo: factura `F001`, boleta `B001`, nota de crédito `F001` y nota de crédito `B001`. Las dos de nota de crédito se olvidan con facilidad: faltaron en la demo.
- [ ] **Respuesta de Nubefact sobre el QR.** Pregunta para enviar: «En producción, ¿podemos entregar al cliente la boleta y su nota de crédito impresas con el QR y el hash que ustedes devuelven, antes de que SUNAT las acepte en el resumen diario?». Si dicen que no, se corrige el ticket antes de seguir.
- [ ] Talonarios de contingencia de boleta y de factura para la tienda, de imprenta autorizada (`respuestas-contador.md` A13). El contador confirma cómo se informan.
- [ ] IP fija de la tienda, VPS y bucket de respaldos (`despliegue.md` §2 y §3) y bucket de fotos. Para el piloto no hacen falta Resend ni Izipay: `CORREO=archivo` y `PASARELA=ninguna`.

**Servidor**

- [ ] ERP instalado (`despliegue.md` §4), con `NUBEFACT_MODO=demo`, la ruta y el token **de la cuenta demo**, y `FACTURACION_DESDE` con la fecha de hoy.
- [ ] `GUIA_REMISION_DESDE` vacía.
- [ ] Respaldo restaurado en otro servidor limpio (`despliegue.md` §4, paso 11).
- [ ] Lista de `despliegue.md` §9 revisada en el VPS real.

**Equipos, en la tienda**

- [ ] La laptop de caja abre el ERP. Un celular con datos móviles ve «Acceso restringido».
- [ ] La ticketera imprime un ticket de 80 mm sin cortar los bordes y el QR se lee con un celular.
- [ ] El lector lee un código de fábrica y uno impreso por nosotros.
- [ ] La Xprinter imprime bien la fila de prueba (Administración → Empresa → Etiquetas de precio).
- [ ] La cámara lee códigos en un Android y en un iPhone, si se va a contar con celular.

## 3. Carga inicial

En este orden. Lo hace el admin, salvo lo que dice otra cosa.

1. **Entrar como admin.** El primer admin se creó al instalar. En su primer ingreso el ERP pide configurar el doble factor con una app autenticadora. Guarda los 10 códigos de respaldo fuera del celular.
2. **Empresa** (Administración → Empresa): RUC, razón social, dirección fiscal y ubigeo, iguales a la ficha RUC. Salen en cada boleta.
3. **Locales** (Administración → Locales): crea la tienda con su código de establecimiento. Cada local nace con su almacén «Principal». Si se decidió cargarlo, crea también el central.
4. **Caja y series** (dentro de la tienda): agrega «Caja 1» y, con esa caja elegida, las cuatro series de la sección 2. Deben ser idénticas a las de Nubefact.
5. **Usuarios** (Administración → Usuarios → Nuevo usuario): una cuenta por persona, nunca compartida.

   | Quién             | Rol           | Notas                                                                             |
   | ----------------- | ------------- | --------------------------------------------------------------------------------- |
   | Encargada         | `encargada`   | Marcar su tienda                                                                  |
   | Vendedoras        | `vendedora`   | Marcar su tienda. A las temporales, llenar «Acceso hasta»                         |
   | Operaciones       | `operaciones` | Necesario: una persona cierra el inventario y otra lo aprueba                     |
   | Contador          | `contador`    | Configura doble factor en su primer ingreso. **Entra solo desde una IP permitida** |

   Cada persona cambia su contraseña la primera vez que entra.
6. **PIN** (Mi cuenta → PIN de aprobación): la encargada y el admin definen el suyo, de 6 dígitos. Sin PIN no se puede anular ni aprobar una devolución en la caja.
7. **Categorías y marcas** (Catálogo → Categorías y tallas): empiezan vacías y el Excel no las crea. Las tallas, los colores y la lista base ya vienen.
8. **Productos** (Catálogo → Productos → Importar desde Excel): descarga la plantilla **después** del paso 7, porque su hoja «Ayuda» trae las categorías y marcas que existen. Una fila por talla y color. Empieza con 30 a 80 SKU. Los precios incluyen IGV y van en múltiplos de S/ 0.10. Un código de barras vacío se genera solo.
9. **Etiquetas** (Catálogo → Etiquetas) para lo que no trae código de fábrica.
10. **Inventario inicial, con la tienda cerrada:**
    1. Operaciones abre la toma (Inventario → Tomas de inventario): almacén de la tienda, tipo «Inicial», una zona por línea.
    2. Cada persona cuenta su zona escaneando y pulsa «Terminé esta zona». Después ya no se puede sumar en esa zona.
    3. Operaciones pulsa «Cerrar conteo» y luego «Poner costos». El costo va **sin IGV** si hubo factura (S/ 35.40 pagados son S/ 30.00) y completo si se compró sin factura. Si no se sabe, uno aproximado con la casilla «Estimado».
    4. **El admin** abre el ajuste que se generó y lo aprueba. Recién ahí hay stock.
11. **Vincular la laptop** (Caja → Vincular este equipo): el admin entra **en la laptop del mostrador**, elige «Caja 1» y le pone nombre. Solo ese navegador podrá vender. Al terminar, cierra su sesión.
12. **Banco y efectivo** (Análisis → Banco y efectivo → Cuentas y medios de cobro): saldo inicial de la caja (S/ 100.00) y de la bóveda.

**Medios de cobro.** Sin cuenta bancaria de la empresa, **recomendamos abrir solo con efectivo**. Cobrar en el Yape de una persona mezcla su dinero con el de la empresa (`respuestas-contador.md` C5). El ERP no apaga los otros medios: hay que decírselo a quien cobra. Cuando exista la cuenta, se crea en el paso 12 y se elige a qué cuenta llega cada medio.

## 4. Ensayo, sin boletas reales

Las ventas no se borran nunca. Por eso se guarda la base antes de ensayar y se vuelve a ella después: así no queda ninguna venta de mentira y la primera boleta real es la `B001-1`.

1. Con la carga inicial terminada, haz un respaldo y **anota su nombre** (`diario/aspire-….dump.age`):
   ```bash
   aspire run --rm respaldo
   ```
2. Ensaya un día completo, con `NUBEFACT_MODO=demo` y todas las personas que van a trabajar:

   - [ ] La encargada abre turno con S/ 100.00.
   - [ ] Venta en efectivo, con vuelto.
   - [ ] Boleta con DNI (obligatorio desde S/ 700.00) y factura con RUC.
   - [ ] Descuento sobre 5 %, aprobado por la encargada con su PIN.
   - [ ] Venta anulada desde «Ventas del turno».
   - [ ] Cambio de talla: «Devolución» y venta nueva pagada con la nota de crédito.
   - [ ] Venta con bolsa plástica: se suma su impuesto.
   - [ ] Pago menor en «Movimientos de caja».
   - [ ] Cierre de turno. Una vez con el conteo exacto y otra con una diferencia.
   - [ ] Leer juntos la sección 7 y saber dónde está el talonario.

   En la demo las facturas se aceptan, pero **las boletas se quedan «En proceso»**: es normal ahí.
3. Vuelve a la base limpia con `despliegue.md` §7.2, con un cambio: en vez de `ultimo` usa el nombre anotado. El respaldo de la noche ya incluiría las ventas del ensayo.
   ```bash
   ssh root@<vps> 'aspire run --rm -T restaurar restaurar diario/aspire-<fecha>.dump.age' < respaldo-aspire.txt
   ```
   El aviso de §7.4 no aplica aquí: los comprobantes del ensayo son de la demo.
4. **No enciendas todavía.** Sigue con la sección 5: el cambio a producción se hace antes de `aspire up`.

5. La base del ensayo queda guardada como `aspire_previa`. Bórrala cuando la tienda ya venda bien, porque una restauración de emergencia usa ese mismo nombre. Comprueba antes que `aspire` es la que está en uso:
   ```bash
   aspire exec postgres psql -U aspire -d postgres -c 'drop database aspire_previa'
   ```

Si entre el respaldo y la apertura entró o salió mercadería, regístrala de nuevo después de restaurar.

## 5. Primeras boletas reales, a puerta cerrada

**Pasar a producción.** En `/etc/aspire/produccion.env`: `NUBEFACT_MODO=produccion`, `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` de la cuenta de producción, y `FACTURACION_DESDE` con la fecha de hoy. Luego:

```bash
aspire run --rm migrar
aspire up -d --wait
aspire logs --tail 20 worker
```

En Administración → Locales → la tienda, «Último número» debe decir **0** en las cuatro series. Si no, no vendas: la base no es la limpia.

Son ventas de verdad, con productos y pagos de verdad. Toma unos tres días, porque SUNAT acepta las boletas al día siguiente.

| Día | Qué se hace                                                                                                                                                                  | Qué se espera                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | Venta A, una boleta. Se revisa el ticket: RUC, dirección, total, QR y hash. Venta B, otra boleta, que se anula en «Ventas del turno» **ese mismo día y antes de cerrar turno** | A queda «En proceso». B queda «Por dar de baja»                                                       |
| 2   | Se mira Ventas y caja → Comprobantes. Con A aceptada, se registra su devolución y la nota de crédito se usa en una compra nueva                                               | A: «Aceptado». B: «De baja», ese día o el siguiente. La nota queda «En proceso»                      |
| 3   | Se mira Comprobantes otra vez                                                                                                                                                 | La nota de crédito: «Aceptado»                                                                        |

- [ ] Boleta aceptada · [ ] nota de crédito aceptada · [ ] baja aceptada · [ ] ticket revisado a ojo

Con las cuatro marcas se abre al público. Si a las 72 horas algo sigue sin respuesta, el ERP deja de consultar y avisa: **no abras** y revisa con Nubefact. Las bajas de boleta tienen un plazo de 7 días.

## 6. El día a día

**Al abrir (encargada).** Contar el fondo y abrir turno en Caja. El fondo es de S/ 100.00; si hay otro monto, se escribe el real y se explica.

**Al vender.** Escanear, F4 para cobrar, entregar el ticket. No se aceptan cambios de medias ni ropa interior, aunque la caja lo permita (sección 9). Se vende solo lo que el ERP deja vender: nada «se anota para después».

**Al cerrar (encargada).** Contar cada medio y cerrar turno. El ERP no muestra lo esperado hasta el final, a propósito. Imprimir el reporte, dejar S/ 100.00, llevar el resto a la bóveda y pulsar «Terminar».

**Cada mañana (Andrés), 5 minutos**

- [ ] Ventas y caja → Comprobantes: filtra por «Por revisar» y mira que las boletas de anteayer estén aceptadas.
- [ ] Análisis → Turnos de caja: diferencias del día anterior.
- [ ] El respaldo corrió: `journalctl -u aspire-respaldo -n 30`. **Nadie avisa si falla.**

**Cada semana.** Una toma «Cíclica» de una categoría, para comparar el stock con lo que hay. **Cada mes.** Prueba de restauración (`despliegue.md` §7.1) y los registros para el contador (Análisis → Impuestos del mes).

**Mercadería que llega.** Con orden: Compras → Por recibir. Sin orden: Compras → Recepciones. Toda compra necesita que otra persona la libere.

**Traslados entre locales.** Toda salida entre direcciones distintas lleva guía de remisión aceptada antes de salir. Mientras la del ERP esté apagada, se hace en el portal de SUNAT con la clave SOL. En el piloto conviene no trasladar.

## 7. Si algo falla

**Regla principal:** ante la duda se deja de vender por el ERP y se llama al admin. Nunca se repite una venta «por si acaso»: primero se mira en «Ventas del turno» si ya quedó.

| Qué pasa                                                     | Qué hacer en la tienda                                                                                                                                                | Quién lo resuelve y cómo                                                                                                                                                           |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| El ticket dice «COMPROBANTE EN PROCESO»                      | Entregarlo y seguir vendiendo. Si la cliente espera, reimprimir desde «Ventas del turno»                                                                               | Nadie: el ERP reintenta solo                                                                                                                                                       |
| Franja roja «Envío a SUNAT pausado»                          | Seguir vendiendo                                                                                                                                                      | Admin: revisa la cuenta de Nubefact y pulsa «Reanudar»                                                                                                                             |
| Un comprobante «Rechazado» o detenido                        | No volver a emitirlo                                                                                                                                                  | Admin o contador: abren el detalle en Comprobantes y leen el motivo. «Reintentar» solo si está detenido y la causa ya se corrigió. Un rechazo lo decide el contador                |
| Se cobró algo equivocado                                     | Mismo día y turno abierto: «Anular», con el PIN de otra persona. Después: «Devolución»                                                                                  | Encargada                                                                                                                                                                          |
| Se eligió mal el medio de pago                               | «Corregir pago» en «Ventas del turno», mismo turno                                                                                                                    | Encargada, con PIN                                                                                                                                                                 |
| PIN bloqueado                                                | Esperar 15 minutos, o que apruebe otra persona con PIN                                                                                                                | —                                                                                                                                                                                  |
| «Turno de otro día»                                          | Cerrarlo y abrir uno nuevo: con el viejo no se vende                                                                                                                  | Encargada                                                                                                                                                                          |
| «Stock insuficiente» con la prenda en la mano                | No vender otro código en su lugar                                                                                                                                     | Encargada u operaciones crea el ajuste; lo aprueba el admin u operaciones, nunca quien lo creó                                                                                     |
| «Acceso restringido» en la laptop                            | Contingencia mientras se arregla                                                                                                                                      | Admin: cambió la IP de la tienda (`despliegue.md` §8)                                                                                                                              |
| Sin internet                                                 | Contingencia. **Compartir datos del celular no sirve:** esa IP no está permitida                                                                                       | Proveedor de internet                                                                                                                                                              |
| El ERP no abre en ninguna parte                              | Contingencia                                                                                                                                                          | Admin: `aspire ps` y `aspire logs --tail 50 erp`. Tras una actualización, volver atrás (`despliegue.md` §6)                                                                        |
| Se dañó la base o se perdió el servidor                      | Contingencia                                                                                                                                                          | Admin: `despliegue.md` §7. **Antes de volver a vender, comparar las series con Nubefact (§7.4).** Si Nubefact va más adelante, no se enciende la caja                               |
| Se perdió la laptop de caja                                  | —                                                                                                                                                                     | Admin: Administración → Locales → «Desvincular». Restablecer las contraseñas usadas ahí                                                                                           |
| Se perdió el celular del doble factor                        | —                                                                                                                                                                     | Entrar con un código de respaldo, u otro admin con «Quitar 2FA». Si era el único admin: `aspire run --rm app-tarea pnpm --filter @aspire/core quitar-2fa <usuario>`                 |
| Contraseña olvidada                                          | —                                                                                                                                                                     | Admin: ficha del usuario → «Restablecer contraseña»                                                                                                                                |

**Contingencia (propuesta, falta confirmarla con el contador).** Se vende con el talonario. Al volver el sistema:

1. **No se registra la venta en la caja:** saldría una segunda boleta por lo mismo.
2. El stock se descuenta con un ajuste de motivo «Otro», con los números del talonario en la observación.
3. El efectivo entra en «Movimientos de caja» → «Entra efectivo», con los mismos números, para que cuadre el cierre.
4. Las copias del talonario van al contador. **Esas ventas no salen** en Impuestos del mes, en los registros ni en los reportes de venta. Se informan a SUNAT hasta el sétimo día calendario.

**Parar el piloto** y volver al talonario si pasa cualquiera de estas: dos comprobantes con el mismo número, un total cobrado distinto al del ticket, boletas rechazadas en serie, o un stock que cambia sin un movimiento en el kardex.

## 8. Cuándo se considera estable

La web no se publica ni cobra hasta tener «una semana estable» (`roadmap-maestro.md` §5). **Propuesta para medirla, por aprobar por Andrés:** siete días seguidos de atención en los que

- [ ] toda boleta, nota y baja quedó aceptada en 72 horas o menos;
- [ ] todos los turnos se cerraron el mismo día y cada diferencia tiene explicación;
- [ ] hubo respaldo todas las noches;
- [ ] no se usó el talonario por una falla del ERP;
- [ ] la toma cíclica de la semana cuadró, o su diferencia se explicó.

Si uno falla, se corrige y la cuenta vuelve a empezar.

## 9. Pendientes que encontró esta guía

- **Las ventas por chat y web no se pueden configurar en producción.** Necesitan un local «virtual», y hoy solo lo crean los datos demo: «Nuevo local» ofrece Tienda y Almacén. No afecta al piloto, pero hay que programarlo antes de vender por chat.
- **El fondo de S/ 100.00 no se puede cambiar en pantalla.** `pos.md` §4 dice que el admin lo cambia en Maestros; esa pantalla no existe.
- **Las medias y la ropa interior no se pueden marcar como «sin cambio».** El ticket dice que no se cambian, pero ninguna pantalla ni el Excel permite marcarlas, así que la caja aceptaría su devolución. Mientras tanto, la encargada la rechaza a mano.
- **Sin decidir:** qué hacer con los comprobantes emitidos después del respaldo que se restaura (`despliegue.md` §7.4). Conviene acordarlo con el contador antes de abrir.

## 10. Qué se comprobó (2026-12-30)

- **En pantalla, con el build de producción y una base vacía como la del VPS** (solo migraciones, datos base y primer admin): sección 3 (pasos 1 a 8, 10 y 11), dos ventas en efectivo, la anulación con PIN, el cierre de turno y su reflejo en Banco y efectivo. Nubefact fue el simulador.
- **La vuelta a la base limpia:** se renombró la base, se restauró una copia y la laptop vinculada, las sesiones y las ventas seguían ahí. Se hizo con `pg_dump` directo, sin el cifrado ni R2.
- **Leído en el código o en las specs, sin repetirlo en pantalla:** devolución, factura, descuentos, bolsas, etiquetas, saldo inicial de las cuentas y la tabla de fallas.
- **Sin probar:** todo lo que pide el VPS, Nubefact en producción, SUNAT o los equipos de la tienda.

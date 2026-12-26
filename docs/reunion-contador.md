# Reunión con el contador: preguntas

Hoja para la reunión L2 (`roadmap-maestro.md` §5). Reúne en un solo lugar las preguntas que estaban repartidas en las specs. Preparada el 2026-12-25.

**Cómo usarla.** Cada pregunta dice qué hace hoy el sistema o qué proponemos. Si el contador está de acuerdo, basta con anotar «sí». El código entre paréntesis indica en qué documento se registra la respuesta.

**La empresa en breve.** Artículos deportivos en Lima: 2 tiendas, un almacén central, ventas por chat (WhatsApp, Instagram y teléfono) y una tienda web en preparación. El sistema es propio y emite los comprobantes por medio de Nubefact. Todavía no emite comprobantes reales.

## Si solo hay media hora

Estas cinco destraban lo demás:

- **A1** régimen tributario.
- **A2** alta como emisor electrónico con Nubefact.
- **A3** locales declarados en el RUC.
- **A5** boletas: envío a SUNAT y bajas.
- **C1** dónde se llevan los libros.

## Qué llevar

- Ficha RUC, con los establecimientos declarados.
- Ventas estimadas del año, para confirmar el régimen.
- En qué se traslada la mercadería y a nombre de quién está el vehículo.
- A nombre de quién están las cuentas de Yape y Plin.
- Una idea de cuánto se compra sin factura.
- Cómo se registran hoy la asistencia y las comisiones del personal.

## A. Antes de emitir el primer comprobante real

### A1. ¿Qué régimen tributario corresponde y desde qué fecha?

El RUC figura activo desde el 22 de diciembre de 2026. Suponemos Régimen MYPE Tributario, pero en otro documento quedó anotado Régimen General. ¿Cuál es, desde cuándo, y qué libros obliga a llevar? (`facturacion.md` §11, 5)

### A2. ¿Quién hace el alta como emisor electrónico y cuándo?

Falta afiliarse en SUNAT y designar a Nubefact como proveedor (PSE). ¿Lo hace usted o la empresa, y en qué orden respecto de A1 y A3? (`ESTADO.md`, decisiones abiertas)

### A3. ¿Los locales están declarados en el RUC y con qué código?

Son tres: el almacén central y las dos tiendas. Además, las ventas por chat y las de la web tendrán series propias (por ejemplo B003 y F003, B004 y F004) para separarlas en el registro de ventas. ¿Qué código de establecimiento llevan esas series, si no son un local físico? (`facturacion.md` 13.16, 1; `pedidos-mensaje.md`; `pago-web.md`)

### A4. ¿Qué plazo hay para enviar boletas y facturas, y qué se hace si se vence?

Hoy se envían en el momento de la venta. Si uno queda fuera de plazo, el sistema se detiene y avisa a usted y al administrador para que decidan. (`facturacion.md` §11, 6)

### A5. Boletas: ¿cómo llegan a SUNAT y cómo se da de baja una?

Nubefact envía las boletas en un resumen diario, así que durante un tiempo la boleta existe pero SUNAT aún no la acepta (le preguntamos a Nubefact cuánto demora). Mientras tanto, nuestro ticket sale como «comprobante en proceso», sin código QR. ¿Es correcto entregarlo así o debe llevar el QR desde el inicio? ¿Qué plazo hay para dar de baja una boleta ya emitida? (`facturacion.md` §11, 11 y §12)

### A6. ¿Desde qué monto es obligatorio identificar al cliente en la boleta?

El sistema pide documento desde S/ 700.00, y acepta DNI, carné de extranjería o pasaporte. ¿Confirma el monto y los documentos? (`facturacion.md` §11, 7)

### A7. ¿Qué motivos de nota de crédito usamos?

Hoy: 01 (se anula un pedido pagado que no salió), 06 (devolución total) y 07 (devolución por ítem). (`facturacion.md` §11, 8)

### A8. ¿El cambio de talla está bien como nota de crédito más venta nueva?

Ejemplo: devuelve una zapatilla talla 40 y se lleva la 41 al mismo precio. Se emite una nota de crédito y una boleta nueva pagada con esa nota. (`pos.md`, 13)

### A9. ¿Hace falta el código de producto SUNAT?

En Nubefact es opcional. ¿Uno genérico para todo, uno por categoría, o ninguno? (`facturacion.md` §11, 9)

### A10. Bolsas plásticas: ¿corresponde el ICBPER?

Hoy el sistema no lo cobra. Depende de si las tiendas entregan bolsas plásticas. (`facturacion.md` §11, 10)

### A11. Si regalamos el envío, ¿debe aparecer como operación gratuita?

Ejemplo: camiseta de S/ 59.90 con envío de S/ 11.80 regalado por un cupón. Hoy la boleta solo muestra la camiseta, por S/ 59.90, y el envío no aparece. (`cupones.md` §7)

### A12. ¿Revisa el texto del ticket y la política de cambios?

Son dos textos en borrador:

- La leyenda «Representación impresa de la boleta electrónica» y dónde consultarla.
- La política: 15 días para cambios, sin devolución de dinero salvo falla de fábrica. ¿El plazo por falla debe ser mayor de 15 días?

(`facturacion.md` §11, 12; `pos.md`, 13)

### A13. Si el sistema falla, ¿cómo se regulariza?

Dos situaciones:

- La tienda se queda sin sistema y hay que seguir vendiendo. ¿Con qué comprobantes?
- Se restaura el respaldo de la noche anterior y Nubefact tiene comprobantes de ese día que el sistema ya no conoce. ¿Cómo se registran y desde qué número se continúa?

(`despliegue.md` 7.4 y §9)

## B. Antes de trasladar mercadería con guía electrónica

### B1. Si el vehículo es de un familiar y no de la empresa, ¿el traslado es privado o público?

¿Hace falta un contrato? (`facturacion.md` 13.16, 2)

### B2. En un auto propio, ¿la guía puede ir sin los datos del conductor?

Nubefact no los admite para autos y vehículos menores: la guía lleva la placa y el indicador de ese tipo de vehículo. (`facturacion.md` 13.16, 3)

### B3. ¿Qué plazo hay para enviar la guía, y sirve si se sale un día después?

Hoy se emite antes de salir y solo vale para el día declarado. Si no se sale ese día, se da de baja y se emite otra. (`facturacion.md` 13.16, 4)

### B4. ¿Hay problema si queda un número de guía sin usar?

Puede pasar si Nubefact nunca llegó a registrarla. (`facturacion.md` 13.16, 5)

### B5. Si quedan dos guías aceptadas para el mismo traslado, ¿se da de baja la que no viajó?

¿También cuando la mercadería ya salió con la otra? (`facturacion.md` 13.16, 6)

### B6. ¿Conviene tener un talonario de contingencia?

Hoy, si Nubefact se cae, se hace la guía en el portal de SUNAT. Si el portal tampoco funciona, la mercadería espera. (`facturacion.md` 13.16, 7)

### B7. ¿Cuántos años se guardan las guías y qué sanción hay por trasladar sin guía?

(`facturacion.md` 13.16, 8)

## C. Para programar la contabilidad

Los números de cuenta son una propuesta sobre el PCGE. El detalle está en `contabilidad.md`, secciones 4, 5 y 8.

### C1. ¿Dónde se llevan los libros?

¿En su programa (Concar, Contasis, Siscont u otro) o en nuestro sistema? **Proponemos:** el sistema genera los asientos y los exporta en el formato que usted use; los libros los presenta usted. (CT-P1)

### C2. SIRE: ¿acepta la propuesta de SUNAT o la reemplaza con lo del sistema?

¿Le sirve la lista de facturas de proveedor del sistema para el registro de compras? Trae base, IGV, total y percepción por periodo. (`contabilidad.md` §9; `facturacion.md` §11, 12)

### C3. Descuentos: ¿la venta se registra neta o bruta?

Un polo de S/ 100 vendido en S/ 80: 7011 por 67.80, o 7011 por 84.75 con 74 por 16.95. **Proponemos:** neta, igual que el comprobante. (CT-P2)

### C4. Devoluciones: ¿van a la 709 o restan de la 7011?

**Proponemos:** 709, para ver cuánto se devuelve. (CT-P3)

### C5. Yape, Plin, tarjeta e Izipay: ¿qué cuentas?

**Proponemos:** Yape y Plin a la 104, y tarjeta e Izipay a la 103 hasta que llegue el abono. ¿Qué se hace si el Yape está a nombre de una persona y no de la empresa? (CT-P4)

### C6. Efectivo: ¿una subcuenta por caja?

**Proponemos:** una por caja y una bóveda por tienda. (CT-P5)

### C7. Compras: ¿el inventario entra al recibir la mercadería o al registrar la factura?

La mercadería suele llegar antes. **Proponemos:** la factura registra 6011, 40111 y 4212; la recepción registra 201 contra 6111. ¿O prefiere una provisión en la 4211 hasta que llegue la factura? (CT-P6)

### C8. Compras con boleta o sin comprobante: ¿qué costo se registra?

Ejemplo: 10 pelotas a S/ 23.60. Con factura, el costo es S/ 20.00. Sin factura, tomamos todo lo pagado, S/ 23.60. ¿Es correcto? ¿Qué parte de ese gasto se acepta sin sustento? (`compras.md` §4)

### C9. Mermas, robos y diferencias de caja: ¿qué cuentas y qué sustento?

**Proponemos:** 659 para pérdidas y 759 para sobrantes, con una subcuenta por motivo. ¿Cuáles necesitan acta o denuncia para ser deducibles? (CT-P7)

### C10. Gastos menores de caja: ¿le sirve una lista corta de tipos?

Hoy solo se escribe el motivo («agua», «taxi»). **Proponemos:** movilidad, útiles, limpieza y otros, cada uno con su cuenta. ¿Qué comprobante pide para cada uno? (CT-P8)

### C11. Puntos de clientes: ¿el canje es un descuento, y se registra un pasivo?

El cliente gana 1 punto por sol y 100 puntos valen S/ 2. Ejemplo: una venta de S/ 1,000 da 1,000 puntos, que valen S/ 20. Hoy el canje baja el total y el IGV del comprobante. También se regalan puntos en campañas.

**Proponemos:** descuento al canjear, y el valor de los puntos vivos solo como dato de gestión, sin asiento, mientras el programa sea chico. (CT-P9; `puntos.md`, regla 11; `crm.md`, S22)

### C12. Saldo a favor que vence sin usarse: ¿pasa a ingreso?

Ejemplo: una nota de crédito de S/ 59.90 que el cliente nunca usó. ¿Pasa a la 759 o queda como pasivo hasta que prescriba? (CT-P12; `pos.md`, 13)

### C13. Llega una factura de un mes ya cerrado: ¿se reabre el mes?

Ejemplo: en enero llega una con fecha 28 de diciembre. **Proponemos:** el sistema no la deja entrar al mes cerrado; usted decide si lo reabre o la registra en el mes abierto. (CT-P10)

### C14. Si falta configurar una cuenta, ¿la venta se detiene?

**Proponemos:** no. La venta sigue y queda «pendiente de contabilizar», con aviso. (CT-P11)

### C15. ¿Necesita hacer asientos a mano en el sistema?

**Proponemos:** solo si los libros se llevan ahí (C1). (CT-P13)

### C16. ¿Desde qué fecha se contabiliza?

¿Desde la activación del RUC o desde el inicio del piloto? El asiento de apertura (inventario inicial, caja y capital) lo arma usted. (`contabilidad.md`, regla 9)

## D. Operaciones nuevas

El sistema ya las tiene programadas con lo que proponemos. Falta su confirmación antes de usarlas en real.

### D1. Adelantos por personalizados: ¿comprobante al cobrar el adelanto?

Ejemplo: camisetas sublimadas con adelanto del 50 %. **Hoy:** se emite un comprobante de anticipo al cobrarlo y el final lo descuenta. (PZ-P1)

### D2. Si el adelanto es del 100 %, ¿el comprobante final puede salir en S/ 0.00?

**Hoy:** sí, y descuenta el anticipo completo. (PZ-P11)

### D3. Costo del taller de sublimado: ¿con o sin IGV?

**Hoy:** sin IGV si el taller da factura, y completo si no la da. (PZ-P6)

### D4. Garantía: si cambiamos la unidad fallada por otra igual, ¿hace falta comprobante?

**Hoy:** no. Es una reposición y queda registrada en el caso de garantía. La alternativa es una nota de crédito más una venta nueva. (GS-P6)

### D5. Importaciones: ¿qué entra al costo del producto?

**Hoy entra:** FOB, flete, seguro, derechos de aduana, tasa de despacho, agente, almacén y transporte local, sin IGV. **No entra:** IGV, IPM, percepción, gastos bancarios, multas ni diferencia de cambio. (IM-P1)

### D6. Importaciones: ¿qué tipo de cambio se usa?

**Hoy:** el de venta de SUNAT, de la fecha de la DUA para la mercadería y de la fecha de cada comprobante para los gastos. ¿Los anticipos al proveedor fijan su propio tipo de cambio? (IM-P5)

### D7. Importaciones: si parte ya se vendió al cerrar el costo, ¿a dónde va la diferencia?

Ejemplo: llegaron 100 unidades, quedan 90 y el costo final sube S/ 150. **Hoy:** S/ 135 van al inventario y S/ 15 al costo de ventas del mes. (IM-P10)

## E. Personal y planilla

El sistema no calcula sueldos. Solo entrega un Excel con la asistencia y otro con las comisiones.

### E1. ¿El registro de asistencia del sistema puede ser el oficial?

Guarda entrada y salida, el trabajador puede consultarlo, no permite borrar marcas y se conserva 5 años. (AS-P1)

### E2. Refrigerio: ¿basta con descontar el programado?

**Hoy:** no se marca. Se descuentan 45 minutos en turnos de más de 6 horas. (AS-P6)

### E3. Feriados y horas extra: ¿le alcanza con recibir las horas?

**Hoy:** el Excel informa las horas trabajadas en feriado y las horas extra que pasan de 30 minutos, con la marca de si se autorizaron. El pago lo calcula usted. (AS-P9 y AS-P11)

### E4. ¿Qué día necesita cerradas la asistencia y las comisiones?

**Proponemos:** el día 5 del mes siguiente. Las comisiones se pagarían por planilla, como remuneración. ¿Está de acuerdo? (AS-P10 y CM-P10)

## F. Para un abogado, no para el contador

- **Plazo legal mínimo de garantía** por tipo de producto. El contador puede orientar. (GS-P2)
- **Productos en garantía que el cliente no recoge:** qué hacer después de 90 días. (GS-P12)
- **Términos del programa de puntos**, hoy en borrador. (`ESTADO.md`)

## Después de la reunión

1. Pasar cada respuesta a su documento, con fecha, en la sección «Revisión».
2. Si una respuesta cambia algo ya programado (sobre todo A11, C11 y la sección D), abrir una entrega aparte con sus casos.
3. Con C1 a C16 respondidas, cerrar la spec `contabilidad.md` y aprobar sus casos.

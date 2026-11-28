# API NUBEFACT \- PERCEPCIÓN

# BETA

## ***IMPORTANTE:***

Se envía a la misma ruta con el mismo token.

## ***OPERACIÓN 1: GENERAR COMPROBANTE DE PERCEPCIÓN CON JSON***

La explicación de la estructura y las validaciones de esta operación para ENVIAR y de RESPUESTA se detallan al final de este manual:

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "generar\_percepcion", 	"serie": "P001", 	"numero": "1", 	"cliente\_tipo\_de\_documento": 6, 	"cliente\_numero\_de\_documento": "20131312955", 	"cliente\_denominacion": "SUNAT", 	"cliente\_direccion": "LIMA", 	"cliente\_email": "", 	"cliente\_email\_1": "", 	"cliente\_email\_2": "", 	"fecha\_de\_emision": "2-02-2018", 	"moneda": "1", 	"tipo\_de\_tasa\_de\_percepcion": "1", 	"total\_percibido": "50", 	"total\_cobrado": "2550", 	"observaciones": "", 	"enviar\_automaticamente\_a\_la\_sunat": "true", 	"enviar\_automaticamente\_al\_cliente": "false", 	"codigo\_unico": "", 	"formato\_de\_pdf": "", 	"items": \[ 		{ 			"documento\_relacionado\_tipo": "01", 			"documento\_relacionado\_serie": "F001", 			"documento\_relacionado\_numero": "1", 			"documento\_relacionado\_fecha\_de\_emision": "13-01-2018", 			"documento\_relacionado\_moneda": "1", 			"documento\_relacionado\_total": "1000", 			"cobro\_fecha": "13-01-2018", 			"cobro\_numero": "1", 			"cobro\_total\_sin\_percepcion": "1000", 			"tipo\_de\_cambio": "1", 			"tipo\_de\_cambio\_fecha": "13-01-2018", 			"importe\_percibido": "20", 			"importe\_percibido\_fecha": "13-01-2018", 			"importe\_cobrado\_con\_percepcion": "1020" 		}, 		{ 			"documento\_relacionado\_tipo": "01", 			"documento\_relacionado\_serie": "F001", 			"documento\_relacionado\_numero": "2", 			"documento\_relacionado\_fecha\_de\_emision": "13-01-2018", 			"documento\_relacionado\_moneda": "2", 			"documento\_relacionado\_total": "500", 			"cobro\_fecha": "13-01-2018", 			"cobro\_numero": "1", 			"cobro\_total\_sin\_percepcion": "500", 			"tipo\_de\_cambio": "3", 			"tipo\_de\_cambio\_fecha": "13-01-2018", 			"importe\_percibido": "30", 			"importe\_percibido\_fecha": "13-01-2018", 			"importe\_cobrado\_con\_percepcion": "1530" 		} 	\] } | { 	"serie": "P001", 	"numero": 1, 	"enlace": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b", 	"enlace\_del\_pdf": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.pdf", 	"enlace\_del\_xml": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.xml", 	"enlace\_del\_cdr": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.cdr", 	"aceptada\_por\_sunat": true, 	"sunat\_description": "El Comprobante numero P001-1 ha sido aceptado", 	"sunat\_note": null, 	"sunat\_responsecode": "0", 	"sunat\_soap\_error": "" }  |

## ***ESTRUCTURA PARA DE ENVÍO CON JSON***

| CABECERA DEL DOCUMENTO |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| operación | Este valor siempre deberá ser exactamente "generar\_percepcion" | String | Obligatorio | \- |
| serie | Debe empezar con "P". | String | Obligatorio | 4 exactos |
| número | Número correlativo del documento, sin ceros a la izquierda | Integer | Obligatorio | 1 hasta 8 |
| cliente\_tipo\_de\_documento | Tiene que ser 6\. Sólo se pueden emitir a entidades con RUC. 6 \= RUC \- REGISTRO ÚNICO DE CONTRIBUYENTE | Integer | Obligatorio | 1 exacto |
| cliente\_numero\_de\_documento | Ejemplo: RUC del CLIENTE, número de DNI, Etc. | String | Obligatorio | 1 hasta 15 |
| cliente\_denominacion | Razón o nombre completo del CLIENTE. | String | Obligatorio | 1 hasta 100 |
| cliente\_direccion | Dirección completa. | String | Obligatorio | 1 hasta 100 |
| cliente\_email | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| cliente\_email\_1 | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| cliente\_email\_2 | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| fecha\_de\_emision | Debe ser la fecha actual. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| moneda | Siempre debe ser 1 que equivale a SOLES | String | Obligatorio | 1 exacto |
| tipo\_de\_tasa\_de\_percepcion | Debe tener el valor 1, 2 o 3 según la siguiente descripción: 1 \= **TASA 2%,** PERCEPCIÓN VENTA INTERNA  2 \= **TASA 1%,** PERCEPCIÓN A LA ADQUISICIÓN DE COMBUSTIBLE 3 \= **TASA 0.5%,** PERCEPCIÓN REALIZADA AL AGENTE DE PERCEPCIÓN CON TASA ESPECIAL | String | Obligatorio | 1 exacto |
| total\_percibido | Sumatoria de “importe\_percibido” de todos los ITEMS | Numeric | Obligatorio | 1 hasta  12 enteros con 2 decimales |
| total\_cobrado | Sumatoria de “importe\_cobrado\_con\_percepcion” de todos los ITEMS | Numeric | Obligatorio | 1 hasta  12 enteros con 2 decimales |
| observaciones | Texto de 0 hasta 1000 caracteres. Si se desea saltos de línea para la representación impresa o PDF usar \<br\>.  Ejemplo: XXXXX \<br\> YYYYYY | Text | Opcional | Hasta 5 |
| enviar\_automaticamente\_a\_la\_sunat | false \= FALSO (En minúsculas) true \= VERDADERO (En minúsculas) | Boolean | Condicional | Hasta 5 |
| enviar\_automaticamente\_al\_cliente | false \= FALSO (En minúsculas) true \= VERDADERO (En minúsculas) | Boolean | Condicional | Hasta 5 |
| codigo\_unico | Usarlo sólo si deseas que controlemos la generación de documentos. Código único generado y asignado por tu sistema. Por ejemplo puede estar compuesto por el tipo de documento, serie y número correlativo. | String | Opcional | 1 hasta 20 |
| formato\_de\_pdf | DESHABILITADO por el momento. Siempre se genera en A4. | \- | \- | \- |
| items | Permite items anidados, se refiere a los ITEMS o LÍNEAS del comprobante, el detalle en un cuadro más abajo. | \- | \- | \- |

| PARA ITEMS O LÍNEAS DEL DOCUMENTO |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| documento\_relacionado\_tipo | Tipo de COMPROBANTE que desea generar “01” \= FACTURA" ‘03” \= BOLETA" ‘07” \= NOTA DE CRÉDITO" ‘08” \= NOTA DE DÉBITO" | String | Obligatorio | 2 exactos |
| documento\_relacionado\_serie | Serie del documento relacionado | String | Obligatorio | 4 exactos |
| documento\_relacionado\_numero | Número del documento relacionado | Integer | Obligatorio | 1 hasta 8 |
| documento\_relacionado\_fecha\_de\_emision | Fecha del documento relacionado. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| documento\_relacionado\_moneda | De necesitar más monedas no dude en contactarse con nosotros. 1 \= SOLES" 2 \= DÓLARES" 3 \= EUROS" | Integer | Obligatorio | 1 exacto |
| documento\_relacionado\_total | Ejemplo: 1305.05 | Numeric | Obligatorio | 1 hasta  12 enteros con 2 decimales |
| cobro\_fecha | Fecha de cobro del documento relacionado. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| cobro\_numero | Número correlativo del pago. Empieza desde el 1\. Ejemplo: 1 (si es un solo pago o primer pago). 2 (si es segundo pago) 3 (si es tercer pago) | Numeric | Obligatorio | 1 exacto |
| cobro\_total\_sin\_percepcion | Ejemplo: 1305.05 | Numeric | Obligatorio | 1 hasta  12 enteros con 2 decimales |
| tipo\_de\_cambio | Ejemplo: 3.421 | Numeric | Condicional | 1 entero con  3 decimales |
| tipo\_de\_cambio\_fecha | Fecha del tipo de cambio usado. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| importe\_percibido | Ejemplo: 1305.05 | Numeric | Condicional | 1 hasta  12 enteros con 2 decimales |
| importe\_percibido\_fecha | Fecha del importe percibido. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| importe\_cobrado\_con\_percepcion | Ejemplo: 1305.05 | Numeric | Condicional | 1 hasta  12 enteros con 2 decimales |

## ***ESTRUCTURA DE RESPUESTA DE NUBEFACT PARA FACTURAS, BOLETAS, NOTAS***

| ESTRUCTURAS DE JSON DE RESPUESTA DE NUBEFACT PARA FACTURAS, BOLETAS Y NOTAS |  |  |
| :---- | :---- | :---- |
| ATRIBUTO | VALOR | TIPO DE DATO |
| serie | Serie de documento generado. | String |
| numero | Número de documento generado. | Integer |
| enlace | ENLACE único asignado por NUBEFACT. Para ver el PDF puedes agregar la extensión .pdf, ejemplo: https\://www\.nubefact.com/percepcion/xxxxxxxx**.pdf** | String |
| enlace\_del\_pdf | Recibirás el link completo del PDF ya generado: https\://www\.nubefact.com/percepcion/xxxxxxxx**.pdf** | Text |
| enlace\_del\_xml | Recibirás el link completo del XML ya generado: https\://www\.nubefact.com/percepcion/xxxxxxxx**.xml** | Text |
| enlace\_del\_cdr | Recibirás el link completo el CDR (Constancia de Recepción de SUNAT) si la SUNAT ya respondió: https\://www\.nubefact.com/percepcion/xxxxxxxx**.cdr** | Text |
| aceptada\_por\_sunat | false \= FALSO (En minúsculas) true \= VERDADERO (En minúsculas) | Boolean |
| sunat\_description | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_note | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_responsecode | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_soap\_error | Otros errores que imposibilitan el envío a la SUNAT | String |

## 

## 

## ***OPERACIÓN 2: CONSULTAR PERCEPCIÓN***

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "consultar\_percepcion", 	"serie": "P001", 	"numero": "1" } | { 	"serie": "P001", 	"numero": 1, 	"enlace": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b", 	"enlace\_del\_pdf": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.pdf", 	"enlace\_del\_xml": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.xml", 	"enlace\_del\_cdr": "http\://www\.nubefact.com/percepcion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.cdr", 	"aceptada\_por\_sunat": true, 	"sunat\_description": "El Comprobante numero P001-1 ha sido aceptado", 	"sunat\_note": null, 	"sunat\_responsecode": "0", 	"sunat\_soap\_error": "" }  |

## 

## ***OPERACIÓN 3: GENERAR REVERSIÓN DE UNA PERCEPCIÓN***

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "generar\_reversion\_percepcion", 	"serie": "P001", 	"numero": "1" } | { 	"serie": "P001", 	"numero": 1, 	"enlace": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b", 	"enlace\_del\_pdf": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.pdf", 	"enlace\_del\_xml": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.xml", 	"enlace\_del\_cdr": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.cdr", 	"aceptada\_por\_sunat": true, 	"sunat\_description": "El Comprobante numero P001-1 ha sido aceptado", 	"sunat\_note": null, 	"sunat\_responsecode": "0", 	"sunat\_soap\_error": "" }  |

## 

## ***OPERACIÓN 4: CONSULTAR REVERSIÓN DE UNA PERCEPCIÓN***

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "consultar\_reversion\_percepcion", 	"serie": "P001", 	"numero": "1",         "motivo": "ERROR" } | { 	"serie": "P001", 	"numero": 1, 	"enlace": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b", 	"enlace\_del\_pdf": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.pdf", 	"enlace\_del\_xml": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.xml", 	"enlace\_del\_cdr": "http\://www\.nubefact.com/see\_perception\_reversion/ad7c6bbb-3183-4177-aeda-17e07bad1811-7a44ad83-c09e-407b-a099-10830eed7b0b.cdr", 	"aceptada\_por\_sunat": true, 	"sunat\_description": "El Resumen de Percepciones PP-20230720-1 ha sido ACEPTADA", 	"sunat\_note": null, 	"sunat\_responsecode": "0", 	"sunat\_soap\_error": "" }  |

## 
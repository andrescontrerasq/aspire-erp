# API NUBEFACT

## GUÍA DE REMISIÓN

## GRE REMITENTE Y TRANSPORTISTA

| NUEVAS GUÍAS DESDE EL 1 DIC 2022 Para generar el PDF en las Guías de Remisión se requiere que la Sunat la acepte primero.  Después de usar la operación 'generar\_guia' usa la operación 'consultar\_guia' para obtener el PDF o CDR. La Sunat puede tomar un tiempo en aceptarla. |
| :---: |

LISTA DE CAMBIOS	

| FECHA | VERSIÓN | DESCRIPCIÓN |
| :---- | :---- | :---- |
| 30/11/2022 | 1.1 | Cambio en la respuesta de Sunat. Para generar Guías se necesitan DOS PASOS. MUY IMPORTANTE: PASO 1\) Enviar la Guía con la operación "generar\_guia" (NO se generará un PDF ni XML). PASO 2\) Consultar la Guía con la operación "consultar\_guia", si la Sunat acepta la Guías se generará un PDF, XML y CRD en la respuesta. Esto podría tomar segundos o minutos. |
| 3/12/2022 | 1.2 | Información para descargar GRE desde la misma Sunat. Dar de baja una GRE desde la Sunat con Clave Sol |
| 17/12/2022 | 1.3 | Generar GRE Transportista. Las GRE ahora se pueden probar en **modo DEMO**. Se adjunta en ejemplo en JSON. |
| 20/09/2023 | 1.4 | Documento relacionado a la guía de Remisión |
| 30/11/2023 | 1.5 | Vehículos Secundarios y Conductores Secundarios.  |
| 01/12/2023  | 1.6  | Se agrega el indicador SUNAT\_Envio\_IndicadorTrasladoVehiculoM1L  |
| 01/06/2026  | 1.7 | Se agrega el nuevo campo **“Fecha de entrega de bienes al transportista” para GRE Remitente** |

## ***AUTENTICACIÓN***

Nuestro servicio está protegido para evitar intrusos.  
Lo primero que debes saber es que para usar nuestra API debes autenticarte o loguearte. Para ello necesitas DOS datos: una RUTA y un TOKEN.

RUTA: Cada cliente tiene una RUTA distinta y única.

* EJEMPLO (Versión ONLINE): [https\://api.nubefact.com/api/v1/48239908-7ae7-4353-824d-071765d4](https://www.nubefact.com/api/v1/48239908-7ae7-4353-824d-071765d4)  
* EJEMPLO RESELLER: [https\://api.pse.pe/api/v1/48239908-7ae7-4353-824d-071765d4](https://api.pse.pe/api/v1/48239908-7ae7-4353-824d-071765d4)

TOKEN: Puedes tener uno o varios TOKEN.

* EJEMPLO: 1c4239064a3f441880d7ced75eea4383b831c0bf26944169b

Estos datos los podemos conseguir en tu cuenta en NUBEFACT o RESELLER.

## ***CONSEGUIR UNA CUENTA DEMO EN NUBEFACT***

Sigue los siguiente pasos:

* Regístrate gratis en [www\.nubefact.com/register](http://www.nubefact.com/register) o ingresar a tu cuenta en tuempresa.pse.pe (Reseller)  
* Ir la opción **API (Integración)**. Si la opción API (Integración) no está activada generar un Ticket de atención en [ayuda.nubefact.com](https://ayuda.nubefact.com/)

## ***CÓMO USAR LA RUTA Y EL TOKEN***

Para usar la RUTA y el TOKEN tener en cuenta lo siguiente:

1. Todas las solicitudes se hacen vía **POST** a la RUTA, ejemplo: [https\://www\.nubefact.com/api/v1/48239908-7ae7-071765d4](https://www.nubefact.com/api/v1/48239908-7ae7-071765d4)  
2. Debes enviar en el HEADER de tu solicitud lo siguiente:

   Authorization                  8d19d8c7c1f6402687720eab85cd57a54f5a7a3fa163476bbcf381ee2b5e0c69

   **Content-Type                application/json**

3. Adjuntar en el CUERPO o BODY el archivo JSON  
4. Recibirás una respuesta inmediatamente.

## ***HERRAMIENTAS PARA LA RUTA Y EL TOKEN:***

Para hacer PRUEBAS de RECOMENDAMOS usar:

* INSOMNIA: Un probador de API gratuito [https\://insomnia.rest/](https://insomnia.rest/)  
* JSONLINT: Para comprobar que el archivo JSON fue construido correctamente [https\://jsonlint.com/](https://jsonlint.com/)

## 

## ***OPERACIÓN: GENERAR GRE REMITENTE***

La explicación de la estructura y las validaciones de esta operación para ENVIAR y de RESPUESTA se detallan al final de este manual:

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "generar\_guia", 	"tipo\_de\_comprobante": 7, 	"serie": "TTT1", 	"numero": "1", 	"cliente\_tipo\_de\_documento": 6, 	"cliente\_numero\_de\_documento": "20600695771", 	"cliente\_denominacion": "NUBEFACT SA", 	"cliente\_direccion": "MIRAFLORES LIMA", 	"cliente\_email": "demo@gmail.com", 	"cliente\_email\_1": "", 	"cliente\_email\_2": "", 	"fecha\_de\_emision": "01-06-2026", 	"observaciones": "observaciones", 	"motivo\_de\_traslado": "01", 	"peso\_bruto\_total": "1", 	"peso\_bruto\_unidad\_de\_medida": "KGM", 	"numero\_de\_bultos": "1", 	"tipo\_de\_transporte": "01", 	"fecha\_de\_inicio\_de\_traslado": "01-06-2026",         "fecha\_de\_entrega\_al\_transportista": "01-07-2026", 	"transportista\_documento\_tipo": "6", 	"transportista\_documento\_numero": "20600695771", 	"transportista\_denominacion": "NUBEFACT SA", 	"transportista\_placa\_numero": "ABC444", 	"conductor\_documento\_tipo": "1", 	"conductor\_documento\_numero": "XXXXXXXX", 	"conductor\_nombre": "JORGE", 	"conductor\_apellidos": "LOPEZ", 	"conductor\_numero\_licencia": "QXXXXXXXX", 	"punto\_de\_partida\_ubigeo": "151021", 	"punto\_de\_partida\_direccion": "DIRECCION PARTIDA", 	"punto\_de\_partida\_codigo\_establecimiento\_sunat": "0000", 	"punto\_de\_llegada\_ubigeo": "211101", 	"punto\_de\_llegada\_direccion": "DIRECCION LLEGADA", 	"punto\_de\_llegada\_codigo\_establecimiento\_sunat": "0000", 	"enviar\_automaticamente\_al\_cliente": "false", 	"formato\_de\_pdf": "", 	"items": \[ 		{ 			"unidad\_de\_medida": "NIU", 			"codigo": "001", 			"descripcion": "DETALLE DEL PRODUCTO 1", 			"cantidad": "1" 		}, 		{ 			"unidad\_de\_medida": "NIU", 			"codigo": "002", 			"descripcion": "DETALLE DEL PRODUCTO 2", 			"cantidad": "1" 		} 	\], 	"documento\_relacionado": \[ 		{ 			"tipo": "01", 			"serie": "F001", 			"numero": "1" 		}, 		{ 			"tipo": "01", 			"serie": "F001", 			"numero": "2" 		} 	\], 	"vehiculos\_secundarios": \[ 		{ 			"placa\_numero": "ABC445"		}, 		{ 			"placa\_numero": "ABC446"		} 	\], 	          "conductores\_secundarios":\[ 		{ 		        "documento\_tipo": "1", 	                "documento\_numero": "06123457", 	                "nombre": "LUIS", 	                "apellidos": "FERNANDEZ", 	                "numero\_licencia": "QXXXXXXXZ"		 	  },{ 	 	        "documento\_tipo": "1", 	                "documento\_numero": "06123458", 	                "nombre": "JORGE", 	                "apellidos": "QUISPE", 	                "numero\_licencia": "QXXXXXXAZ"		 	  } 	\] } | { 	"nota\_importante": "Para generar el PDF en las Guías de Remisión se requiere que la Sunat la acepte primero. Usa la operación 'consultar\_guia' para obtener el PDF o CDR. La Sunat puede tomar un tiempo en aceptarla.", 	"tipo\_de\_comprobante": 7, 	"serie": "TTT1", 	"numero": 1, 	"enlace": "", 	"aceptada\_por\_sunat": false, 	"sunat\_description": null, 	"sunat\_note": null, 	"sunat\_responsecode": null, 	"sunat\_soap\_error": null, 	"pdf\_zip\_base64": "", 	"xml\_zip\_base64": "", 	"cdr\_zip\_base64": "", 	"cadena\_para\_codigo\_qr": "", 	"enlace\_del\_pdf": "", 	"enlace\_del\_xml": "", 	"enlace\_del\_cdr": "" }  |

## 

## ***OPERACIÓN: GENERAR GRE TRANSPORTISTA***

La explicación de la estructura y las validaciones de esta operación para ENVIAR y de RESPUESTA se detallan al final de este manual:

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "generar\_guia", 	"tipo\_de\_comprobante": 8, 	"serie": "VVV1", 	"numero": "1", 	"cliente\_tipo\_de\_documento": 6, 	"cliente\_numero\_de\_documento": "20600695771", 	"cliente\_denominacion": "NUBEFACT SA", 	"cliente\_direccion": "MIRAFLORES LIMA", 	"cliente\_email": "demo@gmail.com", 	"cliente\_email\_1": "", 	"cliente\_email\_2": "", 	"fecha\_de\_emision": "01-06-2026", 	"observaciones": "observaciones", 	"peso\_bruto\_total": "1", 	"peso\_bruto\_unidad\_de\_medida": "KGM", 	"fecha\_de\_inicio\_de\_traslado": "01-06-2026",         "fecha\_de\_entrega\_al\_transportista": "01-07-2026", 	"transportista\_placa\_numero": "ABC444", 	"conductor\_documento\_tipo": "7", 	"conductor\_documento\_numero": "XXXXXXXX", 	"conductor\_nombre": "JORGE", 	"conductor\_apellidos": "LOPEZ", 	"conductor\_numero\_licencia": "QXXXXXXXX", 	"destinatario\_documento\_tipo": "7", 	"destinatario\_documento\_numero": "87654321", 	"destinatario\_denominacion": "DESTINATARIO", 	"punto\_de\_partida\_ubigeo": "151021", 	"punto\_de\_partida\_direccion": "DIRECCION PARTIDA", 	"punto\_de\_partida\_codigo\_establecimiento\_sunat": "0000", 	"punto\_de\_llegada\_ubigeo": "211101", 	"punto\_de\_llegada\_direccion": "DIRECCION LLEGADA", 	"punto\_de\_llegada\_codigo\_establecimiento\_sunat": "0000", 	"enviar\_automaticamente\_al\_cliente": "false", 	"formato\_de\_pdf": "", 	"items": \[ 		{ 			"unidad\_de\_medida": "NIU", 			"codigo": "001", 			"descripcion": "DETALLE DEL PRODUCTO 1", 			"cantidad": "1" 		}, 		{ 			"unidad\_de\_medida": "NIU", 			"codigo": "002", 			"descripcion": "DETALLE DEL PRODUCTO 2", 			"cantidad": "1" 		} 	\], 	"documento\_relacionado": \[ 		{ 			"tipo": "01", 			"serie": "F001", 			"numero": "1" 		}, 		{ 			"tipo": "01", 			"serie": "F001", 			"numero": "2" 		} 	\],         "vehiculos\_secundarios": \[                 {                          "placa\_numero": "ABC445",                          "tuc": "ABC321981R"                   },                  {                          "placa\_numero": "ABC446",                          "tuc": "ABC321981S"                   }         \],              "conductores\_secundarios":\[                {                          "documento\_tipo": "1",                          "documento\_numero": "06123457",                          "nombre": "LUIS",                          "apellidos": "FERNANDEZ",                          "numero\_licencia": "QXXXXXXXZ"           },      {                          "documento\_tipo": "1",                          "documento\_numero": "06123458",                          "nombre": "JORGE",                          "apellidos": "QUISPE",                          "numero\_licencia": "QXXXXXXAZ"           }    \] } | { 	"nota\_importante": "Para generar el PDF en las Guías de Remisión se requiere que la Sunat la acepte primero. Usa la operación 'consultar\_guia' para obtener el PDF o CDR.", 	"tipo\_de\_comprobante": 8, 	"serie": "VVV1", 	"numero": 1, 	"enlace": "", 	"aceptada\_por\_sunat": false, 	"sunat\_description": null, 	"sunat\_note": null, 	"sunat\_responsecode": null, 	"sunat\_soap\_error": null, 	"pdf\_zip\_base64": "", 	"xml\_zip\_base64": "", 	"cdr\_zip\_base64": "", 	"cadena\_para\_codigo\_qr": "", 	"enlace\_del\_pdf": "", 	"enlace\_del\_xml": "", 	"enlace\_del\_cdr": "" }  |

## 

## ***ESTRUCTURA PARA GENERAR GUÍA DE REMISIÓN REMITENTE***

| CABECERA DEL DOCUMENTO |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| operación | Este valor siempre deberá ser "generar\_guia" exactamente. | String | Obligatorio | 11 exactos |
| tipo\_de\_comprobante | Tipo de COMPROBANTE que desea generar: 7 \= GUÍA REMISIÓN REMITENTE 8 \= GUÍA REMISIÓN TRANSPORTISTA | Integer | Obligatorio | 1 exacto |
| serie | Para GRE Remitente: debe empezar con "T" (Ejm: TTT1) Para GRE Transportista: debe empezar con "V" (Ejm: VVV1) | String | Obligatorio | 4 exactos |
| número | Número correlativo del documento, sin ceros a la izquierda | Integer | Obligatorio | 1 hasta 8 |
| cliente\_tipo\_de\_documento | 6 \= RUC \- REGISTRO ÚNICO DE CONTRIBUYENTE 1 \= DNI \- DOC. NACIONAL DE IDENTIDAD 4 \= CARNET DE EXTRANJERÍA 7 \= PASAPORTE A \= CÉDULA DIPLOMÁTICA DE IDENTIDAD 0 \= NO DOMICILIADO, SIN RUC (EXPORTACIÓN) Para GRE Remitente: este campo se refiere al Destinatario. Para GRE Transportista: este campo se refiere al Remitente. | Integer | Obligatorio | 1 exacto |
| cliente\_numero\_de\_documento | Ejemplo: RUC del CLIENTE, número de DNI, Etc. | String | Obligatorio | 1 hasta 15 |
| cliente\_denominacion | Razón o nombre completo del CLIENTE. | String | Obligatorio | 1 hasta 100 |
| cliente\_direccion | Dirección completa. | String | Obligatorio | 1 hasta 100 |
| cliente\_email | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| cliente\_email\_1 | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| cliente\_email\_2 | Dirección de email debe ser válido. | String | Opcional | 1 hasta 250 |
| fecha\_de\_emision | Debe ser la fecha actual. Formato DD-MM-AAAA**Importante:** **Como máximo puede emitir con 1 día anterior a la fecha actual.** Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| observaciones | Texto de 0 hasta 1000 caracteres. Si se desea saltos de línea para la representación impresa o PDF usar \<br\>.  Ejemplo: XXXXX \<br\> YYYYYY | Text | Opcional | Hasta 5 |
| motivo\_de\_traslado | Solo para GRE REMITENTE: "01" \= "VENTA" "14" \= "VENTA SUJETA A CONFIRMACION DEL COMPRADOR" "02" \= "COMPRA" "04" \= "TRASLADO ENTRE ESTABLECIMIENTOS DE LA MISMA EMPRESA" "18" \= "TRASLADO EMISOR ITINERANTE CP" "08" \= "IMPORTACION" "09" \= "EXPORTACION" "13" \= "OTROS" “05” \= “CONSIGNACION” “17” \= “TRASLADO DE BIENES PARA TRANSFORMACION”“03” \= “VENTA CON ENTREGA A TERCEROS” “06” \= “DEVOLUCION” “07” \= “RECOJO DE BIENES TRANSFORMADOS” | String | Obligatorio | 2 exactos |
| motivo\_de\_traslado\_otros\_descripcion | Solo se aplica para Motivo de traslado: “13” \- OTROS Descripción adicional alfanumérico con espaciados simples. | String | Opcional | Hasta 70 caracteres. |
| documento\_relacionado\_codigo  | **Solo para motivo de traslado importación ó exportación)** 50 \= "Declaración Aduanera de Mercancías"52 \= "Declaración Simplificada (DS)" **CÓDIGO DAM o DS** \* Enviar primero la SERIE del código DAM o DS hasta 4 dígitos numéricos. \* Posteriormente enviar el código DAM o DS.  **IMPORTANTE:** Si el motivo de traslado es IMPORTACIÓN debe registrar el siguiente formato en el formulario del código DAM o DS. **a)** Si el tipo de documento relacionado es 50 \- Declaración Aduanera de Mercancías el formato sería: xxxx(serie)/xxx-xxxx-10-xxxxxx(DAM) Ejemplo: 1/123-1234-10-123456 **b)** Si el tipo de documento relacionado es 52 \- Declaración Simplificada (DS) el formato sería: xxxx(serie)/xxx-xxxx-18-xxxxxx(DS) Ejemplo: 1/123-1234-18-123456 \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ Si el motivo de traslado es EXPORTACIÓN debe registrar el siguiente formato en el formulario del código DAM o DS. **a)** Si el tipo de documento relacionado es 50 \- Declaración Aduanera de Mercancías el formato sería: xxxx(serie)/xxx-xxxx-40-xxxxxx(DAM) Ejemplo: 1/123-1234-40-123456 **b)** Si el tipo de documento relacionado es 52 \- Declaración Simplificada (DS) el formato sería: xxxx(serie)/xxx-xxxx-48-xxxxxx(DS) Ejemplo: 1/123-1234-48-123456  | String | Condicional | 2 exactos |
| peso\_bruto\_total | En KILOGRAMOS, ejemplo: 4.00 Importante: debe ser mayor a “0”. | Decimal | Obligatorio | 1 hasta  12 enteros, hasta con  10 decimales |
| peso\_bruto\_unidad\_de\_medida  | Código de la unidad de medida, solo se aceptan: KGM \= “Kilogramos”óTNE \= “Toneladas” | String | Obligatorio | 3 dígitos. |
| numero\_de\_bultos | Sólo para GRE Remitente Cantidad de bultos. Importante: debe ser numérico (entero) | Decimal | Obligatorio | 1 hasta  6 enteros |
| tipo\_de\_transporte | Sólo para GRE Remitente "01" \= "TRANSPORTE PÚBLICO" "02" \= "TRANSPORTE PRIVADO" | String | Obligatorio | 2 exactos |
| fecha\_de\_inicio\_de\_traslado | Para GRE Remitente y Transportista Fecha de inicio del traslado. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio | 10 exactos |
| fecha\_de\_entrega\_al\_transportista | Para GRE Remitente Solo para “TRANSPORTE PÚBLICO” \= 01 Fecha de inicio del traslado. Formato DD-MM-AAAA Ejemplo: 10-05-2017 | Date | Obligatorio |  |
| transportista\_documento\_tipo | Sólo para GRE Remitente 6 \= RUC \- REGISTRO ÚNICO DE CONTRIBUYENTE Sólo cuando 'tipo\_de\_transporte' es "01" | Integer | Condicional | 1 exacto |
| transportista\_documento\_numero | Sólo para GRE Remitente Ejemplo: RUC del CLIENTE Sólo cuando 'tipo\_de\_transporte' es "01" | String | Condicional | 11 exacto |
| transportista\_denominacion | Sólo para GRE Remitente Razón o nombre completo del TRANSPORTISTA. Sólo cuando 'tipo\_de\_transporte' es "01" | String | Condicional | 1 hasta 100 |
| transportista\_placa\_numero | Para GRE Remitente y Transportista Ejemplo: ABC321 (no deben ser ceros ni debe tener guiones) | String | Obligatorio | 6 hasta 8 |
| tuc\_vehiculo\_principal | Para GRE TransportistaTarjeta Única de Circulación Electrónica o Certificado de Habilitación vehicular Ejemplo: ABC321981R (Solo se permite mayúsculas y números alfanumérico sin guiones o cualquier otro caracter) | String | Opcional | 10 hasta 15 dígitos. |
| conductor\_documento\_tipo | 1 \= DNI \- DOC. NACIONAL DE IDENTIDAD 4 \= CARNET DE EXTRANJERÍA 7 \= PASAPORTE A \= CÉDULA DIPLOMÁTICA DE IDENTIDAD 0 \= NO DOMICILIADO, SIN RUC (EXPORTACIÓN) Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | Integer | Condicional | 1 exacto |
| conductor\_documento\_numero | Ejemplo: Número de DNI, Etc. Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | String | Condicional | 1 hasta 15 |
| conductor\_denominacion | Razón o nombre completo del CONDUCTOR. Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | String | Condicional | 1 hasta 100 |
| conductor\_nombre | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | String | Condicional | Hasta 250 |
| conductor\_apellidos | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | String | Condicional | Hasta 250 |
| conductor\_numero\_licencia | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". Para GRE Transportista: dato obligatorio. | String | Condicional | 9 hasta 10 |
| destinatario\_documento\_tipo | A quién va dirigido el envío Sólo para GRE Transportista 6 \= RUC \- REGISTRO ÚNICO DE CONTRIBUYENTE 1 \= DNI \- DOC. NACIONAL DE IDENTIDAD 4 \= CARNET DE EXTRANJERÍA 7 \= PASAPORTE A \= CÉDULA DIPLOMÁTICA DE IDENTIDAD 0 \= NO DOMICILIADO, SIN RUC (EXPORTACIÓN) | String | Condicional | 1 exacto |
| destinatario\_documento\_numero | Sólo para GRE Transportista | String | Condicional | 1 hasta 15 |
| destinatario\_denominacion | Sólo para GRE Transportista | String | Condicional | 1 hasta 100 |
| mtc | Solo se permite Alfanumérico Mayúsculas. | String | Opcional | Hasta 20  |
| sunat\_envio\_indicador | **GRE Transportista** 01 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Remitente 02 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Subcontratador 03 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Tercero 04 \= SUNAT\_Envio\_IndicadorRetornoVehiculoEnvaseVacio 05 \= SUNAT\_Envio\_IndicadorRetornoVehiculoVacio 06 \= SUNAT\_Envio\_IndicadorTrasporteSubcontratado **GRE Remitente** 04 \= SUNAT\_Envio\_IndicadorRetornoVehiculoEnvaseVacio 05 \= SUNAT\_Envio\_IndicadorRetornoVehiculoVacio 06 \= SUNAT\_Envio\_IndicadorTrasladoVehiculoM1L 07 \= SUNAT\_Envio\_IndicadorVehiculoConductoresTransp  | String | Opcional | 2 exactos |
| subcontratador\_documento\_tipo | Solo se aplica si **"sunat\_envio\_indicador"** es 02 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Subcontratador Solo se acepta el tipo de documento **6 \=  RUC** | Integer | Condicional | 1 exacto |
| subcontratador\_documento\_numero | Solo se aplica si **"sunat\_envio\_indicador"** es 02 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Subcontratador | String | Condicional | 11 caracteres exactos |
| subcontratador\_denominacion | Solo se aplica si **"sunat\_envio\_indicador"** es 02 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Subcontratador | String | Condicional | hasta 250 |
| pagador\_servicio\_documento\_tipo\_identidad | Solo se aplica si **“sunat\_envio\_indicador”** es 03 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Tercero 6 \= RUC \- REGISTRO ÚNICO DE CONTRIBUYENTE 1 \= DNI \- DOC. NACIONAL DE IDENTIDAD 4 \= CARNET DE EXTRANJERÍA 7 \= PASAPORTE A \= CÉDULA DIPLOMÁTICA DE IDENTIDAD 0 \= NO DOMICILIADO, SIN RUC (EXPORTACIÓN)  | String | Condicional | 1 exacto |
| pagador\_servicio\_documento\_numero\_identidad | Solo se aplica si **“sunat\_envio\_indicador”** es 03 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Tercero | String | Condicional | Hasta 15  |
| pagador\_servicio\_denominacion | Solo se aplica si **“sunat\_envio\_indicador”** es 03 \= SUNAT\_Envio\_IndicadorPagadorFlete\_Tercero | String | Condicional | Hasta 250 |
| punto\_de\_partida\_ubigeo | Usar la siguiente tabla según corresponda: [https\://drive.google.com/open?id=1-aHRVG5c5-IUkTC\_jOJ4ktna6MCR86rK8Bc7AwW2whA](https://drive.google.com/open?id=1-aHRVG5c5-IUkTC_jOJ4ktna6MCR86rK8Bc7AwW2whA) | String | Obligatorio | Hasta 6 |
| punto\_de\_partida\_direccion | Dirección exacta | String | Obligatorio | Hasta 150 |
| punto\_de\_partida\_codigo\_establecimiento\_sunat | Para los motivos de traslado con código 04, 18Ejemplo: “0000” | String | Condicional | 4 exactos |
| punto\_de\_llegada\_ubigeo | Usar la siguiente tabla según corresponda: [https\://drive.google.com/open?id=1-aHRVG5c5-IUkTC\_jOJ4ktna6MCR86rK8Bc7AwW2whA](https://drive.google.com/open?id=1-aHRVG5c5-IUkTC_jOJ4ktna6MCR86rK8Bc7AwW2whA) | String | Obligatorio | Hasta 6 |
| punto\_de\_llegada\_direccion | Dirección exacta | String | Obligatorio | Hasta 150 |
| punto\_de\_llegada\_codigo\_establecimiento\_sunat | Para los motivos de traslado con código 04, 18Ejemplo: “0000” | String | Condicional | 4 exactos |
| enviar\_automaticamente\_al\_cliente | false \= FALSO (En minúsculas) true \= VERDADERO (En minúsculas) Se envía sólo si la GRE fue aceptada por la Sunat. | Boolean | Condicional | Hasta 5 |
| formato\_de\_pdf | Formato de PDF que se desea generar para la representación, si se deja en blanco se genera el formato definido por defecto en NUBEFACT. Se puede elegir entre A4 o TICKET. | String | Opcional | 2 hasta 5 |
| items | Permite items anidados, se refiere a los ITEMS o LÍNEAS del comprobante, el detalle en un cuadro más abajo. | \- | \- | \- |
| documento\_relacionado | Permite documentos anidados, se refiere a los Documentos que van relacionados a una Guia, el detalle en un cuadro más abajo | \- | \- | \- |

| PARA ITEMS O LÍNEAS DEL DOCUMENTO |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| unidad\_de\_medida | NIU \= PRODUCTO ZZ \= SERVICIO Si necesitas más unidades de medida, debes crearlas primeramente en tu cuenta de NUBEFACT para que estén disponibles.En caso de que el motivo sea **Importación** o **Exportación** debe usar las unidades de medida del **Catálogo 65 de la SUNAT:  Código de unidades de medida (para uso solo para la GRE en DAM o DS)https\://cpe.sunat.gob.pe/node/116** | String | Obligatorio | 2 hasta 5 |
| codigo | Código interno del producto o servicio, asignado por ti. Ejemplo: C001 | String | Opcional | 1 hasta 250 |
| descripcion | Descripción del producto o servicio. Ejemplo: SERVICIO DE REPARACIÓN DE PC, ETC. | Text | Obligatorio | 1 hasta 250 |
| cantidad | Ejemplo: 1.215 | Numeric | Obligatorio | 1 hasta  12 enteros, hasta con  10 decimales |
| codigo\_dam | **Solo para motivo de traslado exportación o importación:****a) Ejemplo (DAM):**xxxx(serie)/xxx-xxxx-10-xxxxxx(DAM)  1/123-1234-10-123456 **b) Ejemplo (DS):** xxxx(serie)/xxx-xxxx-18-xxxxxx(DS)  1/123-1234-18-123456 | String | Condicional | 23 caracteres |

| PARA DOCUMENTOS RELACIONADOS AL DOCUMENTO |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| tipo | 01 \= Factura  03 \= Boleta de Venta 09 \= Guía de Remisión Remitente 31 \= Guía de Remisión Transportista  | Integer | Obligatorio | 2 exactos |
| serie | Serie del Documento relacionado  Ejemplo F001, B001 | String | Obligatorio | 4 exactos |
| número | Número correlativo del documento, sin ceros a la izquierda Ejemplo 1, 10, 100 | Integer | Obligatorio | 1 hasta 8 |

| PARA VEHÍCULOS SECUNDARIOS \- OPCIONAL (Máximo hasta 2 vehículos) |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| placa\_numero | Para GRE Remitente y Transportista Ejemplo: ABC321 (no deben ser ceros ni debe tener guiones) | String | Obligatorio | 6 hasta 8 |
| tuc | Para GRE TransportistaTarjeta Única de Circulación Electrónica o Certificado de Habilitación vehicular Ejemplo: ABC321981R (Solo se permite mayúsculas y números alfanumérico sin guiones o cualquier otro caracter) | String | Opcional | 10 hasta 15 dígitos. |

| PARA CONDUCTORES SECUNDARIOS \- OPCIONAL (Máximo hasta 2 Conductores) |  |  |  |  |
| :---- | :---- | :---- | :---- | :---- |
| **ATRIBUTO** | **VALOR** | **TIPO DE DATO** | **REQUISITO** | **LONGITUD** |
| documento\_tipo | 1 \= DNI \- DOC. NACIONAL DE IDENTIDAD 4 \= CARNET DE EXTRANJERÍA 7 \= PASAPORTE A \= CÉDULA DIPLOMÁTICA DE IDENTIDAD 0 \= NO DOMICILIADO, SIN RUC (EXPORTACIÓN) Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". | Integer | Condicional | 1 exacto |
| documento\_numero | Ejemplo: Número de DNI, Etc. Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". | String | Condicional | 1 hasta 15 |
| nombre | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". | String | Condicional | Hasta 250 |
| apellidos | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". | String | Condicional | Hasta 250 |
| numero\_licencia | Es obligatorio Si el tipo de transporte es PRIVADO Para GRE Remitente: sólo cuando 'tipo\_de\_transporte' es "02". | String | Condicional | 9 hasta 10 |

## ***ESTRUCTURA DE RESPUESTA DE NUBEFACT***

MUY IMPORTANTE: En ambiente de DEMO las validaciones son parciales (por ejemplo si DNI o RUC existe). En modo PRODUCCIÓN la respuesta será de la SUNAT que tiene una validación más estricta.

| ESTRUCTURAS DE JSON DE RESPUESTA DE NUBEFACT PARA FACTURAS, BOLETAS Y NOTAS |  |  |
| :---- | :---- | :---- |
| ATRIBUTO | VALOR | TIPO DE DATO |
| tipo\_de\_comprobante | Tipo de COMPROBANTE que se generó: 7 \= GUÍA REMISIÓN REMITENTE 8 \= GUÍA REMISIÓN TRANSPORTISTA | Integer |
| serie | Serie de documento generado. | String |
| numero | Número de documento generado. | Integer |
| enlace | ENLACE único asignado por NUBEFACT. Para ver el PDF puedes agregar la extensión .pdf, ejemplo: https\://www\.nubefact.com/guia/xxxxxxxx**.pdf** https\://www\.pse.pe/guia/xxxxxxxx**.pdf Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | String |
| aceptada\_por\_sunat | false \= FALSO (En minúsculas) true \= VERDADERO (En minúsculas) | Boolean |
| sunat\_description | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_note | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_responsecode | Cuando hay errores en la SUNAT se describirá el error | String |
| sunat\_soap\_error | Otros errores que imposibilitan el envío a la SUNAT | String |
| pdf\_zip\_base64 | Contenido del archivo xml zipeado en base64 que puedes almacenar de ser necesario. (Se debe activar esta opción desde “Configuración principal” en NUBEFACT). **Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |
| xml\_zip\_base64 | Contenido del archivo pdf zipeado en base64 que puedes almacenar de ser necesario. (Se debe activar esta opción desde “Configuración principal” en NUBEFACT). **Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |
| cdr\_zip\_base64 | Contenido del archivo cdr de sunat zipeado en base64 que puedes almacenar de ser necesario. (Se debe activar esta opción desde “Configuración principal” en NUBEFACT). **Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |
| cadena\_para\_codigo\_qr | Si tienes tu propia representación impresa, debes generar un QR con este dato. | Text |
| enlace\_del\_pdf | Recibirás el link completo del PDF ya generado: https\://www\.nubefact.com/guia/xxxxxxxx**.pdf Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |
| enlace\_del\_xml | Recibirás el link completo del XML ya generado: https\://www\.nubefact.com/guia/xxxxxxxx**.xml Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |
| enlace\_del\_cdr | Recibirás el link completo el CDR (Constancia de Recepción de SUNAT) si la SUNAT ya respondió: https\://www\.nubefact.com/guia/xxxxxxxx**.cdr  Sólo si la Guía fue aceptada por la SUNAT, caso contrario no recibirás la respuesta.** | Text |

## ***OPERACIÓN: CONSULTAR GRE REMITENTE O TRANSPORTISTA***

La explicación de la estructura y las validaciones de esta operación para ENVIAR y de RESPUESTA se detallan al final de este manual:

| JSON PARA ENVIAR A NUBEFACT | JSON DE RESPUESTA DE NUBEFACT |
| :---- | :---- |
| { 	"operacion": "consultar\_guia", 	"tipo\_de\_comprobante": 7, 	"serie": "TTT1", 	"numero": "1" } | { 	"tipo\_de\_comprobante": 7, 	"serie": "TTT1", 	"numero": 1, 	"enlace": "http\://www\.nubefact.com/guia/564db835-fd3f-4ac0-937b-cdabb9d8a04f-5ff5525f-dc23-43a8-9f0e-bd033f7f6f0e", 	"aceptada\_por\_sunat": true, 	"sunat\_description": null, 	"sunat\_note": null, 	"sunat\_responsecode": null, 	"sunat\_soap\_error": null, 	"pdf\_zip\_base64": null, 	"xml\_zip\_base64": null, 	"cdr\_zip\_base64": null, 	"cadena\_para\_codigo\_qr": "https\://e-factura.sunat.gob.pe/v1/contribuyente/gre/comprobantes/descargaqr?hashqr=PB9GHszJi9h3WYsVW00fVfgqrn", 	"enlace\_del\_pdf": "http\://www\.nubefact.com/guia/564db835-fd3f-4ac0-937b-cdabb9d8a04f-5ff5525f-dc23-43a8-9f0e-bd033f7f6f0e.pdf", 	"enlace\_del\_xml": "http\://www\.nubefact.com/guia564db835-fd3f-4ac0-937b-cdabb9d8a04f-5ff5525f-dc23-43a8-9f0e-bd033f7f6f0e.xml", 	"enlace\_del\_cdr": "http\://www\.nubefact.com/guia564db835-fd3f-4ac0-937b-cdabb9d8a04f-5ff5525f-dc23-43a8-9f0e-bd033f7f6f0e.crd" }  |

## ***CONSULTA GUÍA DE REMISIÓN EN LA SUNAT***

Las Guías de Remisión Electrónica (GRE) se pueden consultar en la SUNAT con la Clave Sol.  
Esta opción es muy útil para consultar las GRE que tengan error “1033 \- El comprobante fue registrado previamente con otros datos”   
Desde esta opción se puede imprimir el PDF con QR.

| ![][image1] |
| :---- |
| ![][image2] |

## ***DAR DE BAJA UNA GUÍA DE REMISIÓN EN LA SUNAT***

Las Guías de Remisión Electrónica (GRE) se pueden **dar de baja únicamente desde la SUNAT** con la Clave Sol.

| ![][image3] |
| :---- |
| ![][image4] |





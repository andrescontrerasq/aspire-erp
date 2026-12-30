# Contexto del negocio

## La empresa

- Empresa familiar de artículos deportivos en Lima, Perú. Recién constituida; la operación existía antes de forma informal.
- Una sola empresa. El ERP no se venderá a terceros (no multi-tenant).
- Objetivo: profesionalizar la operación, tener datos limpios desde el día 1 y, a futuro, construir un ecosistema deportivo con artículos tecnológicos (wearables, balanzas inteligentes) sin dejar los implementos tradicionales.

## Personas

| Persona                         | Cargo             | Rol en el ERP |
| ------------------------------- | ----------------- | ------------- |
| Andrés                          | Gerente           | `admin`       |
| Hermano                         | Operaciones       | `operaciones` |
| Mamá                            | Gestora de tienda | `encargada`   |
| Tía                             | Gestora de tienda | `encargada`   |
| Vendedoras (fijas y temporales) | Vendedora         | `vendedora`   |
| Contador externo                | Contador          | `contador`    |
| Otro gerente                    | Gerente           | `gerente`     |
| Jefe de compras (futuro)        | Compras           | `compras`     |

La estructura por áreas y los roles futuros (`comercial`, `producto`) están en [organizacion.md](organizacion.md) y en la ADR 0016.

Las vendedoras trabajan por turnos. Las temporales tienen usuario solo mientras dura su contrato.

## Tiendas

- 2 tiendas físicas, cercanas entre sí. Se mueve mercadería entre ellas con frecuencia.
- Internet estable en ambas.
- Equipo por caja: laptop o mini PC, ticketera térmica USB de 80 mm y lector de código de barras. Tablet opcional para consultar stock en el piso de venta.
- Cada encargada abre y cierra caja en su tienda.

## Productos

- Ropa deportiva por talla y color; camisetas personalizables.
- Implementos: pelotas (tallas 3, 4, 5), tobilleras, rodilleras, taloneras, guantes de box (talla y color).
- A futuro: artículos tecnológicos con número de serie y garantía.
- Catálogo inicial reducido (30 a 80 SKUs bien cargados) y crecimiento gradual.
- Códigos de barras: muchos productos traen EAN de fábrica; el resto se etiqueta con códigos propios (ya hay impresora de etiquetas).

## Personalización

- El sublimado se terceriza.
- Flujo: el cliente deja un adelanto → se envía al proveedor de sublimado → listo para recoger → entregado.
- El costo del sublimado debe quedar ligado al pedido para conocer el margen real.

## Compras

- Hoy: mayoristas locales.
- Próximamente: importación directa (China y otros). Requiere costeo con FOB, flete, seguro, ad valorem, percepción y gastos de agente, prorrateado por SKU.

## Precios y descuentos

- Escalas por volumen automáticas (por ejemplo: 1–5 precio normal, 6–11 mayorista 1, 12+ mayorista 2).
- Listas de precio por cliente (clubes, colegios, ligas).
- Descuento manual con tope por rol; por encima, aprobación de la encargada con PIN.
- Venta bajo costo bloqueada salvo aprobación de `admin`.

## Canales y pagos

- Tienda física (2) y tienda virtual propia e independiente (repo y base de datos propios), conectada al ERP por API y eventos; el ERP es la fuente de verdad de productos, precios, stock, clientes y puntos (ADR 0019).
- WhatsApp: botón para que el cliente escriba (sin API oficial por ahora).
- Medios de pago en tienda y web: efectivo (solo tienda), Yape, Plin y tarjeta.
- Se registra medio de pago y número de operación en cada venta para conciliar.
- Despacho: recojo en tienda y courier tercero.

## Tributario y contable

- **Régimen Especial de Renta (RER)**, confirmado con el contador (Andrés, 2026-12-30). IGV 18%.
- La empresa es una SAC. RUC reactivado (activo desde el 2026-12-22). Se declara cada mes desde diciembre de 2026, haya o no movimiento. Todavía no se emiten comprobantes.
- Comprobantes: boleta, factura, nota de crédito y guía de remisión electrónica, emitidos vía proveedor PSE/OSE por API.
- Contador externo que trabaja dentro del ERP con su propio rol. Los asientos los registra en su propio sistema (2026-12-30).
- Planilla: la calcula y declara el contador fuera del ERP en las primeras fases.

## Principio rector

La ventaja frente a las cadenas grandes no son más módulos, sino datos limpios y conectados: cada venta ligada a cliente, SKU, talla, canal, vendedora y costo real. Eso es lo que permitirá forecast, precios y marketing con IA.

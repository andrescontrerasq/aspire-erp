# Contrato ERP ↔ tienda (`esquema`)

Regla: mientras la tienda **no esté publicada**, los cambios se hacen sobre `esquema: 1`.
**Desde la publicación, un cambio incompatible (campo nuevo obligatorio, campo quitado o con
otro significado) sube el número de `esquema`** y la tienda acepta los dos durante la transición.

## 2026-11-29 · `esquema: 1` (sin publicar)
- `producto`: `deportes` (`[{ id, nombre }]`), `publico` (`hombre | mujer | nino | nina | unisex`) y `publicado_desde` (fecha y hora o `null`).
- `precio`: `precio_anterior` (monto con 2 decimales o `null`), calculado por el ERP del historial de precios.

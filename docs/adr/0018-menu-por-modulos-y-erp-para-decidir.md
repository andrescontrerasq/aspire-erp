# 0018 — Menú por módulos y un ERP que sirve para decidir

**Estado:** Aceptada (2026-11-27, Andrés)

## Contexto
El menú lateral era una lista plana de unos 28 enlaces; con el rol admin se perdía uno entre otros. Además, el fin del ERP no es solo ordenar la operación (vender, comprar, mover stock): es que la familia **decida con datos** qué comprar, a quién, cuánto, qué liquidar y qué tienda reforzar.

## Decisión
**Visión.** El ERP tiene dos fines, con el mismo peso:
1. **Operar:** registrar bien cada venta, compra, movimiento de stock y caja.
2. **Decidir:** convertir esos registros en información para decisiones estratégicas (márgenes, rotación, costos, proveedores, rendimiento por tienda).

Cada módulo nuevo se diseña respondiendo las dos preguntas: qué registra y qué decisión ayuda a tomar.

**Navegación.** El menú se organiza en módulos plegables que se conectan entre sí:
- **Análisis** (lecturas para decidir), **Ventas y caja**, **Catálogo**, **Inventario**, **Compras** y **Administración**; **Inicio** suelto arriba y **Mi cuenta** en el encabezado.
- Una pantalla va en «Análisis» si es una lectura para decidir (turnos, saldos de notas, valorización, diferencias de costo, último costo); lo operativo va en su módulo. Las rutas no cambian.
- Un módulo se muestra solo si el rol puede ver alguna de sus pantallas. La visibilidad del menú es comodidad: la autorización sigue en el servidor.
- Los módulos se conectan con enlaces entre pantallas (stock → kardex del SKU, orden → recepción y factura, venta → devolución), no con el menú.

**Reglas para lo que sigue en «Análisis»:**
- Cada indicador (margen, rotación, venta neta) tiene **una sola definición, en `packages/core`**; el inicio, los reportes y `analytics/` la usan. Así no hay dos cifras distintas para lo mismo.
- Los reportes comparten filtros (periodo, tienda, categoría), comparación con el periodo anterior y exportación a Excel.
- Cada reporte nuevo lleva su spec en `docs/modulos/` antes de programarse.
- El inicio será distinto por rol (vendedora: su turno; encargada: día, caja y aprobaciones; gerente: márgenes, compras por liberar y alertas de stock; admin: ambas tiendas), con contadores de pendientes por módulo. Va en una entrega aparte, con spec.
- Aprendizaje automático y predicciones son Fase 3 y necesitan meses de datos reales del piloto; no se construyen antes.

## Alternativas descartadas
- **Menú plano ordenado por orden alfabético o por frecuencia:** no escala al crecer los módulos.
- **Módulo «Reportes» al final, con todo lo de lectura:** esconde el fin estratégico; «Análisis» va arriba, junto a Inicio.
- **Módulos cerrados salvo el activo:** más limpio, pero casi todas las e2e hacen clic en el menú desde cualquier página. Por ahora arrancan abiertos y el usuario los pliega.

## Consecuencias
- Los módulos arrancan abiertos; plegar uno se mantiene mientras se navega. Si se quiere que arranquen cerrados, hay que cambiar las e2e para que abran el módulo antes del clic.
- «Análisis» solo se justifica si tiene contenido: se llena con lo que ya existe y crece con cada reporte con spec. No se muestran entradas vacías.
- Íconos e inicio por módulo quedan para siguientes entregas.

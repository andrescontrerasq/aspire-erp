# Estructura organizacional — Aspire

Cómo se organiza la empresa y cómo eso orienta el ERP. La decisión técnica sobre roles está en [ADR 0016](adr/0016-roles-por-area.md).

## 1. Gobierno

| Capa                    | Quién                                        | Decide                                       | Frecuencia           |
| ----------------------- | -------------------------------------------- | -------------------------------------------- | -------------------- |
| Propiedad y familia     | Socios                                       | Capital, utilidades, entrada de socios       | Anual                |
| Comité de dirección     | Andrés, hermano, encargadas + asesor externo | Presupuesto, rumbo, producto, montos grandes | Mensual / trimestral |
| Gerencia general        | Andrés                                       | Estrategia, aprobaciones, desempeño de áreas | Semanal              |
| Legal y control interno | Abogado y contador (externos)                | Contratos, poderes, cumplimiento             | Según necesidad      |

Propiedad y comité no tienen pantallas propias en el ERP: les llegan reportes y las aprobaciones por monto que ya existen en compras.

## 2. Áreas y funciones

| Área                      | Funciones                                                                                    | Responsable hoy                | Cargo futuro                      | Rol en el ERP                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Comercial                 | Precios, promociones, surtido, clientes y listas, marketing, tienda virtual, personalización | Andrés                         | Jefe comercial y e-commerce       | `comercial` (nuevo, después de V1); la vendedora online de los chats usa `ventas_online` (creado 2026-11-28) |
| Producto e innovación     | Marca propia, muestras, costo objetivo, calidad, certificados MTC, línea tech                | Andrés define, hermano ejecuta | Responsable de producto           | `producto` (nuevo, después de V1)                                                                            |
| Supply chain              | Compras, importación, almacén, transferencias, despacho                                      | Hermano                        | Jefe de compras, almacenero       | `operaciones` (se muestra "Supply chain") y `compras`                                                        |
| Operaciones de tienda     | Caja, venta, stock de tienda, recepción a ciegas, devoluciones, posventa                     | Mamá y tía + vendedoras        | Jefe de tiendas                   | `encargada`, `vendedora`                                                                                     |
| Administración y finanzas | Contabilidad, tesorería, SUNAT, planilla, conciliación Yape/Plin                             | Contador externo y Andrés      | Analista administrativo           | `contador`                                                                                                   |
| Tecnología y datos        | ERP, analítica, plataforma futura                                                            | Andrés                         | Analista de datos / desarrollador | `admin`                                                                                                      |

El rol `gerente` (el otro gerente) no es un área: da la 2.ª y 3.ª liberación de compras junto con `admin`.

## 3. Lo que esto significa para el ERP

- Los permisos se organizan por **área**, no por persona: cuando entre alguien a un cargo, se le asigna el rol y no se rehace nada.
- Andrés sigue como `admin` (acceso a todo), aunque cubra varias áreas.
- En V1 no hacen falta `comercial` ni `producto`: `admin` y `operaciones` cubren esas funciones. Se crean cuando entre la persona que los ocupe.
- Mientras la empresa sea pequeña, `comercial` podrá **cambiar precios y escalas directamente**. Cuando crezca y haya más puestos se revisa (por ejemplo, proponer y aprobar).
- **Pedidos por mensaje (2026-11-28, `docs/modulos/pedidos-mensaje.md`):** Andrés pidió que el pago por Yape o Plin lo confirme el área de **cuentas por cobrar** (dentro de Administración y finanzas) y que el despacho lo haga **logística** (dentro de Supply chain). Sin personas en esos cargos, las cubren `gerente`/`admin` y `operaciones`; al entrar alguien se agrega su rol por migración.
- Fuera de V1: conciliación Yape/Plin y tesorería (Fase 2), planilla (el contador, fuera del ERP al inicio), línea tech con serie y garantía (Fase 2), tienda virtual y marketing (Fase 2).

// API pública de la lógica de negocio. Cada módulo (catalogo, inventario, ventas, caja…)
// vive en su carpeta y se exporta aquí. Las apps solo importan desde "@aspire/core".
export * from "./analisis";
export * from "./acceso";
export * from "./auditoria";
export * from "./caja";
export * from "./catalogo";
export * from "./clientes";
export * from "./crm";
export * from "./puntos";
export * from "./cupones";
export * from "./envios";
export * from "./compras";
export * from "./pedidos";
export * from "./personalizacion";
export * from "./personal";
export * from "./comisiones";
export * from "./importaciones";
export * from "./garantias";
export * from "./series";
export * from "./tienda";
export * from "./dinero";
export * from "./errores";
export * from "./facturacion";
export * from "./inventario";
export * from "./maestros";
export * from "./sistema";
export * from "./ventas";

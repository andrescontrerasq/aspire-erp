// Número de serie (docs/modulos/garantias.md, sección 4).
export * from "./reglas";
export * from "./kardex";
export {
  asignarSeriesDeVenta,
  lineasConSeriesPorAsignar,
  seriesVendidasDeLinea,
  skuControlaSerie,
} from "./servicio";
export * from "./servicio-activacion";

import type {
  ConceptoGasto,
  EstadoAjuste,
  EstadoImportacion,
  MedioPago,
  EstadoOrden,
  EstadoPersonalizacion,
  EstadoRecepcion,
  EstadoToma,
  EstadoTransferencia,
  MotivoAjuste,
  MotivoDescuento,
  Rol,
  TipoAjusteCosto,
  TipoComprobanteVenta,
  TipoDocumentoIdentidad,
  TipoMovimiento,
  TipoToma,
} from "@aspire/core";

export const NOMBRE_ROL: Record<Rol, string> = {
  admin: "Admin",
  operaciones: "Operaciones",
  encargada: "Encargada",
  vendedora: "Vendedora",
  contador: "Contador",
  compras: "Compras",
  gerente: "Gerente",
  ventas_online: "Ventas online",
};

const fechaLima = new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeZone: "UTC" });
const fechaHoraLima = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Lima",
});

/** `YYYY-MM-DD` (fecha de calendario, sin hora) → "11 nov 2026". */
export function formatoFecha(fecha: string): string {
  return fechaLima.format(new Date(`${fecha}T00:00:00Z`));
}

/** Instante → fecha y hora en Lima. */
export function formatoFechaHora(fecha: Date): string {
  return fechaHoraLima.format(fecha);
}

export const NOMBRE_MOVIMIENTO: Record<TipoMovimiento | TipoAjusteCosto, string> = {
  inventario_inicial: "Inventario inicial",
  ingreso_compra: "Compra",
  salida_venta: "Venta",
  ingreso_devolucion: "Devolución",
  salida_transferencia: "Transferencia (salida)",
  ingreso_transferencia: "Transferencia (ingreso)",
  ajuste_ingreso: "Ajuste (ingreso)",
  ajuste_salida: "Ajuste (salida)",
  ingreso_garantia: "Garantía (ingreso)",
  salida_garantia: "Garantía (cambio al cliente)",
  salida_garantia_proveedor: "Garantía (al proveedor)",
  ingreso_garantia_proveedor: "Garantía (repuesta por el proveedor)",
  ajuste_costo: "Ajuste de costo (importación)",
};

const fechaCalendarioLima = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" });

/** Hoy en Lima como `YYYY-MM-DD`. */
export function hoyLima(ahora: Date = new Date()): string {
  return fechaCalendarioLima.format(ahora);
}

/** "CEN · Principal" (o el nombre solo para el de tránsito). */
export function nombreAlmacen(a: { nombre: string; local: string | null }): string {
  return a.local ? `${a.local} · ${a.nombre}` : a.nombre;
}

export const NOMBRE_MOTIVO_AJUSTE: Record<MotivoAjuste, string> = {
  inventario_inicial: "Inventario inicial",
  conteo: "Conteo",
  merma: "Merma",
  dañado: "Dañado",
  robo: "Robo",
  diferencia_transferencia: "Diferencia de transferencia",
  otro: "Otro",
};

export const NOMBRE_ESTADO_AJUSTE: Record<EstadoAjuste, string> = {
  borrador: "Pendiente",
  aprobado: "Aprobado",
  rechazado: "Rechazado",
};

export const NOMBRE_TIPO_TOMA: Record<TipoToma, string> = {
  inicial: "Inicial",
  completa: "Completa",
  ciclica: "Cíclica",
};

export const NOMBRE_ESTADO_TOMA: Record<EstadoToma, string> = {
  abierta: "Contando",
  en_recuento: "En recuento",
  cerrada: "Cerrada",
  anulada: "Anulada",
};

export const NOMBRE_ESTADO_TRANSFERENCIA: Record<EstadoTransferencia, string> = {
  borrador: "Borrador",
  enviada: "En camino",
  recibida: "Recibida",
  recibida_con_diferencias: "Recibida con diferencias",
  anulada: "Anulada",
};

export const NOMBRE_ESTADO_ORDEN: Record<EstadoOrden, string> = {
  borrador: "Borrador",
  por_liberar: "Por liberar",
  rechazada: "Rechazada",
  emitida: "Emitida",
  recibida_parcial: "Recibida en parte",
  recibida: "Recibida",
  cerrada: "Cerrada",
  anulada: "Anulada",
};

export const NOMBRE_ESTADO_RECEPCION: Record<EstadoRecepcion, string> = {
  por_liberar: "Por liberar",
  liberada: "En stock",
  rechazada: "Rechazada",
};

export const NOMBRE_AFECTACION_IGV = {
  "10": "Gravado",
  "20": "Exonerado",
  "30": "Inafecto",
} as const;

/** Catálogo SUNAT 01 para los documentos del proveedor. */
export const NOMBRE_TIPO_DOCUMENTO_COMPRA = {
  "01": "Factura",
  "03": "Boleta",
} as const;

export const NOMBRE_ESTADO_FACTURA = {
  registrada: "Registrada",
  anulada: "Anulada",
} as const;

export const NOMBRE_MOTIVO_DESCUENTO: Record<MotivoDescuento, string> = {
  cliente_frecuente: "Cliente frecuente",
  producto_con_falla: "Producto con falla",
  ajuste_precio: "Ajuste de precio",
  liquidacion: "Liquidación",
  otro: "Otro",
};

export const NOMBRE_MEDIO_PAGO: Record<MedioPago, string> = {
  efectivo: "Efectivo",
  yape: "Yape",
  plin: "Plin",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
  nota_credito: "Nota de crédito",
  pasarela: "Pasarela web",
};

/** Catálogo SUNAT 06, como se dice en la caja. */
export const NOMBRE_TIPO_DOCUMENTO_IDENTIDAD: Record<TipoDocumentoIdentidad, string> = {
  "0": "Sin documento",
  "1": "DNI",
  "4": "Carné de extranjería",
  "6": "RUC",
  "7": "Pasaporte",
};

export const NOMBRE_TIPO_COMPROBANTE: Record<TipoComprobanteVenta, string> = {
  "01": "Factura",
  "03": "Boleta",
};

/**
 * Último día en que vale un saldo que vence en `venceEn` (inicio de un día en Lima, exclusivo):
 * «23 nov 2026». Para la nota de crédito (pos.md, sección 9).
 */
export function ultimoDiaDeSaldo(venceEn: Date): string {
  return formatoFecha(hoyLima(new Date(venceEn.getTime() - 1)));
}

export const NOMBRE_ESTADO_PEDIDO = {
  nuevo: "Nuevo",
  esperando_pago: "Esperando pago",
  pagado: "Pagado",
  despachado: "Despachado",
  vencido: "Vencido",
  cancelado: "Cancelado",
} as const;

export const NOMBRE_CANAL_PEDIDO = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  telefono: "Teléfono",
} as const;

/** Canales de la bandeja de «Pedidos»: los del chat y la tienda web (pedido-web.md, sección 8). */
export const NOMBRE_CANAL_BANDEJA = { ...NOMBRE_CANAL_PEDIDO, web: "Web" } as const;

/** Cómo llegó la ficha del cliente (docs/modulos/clientes.md, regla 6). */
export const NOMBRE_CANAL_CLIENTE = {
  caja: "Caja",
  pedido: "Pedido por mensaje",
  erp: "ERP",
  web: "Tienda web",
  sin_dato: "Sin dato",
} as const;

/** Canal de una venta (crm.md, regla 9): los de mensaje van por separado. */
export const NOMBRE_CANAL_VENTA: Record<string, string> = {
  tienda: "Tienda",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  telefono: "Teléfono",
  web: "Web",
};

/** Segmentos del CRM (crm.md, regla 12). */
export const NOMBRE_SEGMENTO = {
  nuevo: "Nuevo",
  frecuente: "Frecuente",
  en_riesgo: "En riesgo",
  dormido: "Dormido",
  ocasional: "Ocasional",
  sin_compras: "Sin compras",
} as const;

/** Resultado de un contacto del CRM (crm.md, regla 24). */
export const NOMBRE_RESULTADO_CONTACTO = {
  escrito: "Escrito (sin respuesta aún)",
  respondio: "Respondió",
  no_interesa: "No le interesa",
  numero_equivocado: "Número equivocado",
  no_contactar: "Pidió no recibir mensajes",
} as const;

/** Tipo de movimiento de puntos (puntos.md, sección 4). */
export const NOMBRE_MOVIMIENTO_PUNTOS = {
  gana: "Ganó",
  revierte: "Devolución de compra",
  canjea: "Canjeó",
  devuelve_canje: "Canje devuelto",
  vence: "Vencieron",
  ajuste: "Ajuste",
  retiro: "Retiro del programa",
  regalo: "Regalo de campaña",
} as const;

/** Origen de una tarea de seguimiento (crm.md, S1). */
export const NOMBRE_ORIGEN_TAREA = {
  manual: "Manual",
  recordatorio: "Recordatorio",
  campana: "Campaña",
} as const;

/** Estado de una campaña (crm.md, S15). */
export const NOMBRE_ESTADO_CAMPANA = {
  borrador: "Borrador",
  lanzada: "Lanzada",
  cerrada: "Cerrada",
} as const;

/** Roles que reciben tareas automáticas (crm.md, S8). */
export const NOMBRE_ROL_TAREA = {
  encargada: "Encargada",
  vendedora: "Vendedora",
  ventas_online: "Ventas online",
} as const;

export const NOMBRE_ESTADO_PERSONALIZACION: Record<EstadoPersonalizacion, string> = {
  registrado: "Registrado",
  en_taller: "En el taller",
  listo: "Listo para recoger",
  entregado: "Entregado",
  cancelado: "Cancelado",
  abandonado: "No recogido",
};

export const NOMBRE_ACCION_PERSONALIZACION: Record<string, string> = {
  registrar: "Registrado con el adelanto",
  enviar: "Enviado al taller",
  recibir: "Recibido del taller",
  rehacer: "Devuelto al taller para rehacer",
  corregir_costo: "Costo del taller corregido",
  corregir_detalle: "Detalle corregido",
  entregar: "Entregado a la clienta",
  cancelar: "Cancelado con devolución del adelanto",
  abandonar: "Dado por no recogido",
};

/** Estados del expediente de importación (importaciones.md, sección 4). */
export const NOMBRE_ESTADO_IMPORTACION: Record<EstadoImportacion, string> = {
  borrador: "Borrador",
  por_liberar: "Por liberar",
  emitida: "Emitida",
  recibida_parcial: "Recibida en parte",
  recibida: "Recibida",
  liquidada: "Liquidada",
  rechazada: "Rechazada",
  anulada: "Anulada",
};

/** Conceptos de gasto del expediente; el concepto decide si entra al costo (sección 6). */
export const NOMBRE_CONCEPTO_GASTO: Record<ConceptoGasto, string> = {
  flete: "Flete internacional",
  seguro: "Seguro",
  derechos_antidumping: "Derechos antidumping o compensatorios",
  agente_aduanas: "Agente de aduanas",
  almacen: "Almacén o terminal",
  estiba: "Estiba",
  transporte_local: "Transporte local",
  comision_bancaria: "Comisión bancaria",
  intereses: "Intereses",
  itf: "ITF",
  multa: "Multa o recargo de aduana",
};

export const NOMBRE_COMPROBANTE_GASTO = {
  factura: "Factura",
  boleta: "Boleta",
  ninguno: "Sin comprobante",
} as const;

// ─── Garantías (docs/modulos/garantias.md) ───────────────────────────────────

export const NOMBRE_ESTADO_CASO = {
  recibido: "Recibido en tienda",
  en_proveedor: "Con el proveedor",
  respondido: "Respondido",
  cerrado: "Cerrado",
  anulado: "Anulado",
} as const;

export const NOMBRE_RESPUESTA_PROVEEDOR = {
  reparado: "Reparado",
  reponer: "El proveedor repone la unidad",
  no_procede: "No procede",
  nota_credito_proveedor: "Nota de crédito del proveedor",
} as const;

export const NOMBRE_RESOLUCION_CASO = {
  reparado: "Reparado: vuelve al cliente",
  cambio_misma_unidad: "Cambio por otra unidad igual",
  cambio_otro_producto: "Cambio por otro producto (nota de crédito)",
  nota_credito: "Nota de crédito",
  no_procede: "No procede: se devuelve al cliente",
} as const;

export const NOMBRE_DESTINO_UNIDAD = {
  en_garantia: "En el almacén de garantía",
  repuesta: "El proveedor la repuso",
  nota_credito_proveedor: "Nota de crédito del proveedor",
  danado: "El proveedor no la cubre (dañado)",
} as const;

export const NOMBRE_ACCION_CASO = {
  recibir: "Recibido en tienda",
  enviar: "Enviado al proveedor",
  responder: "Respuesta del proveedor",
  cerrar: "Cerrado con el cliente",
  anular: "Anulado",
  liquidar_unidad: "Unidad liquidada con el proveedor",
  costo: "Costo anotado",
} as const;

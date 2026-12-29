// Ejemplos válidos compartidos por las pruebas. Cada prueba parte de uno
// válido y le cambia una sola cosa, para que el motivo del rechazo sea claro.

export const UUID_A = "3f2b8c1e-5d4a-4b7e-9a10-2c6d8e0f1a23";
export const UUID_B = "9a7d6c5b-4e3f-4a2b-8c1d-0e9f8a7b6c5d";
export const UUID_C = "0b1c2d3e-4f50-4a6b-9c7d-8e9f0a1b2c3d";

/** Copia del objeto sin una clave (para probar que un campo obligatorio falta). */
export function sin<T extends object, K extends keyof T>(objeto: T, ...claves: K[]): Omit<T, K> {
  const copia: Partial<T> = { ...objeto };
  for (const c of claves) delete copia[c];
  return copia as Omit<T, K>;
}

export function sobre<T extends string, D>(tipo: T, datos: D) {
  return {
    id: UUID_A,
    tipo,
    entidad_id: UUID_B,
    version: "18342",
    ocurrido_en: "2026-12-01T15:04:05.123Z",
    esquema: 1,
    datos,
  };
}

export const datosCategoria = { nombre: "Calzado", padre_id: null, orden: 1, activo: true };
export const datosMarca = { nombre: "Aspire", activo: true };
export const datosProducto = {
  codigo: "ZAP-001",
  nombre: "Zapatilla running",
  descripcion: "Zapatilla liviana para correr.",
  subcategoria_id: UUID_C,
  marca_id: UUID_A,
  grupo_tallas: "calzado-adulto",
  publicado: true,
  deportes: [{ id: UUID_B, nombre: "Running" }],
  publico: "unisex",
  publicado_desde: "2026-11-29T15:04:05.123Z",
  en_liquidacion: false,
  skus: [
    {
      id: UUID_B,
      codigo: "ZAP-001-40-ROJ",
      talla: { nombre: "40", orden: 3 },
      color: { id: UUID_C, nombre: "Rojo", hex: "#D32F2F" },
      activo: true,
    },
  ],
  fotos_principales: [
    { color_id: UUID_C, id: UUID_A, hash: "a".repeat(64), ancho: 1200, alto: 1200 },
  ],
};
export const datosPrecio = { precio: "59.90", precio_anterior: "79.90" };
export const datosDisponibilidad = { nivel: "ultimas" };
export const datosTarifaEnvio = {
  nombre: "Lima centro",
  tipo: "lima_callao",
  destinos: ["150122", "150131"],
  tarifa: "10.00",
  envio_gratis_desde: "199.00",
  plazo_dias_min: 1,
  plazo_dias_max: 2,
  activo: true,
};
export const datosClienteAnonimizado = { anonimizado_en: "2026-12-16T18:00:00.000Z" };
export const datosPedidoAnonimizado = { anonimizado_en: "2026-12-29T18:00:00.000Z" };

export const lineaPedido = { sku_id: UUID_B, cantidad: 2, precio_unitario_esperado: "59.90" };
export const clienteDni = {
  tipo_documento: "dni",
  numero_documento: "12345678",
  nombre: "Lucía Quispe",
  correo: "lucia@example.com",
  telefono: "987654321",
  cliente_web_id: UUID_A,
  consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
};
export const entregaDespacho = {
  tipo: "despacho",
  direccion: "Av. Larco 123",
  ubigeo: "150122",
};
export const pedidoBoleta = {
  pedido_tienda_id: UUID_A,
  lineas: [lineaPedido],
  cliente: clienteDni,
  comprobante: { tipo: "boleta" },
  entrega: entregaDespacho,
  costo_envio_esperado: "10.00",
  total_esperado: "129.80",
};

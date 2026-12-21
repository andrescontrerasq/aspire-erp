// Lo que necesita el formulario del expediente, leído en el servidor.
import {
  listarAlmacenes,
  listarProveedoresExterior,
  type Actor,
  type ImportacionDetalle,
} from "@aspire/core";
import { nombreAlmacen } from "@/componentes/nombres";
import type { LineaExpediente } from "./campos-importacion";

/** Proveedores del exterior activos y los almacenes donde se puede recibir (no el de tránsito). */
export async function opcionesImportacion(actor: Actor) {
  const [proveedores, almacenes] = await Promise.all([
    listarProveedoresExterior(actor),
    listarAlmacenes(actor),
  ]);
  return {
    proveedores: proveedores
      .filter((p) => p.activo)
      .map((p) => ({ id: p.id, nombre: `${p.razonSocial} · ${p.pais}` })),
    almacenes: almacenes
      .filter((a) => a.tipo === "normal")
      .map((a) => ({ id: a.id, nombre: nombreAlmacen(a) })),
  };
}

/** El FOB unitario sin ceros de más: "4.000000" → "4.00", "1.333333" queda igual. */
const valorLegible = (v: string) => v.replace(/(\.\d{2}\d*?)0+$/, "$1");

/** Las líneas de un borrador para volver a editarlas, con el FOB unitario como se escribió. */
export function lineasDeExpediente(e: ImportacionDetalle): LineaExpediente[] {
  return e.lineas.map((l) => ({
    skuId: l.skuId,
    codigoSku: l.codigoSku,
    descripcion: [l.producto, l.talla, l.color].filter(Boolean).join(" · "),
    cantidad: String(l.cantidad),
    tipo: "unitario",
    monto: valorLegible(l.fobUnitario),
    precioReferenciaLocal: l.precioReferenciaLocal ? valorLegible(l.precioReferenciaLocal) : "",
  }));
}

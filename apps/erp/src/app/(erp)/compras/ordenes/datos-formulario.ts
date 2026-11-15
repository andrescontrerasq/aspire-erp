// Lo que necesita el formulario de la orden, leído en el servidor.
import {
  calcularLineaCompra,
  listarAlmacenes,
  listarProveedores,
  type Actor,
  type OrdenDetalle,
} from "@aspire/core";
import { nombreAlmacen } from "@/componentes/nombres";
import type { AfectacionIgv, LineaInicial } from "./tipos";

/** Proveedores activos y almacenes donde se puede recibir una compra (no el de tránsito). */
export async function opcionesOrden(actor: Actor) {
  const [proveedores, almacenes] = await Promise.all([
    listarProveedores(actor),
    listarAlmacenes(actor),
  ]);
  return {
    proveedores: proveedores
      .filter((p) => p.activo)
      .map((p) => ({ id: p.id, nombre: `${p.razonSocial} · ${p.ruc}` })),
    almacenes: almacenes
      .filter((a) => a.tipo === "normal")
      .map((a) => ({ id: a.id, nombre: nombreAlmacen(a) })),
  };
}

/** El valor sin IGV sin ceros de más: "20.000000" → "20.00", "21.186441" queda igual. */
const valorLegible = (v: string) => v.replace(/(\.\d{2}\d*?)0+$/, "$1");

/**
 * Las líneas de un borrador para volver a editarlas, sin mover un céntimo. Se reabren con el
 * total de la línea (lo que trae el papel del mayorista) si al recalcular da los mismos montos;
 * si no, con el valor sin IGV, que es como se escribió.
 */
export function lineasDeOrden(orden: OrdenDetalle): LineaInicial[] {
  return orden.lineas.map((l) => {
    const afectacionIgv = l.afectacionIgv as AfectacionIgv;
    const reproduce = (entrada: LineaInicial["precio"]) => {
      const c = calcularLineaCompra({ cantidad: l.cantidad, afectacionIgv, entrada });
      return c.baseImponible === l.baseImponible && c.igv === l.igv && c.total === l.total;
    };
    const porTotal = { tipo: "total_linea" as const, monto: l.total };
    const porValor = { tipo: "valor_unitario" as const, monto: valorLegible(l.valorUnitario) };
    return {
      clave: l.skuId,
      skuId: l.skuId,
      codigoSku: l.codigoSku,
      descripcion: l.producto,
      cantidad: l.cantidad,
      afectacionIgv,
      precio: reproduce(porTotal) || !reproduce(porValor) ? porTotal : porValor,
    };
  });
}

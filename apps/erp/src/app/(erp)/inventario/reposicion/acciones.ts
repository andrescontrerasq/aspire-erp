"use server";

import {
  consultarReposicion,
  crearOrden,
  crearTransferencia,
  ErrorDeNegocio,
  type VistaReposicion,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { hoyLima } from "@/componentes/nombres";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();

const CAMBIO = () =>
  new ErrorDeNegocio(
    "SUGERENCIA_CAMBIO",
    "La sugerencia cambió desde que abriste la pantalla. Vuelve a abrir Reposición y revísala.",
  );

/**
 * La sugerencia de este momento, recalculada en el servidor con los permisos de quien pulsa:
 * del cliente solo llegan ids, nunca cantidades ni costos.
 */
async function sugerenciaActual(): Promise<{
  actor: Awaited<ReturnType<typeof requerirSesion>>["actor"];
  vista: VistaReposicion;
}> {
  const { actor } = await requerirSesion();
  return { actor, vista: await consultarReposicion(actor) };
}

/** Borrador de transferencia con lo sugerido de un origen a un destino (16.5). */
export async function accionCrearTransferenciaSugerida(
  origenId: string,
  destinoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const origen = esquemaId.parse(origenId);
  const destino = esquemaId.parse(destinoId);
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    const { actor, vista } = await sugerenciaActual();
    const sugerida = vista.sugerencia.transferencias.find(
      (t) => t.origenAlmacenId === origen && t.destinoAlmacenId === destino,
    );
    if (!sugerida) throw CAMBIO();
    const creada = await crearTransferencia(
      actor,
      {
        almacenOrigenId: origen,
        almacenDestinoId: destino,
        observacion: "Sugerida por reposición (stock mínimo).",
        lineas: sugerida.lineas,
      },
      ip,
    );
    id = creada.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/inventario/transferencias");
  redirect(`/inventario/transferencias/${id}?creada=1`);
}

/**
 * Borrador de orden de compra con lo sugerido de un proveedor para un almacén. Una orden tiene un
 * solo destino: si un proveedor surte a dos almacenes salen dos borradores. El costo es el de la
 * última compra recibida (sin IGV); la persona lo revisa antes de enviar a liberación.
 */
export async function accionCrearOrdenSugerida(
  proveedorId: string,
  almacenDestinoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const proveedor = esquemaId.parse(proveedorId);
  const destino = esquemaId.parse(almacenDestinoId);
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    const { actor, vista } = await sugerenciaActual();
    const lineas = vista.sugerencia.compras
      .find((c) => c.proveedorId === proveedor)
      ?.lineas.filter((l) => l.almacenDestinoId === destino);
    if (!lineas || lineas.length === 0) throw CAMBIO();
    const sinCosto = lineas.some((l) => l.costoReferencia === null);
    if (sinCosto) {
      throw new ErrorDeNegocio(
        "SIN_COSTO_REFERENCIA",
        "Falta el costo de referencia de alguna línea. Arma la orden desde Compras.",
      );
    }
    const creada = await crearOrden(
      actor,
      {
        proveedorId: proveedor,
        almacenDestinoId: destino,
        fecha: hoyLima(),
        // Lo usual con un proveedor de la última compra; se cambia al revisar el borrador.
        conCreditoFiscal: true,
        observacion: "Sugerida por reposición (stock mínimo).",
        lineas: lineas.map((l) => ({
          skuId: l.skuId,
          cantidad: l.cantidad,
          afectacionIgv: "10" as const,
          precio: { tipo: "valor_unitario" as const, monto: l.costoReferencia ?? "0" },
        })),
      },
      ip,
    );
    id = creada.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/compras/ordenes");
  redirect(`/compras/ordenes/${id}?creada=1`);
}

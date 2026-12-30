"use server";

import {
  anularTransferencia,
  buscarSkus,
  crearTransferencia,
  enviarTransferencia,
  puedeEnAlgunLocal,
  recibirTransferencia,
  type SkuEncontrado,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();
const esquemaLineas = z.array(z.object({ skuId: z.uuid(), cantidad: z.number() }));
const MAX_RESULTADOS = 30;

/** JSON del campo oculto; si no se puede leer, una lista vacía (y core avisa). */
function leerLineas(valor: string | null): { skuId: string; cantidad: number }[] {
  try {
    return esquemaLineas.parse(JSON.parse(valor ?? "[]"));
  } catch {
    return [];
  }
}

/** Búsqueda de SKUs para enviar o recibir: nombre, código o código de barras exacto. */
export async function accionBuscarParaTransferencia(
  textoBuscado: string,
): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (
    !puedeEnAlgunLocal(actor, "transferencias.gestionar") &&
    !puedeEnAlgunLocal(actor, "transferencias.recibir")
  ) {
    return [];
  }
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

export async function accionCrearTransferencia(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    const creada = await crearTransferencia(
      actor,
      {
        almacenOrigenId: texto(formulario, "almacenOrigenId") ?? "",
        almacenDestinoId: texto(formulario, "almacenDestinoId") ?? "",
        observacion: texto(formulario, "observacion") ?? "",
        lineas: leerLineas(texto(formulario, "lineas")),
      },
      ip,
    );
    id = creada.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/inventario/transferencias");
  redirect(`/inventario/transferencias/${id}?creada=1`);
}

function refrescar(id: string) {
  revalidatePath(`/inventario/transferencias/${id}`);
  revalidatePath("/inventario/transferencias");
}

/** Con un SKU que controla serie, el formulario trae las series que salen (garantias.md 4.3). */
export async function accionEnviarTransferencia(
  transferenciaId: string,
  _previo: ResultadoAccion,
  formulario?: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(transferenciaId);
  const series = formulario ? seriesPorSku(formulario) : {};
  const resultado = await ejecutar(
    () => enviarTransferencia(actor, id, ip, new Date(), series),
    "Transferencia enviada: la mercadería ya está en tránsito.",
  );
  refrescar(id);
  return resultado;
}

export async function accionAnularTransferencia(transferenciaId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(transferenciaId);
  const resultado = await ejecutar(
    () => anularTransferencia(actor, id, ip),
    "Transferencia anulada.",
  );
  refrescar(id);
  return resultado;
}

export async function accionRecibirTransferencia(
  transferenciaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(transferenciaId);
  const resultado = await ejecutar(() =>
    recibirTransferencia(
      actor,
      {
        transferenciaId: id,
        lecturas: leerLineas(texto(formulario, "lecturas")),
        // En un SKU con serie cuentan las series escaneadas, no la cantidad.
        series: Object.values(seriesPorSku(formulario)).flat(),
      },
      ip,
    ),
  );
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`/inventario/transferencias/${id}?recibida=1`);
}

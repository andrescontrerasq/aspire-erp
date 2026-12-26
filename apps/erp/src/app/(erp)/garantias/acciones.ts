"use server";

// Acciones de garantías (docs/modulos/garantias.md; entrega 10.5d). Toda la autorización y las
// reglas viven en `core`: aquí solo se leen los campos, se validan con Zod y se llama a `core`.
import {
  anularCaso,
  cerrarCaso,
  cerrarCasoConNotaCredito,
  enviarCaso,
  fijarPlazoMarca,
  fijarPlazosProducto,
  liquidarUnidad,
  liquidarUnidadDevuelta,
  recibirCaso,
  responderCaso,
  type DatosLiquidarUnidad,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const RUTA = "/garantias";
const esquemaId = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(casoId?: string) {
  revalidatePath(RUTA);
  revalidatePath(`${RUTA}/almacen`);
  revalidatePath("/analisis/garantias");
  if (casoId) revalidatePath(`${RUTA}/${casoId}`);
}

/** Tras un cambio de estado se vuelve al caso con un aviso (`?hecho=`). */
function alCaso(id: string, hecho: string, r: ResultadoAccion): ResultadoAccion {
  if (r.error) return r;
  refrescar(id);
  redirect(`${RUTA}/${id}?hecho=${hecho}`);
}

const casilla = (f: FormData, campo: string) => f.get(campo) === "on";

// ── Recibir en tienda (6.2) ──────────────────────────────────────────────────

export async function accionRecibirCaso(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const cantidad = Number(texto(f, "cantidad") ?? "1");
  const motivo = texto(f, "excepcionMotivo");
  let nuevoId = "";
  const r = await ejecutar(async () => {
    const caso = await recibirCaso(
      actor,
      {
        localId: texto(f, "localId") ?? "",
        ventaLineaId: texto(f, "ventaLineaId") ?? "",
        serie: texto(f, "serie") ?? undefined,
        cantidad: Number.isInteger(cantidad) ? cantidad : 0,
        telefono: texto(f, "telefono") ?? "",
        contactoNombre: texto(f, "contactoNombre") ?? undefined,
        consentimientoContacto: casilla(f, "consentimiento"),
        falla: texto(f, "falla") ?? "",
        accesorios: texto(f, "accesorios") ?? "",
        excepcion: motivo ? { motivo } : null,
      },
      ip,
    );
    nuevoId = caso.id;
  });
  if (r.error) return r;
  refrescar(nuevoId);
  redirect(`${RUTA}/${nuevoId}?hecho=recibido`);
}

// ── Enviar, responder, cerrar y anular ───────────────────────────────────────

export async function accionEnviarCaso(
  casoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(casoId);
  const r = await ejecutar(() =>
    enviarCaso(
      actor,
      id,
      {
        proveedorId: texto(f, "proveedorId") ?? "",
        referencia: texto(f, "referencia") ?? undefined,
      },
      ip,
    ),
  );
  return alCaso(id, "enviado", r);
}

export async function accionResponderCaso(
  casoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(casoId);
  const costo = texto(f, "costoReparacion");
  const r = await ejecutar(() =>
    responderCaso(
      actor,
      id,
      {
        respuesta: z
          .enum(["reparado", "reponer", "no_procede", "nota_credito_proveedor"])
          .parse(texto(f, "respuesta")),
        diagnostico: texto(f, "diagnostico") ?? undefined,
        reparacion: costo
          ? { monto: costo, paga: texto(f, "paga") === "proveedor" ? "proveedor" : "empresa" }
          : null,
      },
      ip,
    ),
  );
  return alCaso(id, "respondido", r);
}

export async function accionCerrarCaso(
  casoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(casoId);
  const serieNueva = texto(f, "serieNueva");
  const r = await ejecutar(() =>
    cerrarCaso(
      actor,
      id,
      {
        resolucion: z
          .enum(["reparado", "no_procede", "cambio_misma_unidad"])
          .parse(texto(f, "resolucion")),
        seriesNuevas: serieNueva ? [serieNueva] : undefined,
      },
      ip,
    ),
  );
  return alCaso(id, "cerrado", r);
}

/** Cierra con nota de crédito, con la función de devolución del POS (6.1). */
export async function accionCerrarConNota(
  casoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(casoId);
  const reembolsa = texto(f, "destino") === "reembolso";
  const r = await ejecutar(async () => {
    await cerrarCasoConNotaCredito(
      actor,
      await tokenEquipo(),
      id,
      {
        resolucion: z.enum(["nota_credito", "cambio_otro_producto"]).parse(texto(f, "resolucion")),
        condicionesConfirmadas: false,
        reembolso: reembolsa
          ? {
              medio: z
                .enum(["efectivo", "yape", "plin", "tarjeta", "transferencia", "pasarela"])
                .parse(texto(f, "medio") ?? "efectivo"),
              numeroOperacion: texto(f, "numeroOperacion"),
            }
          : null,
      },
      ip,
    );
  });
  return alCaso(id, "nota", r);
}

export async function accionAnularCaso(
  casoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(casoId);
  const r = await ejecutar(() => anularCaso(actor, id, texto(f, "motivo") ?? "", ip));
  return alCaso(id, "anulado", r);
}

// ── Unidad en el almacén de garantía (6.4 y GS-42) ───────────────────────────

function leerLiquidacion(f: FormData): DatosLiquidarUnidad {
  const proveedorId = texto(f, "proveedorId") ?? undefined;
  const destino = z
    .enum(["repuesta", "nota_credito_proveedor", "danado"])
    .parse(texto(f, "destino"));
  if (destino === "repuesta") {
    const serie = texto(f, "serieRepuesta");
    return {
      destino,
      almacenId: texto(f, "almacenId") ?? "",
      series: serie ? [serie] : undefined,
      proveedorId,
    };
  }
  if (destino === "nota_credito_proveedor") {
    return {
      destino,
      numero: texto(f, "numeroNota") ?? "",
      monto: texto(f, "montoNota") ?? "",
      proveedorId,
    };
  }
  return { destino, proveedorId };
}

export async function accionLiquidarUnidad(
  origen: "caso" | "devolucion",
  id: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const unidadId = esquemaId.parse(id);
  const r = await ejecutar(async () => {
    const datos = leerLiquidacion(f);
    if (origen === "caso") await liquidarUnidad(actor, unidadId, datos, ip);
    else await liquidarUnidadDevuelta(actor, unidadId, datos, ip);
  }, "Unidad liquidada con el proveedor.");
  if (!r.error) refrescar(origen === "caso" ? unidadId : undefined);
  return r;
}

// ── Plazos (sección 5; solo el admin) ────────────────────────────────────────

function leerMeses(f: FormData, campo: string): number | null {
  const t = texto(f, campo);
  if (t === null) return null;
  return /^\d{1,3}$/.test(t) ? Number(t) : -1;
}

export async function accionPlazoMarca(
  marcaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => fijarPlazoMarca(actor, esquemaId.parse(marcaId), leerMeses(f, "meses"), ip),
    "Plazo guardado.",
  );
  revalidatePath("/catalogo/valores");
  return r;
}

export async function accionPlazosProducto(
  productoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(productoId);
  const r = await ejecutar(
    () =>
      fijarPlazosProducto(
        actor,
        id,
        {
          garantiaMeses: leerMeses(f, "meses"),
          garantiaProveedorMeses: leerMeses(f, "mesesProveedor"),
        },
        ip,
      ),
    "Plazos guardados.",
  );
  revalidatePath(`/catalogo/productos/${id}`);
  return r;
}

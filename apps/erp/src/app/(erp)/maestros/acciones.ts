"use server";

import {
  CANALES_LOCAL_VIRTUAL,
  TIPOS_DOCUMENTO_SERIE,
  cambiarEstadoCaja,
  cambiarEstadoLocal,
  cambiarEstadoSerie,
  cambiarPoliticaLiberacion,
  crearCaja,
  crearLocal,
  crearSerie,
  desvincularEquipo,
  editarLocal,
  guardarCuentasDePago,
  guardarEmpresa,
  guardarFormatoEtiqueta,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los id llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

export async function accionGuardarEmpresa(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      guardarEmpresa(
        actor,
        {
          ruc: texto(f, "ruc") ?? "",
          razonSocial: texto(f, "razonSocial") ?? "",
          nombreComercial: texto(f, "nombreComercial"),
          direccionFiscal: texto(f, "direccionFiscal") ?? "",
          ubigeo: texto(f, "ubigeo") ?? "",
        },
        ip,
      ),
    "Datos de la empresa guardados.",
  );
  revalidatePath("/maestros/empresa");
  return resultado;
}

export async function accionGuardarCuentasDePago(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      guardarCuentasDePago(
        actor,
        { yape: texto(f, "yape") ?? "", plin: texto(f, "plin") ?? "" },
        ip,
      ),
    "Cuentas de pago guardadas.",
  );
  revalidatePath("/maestros/empresa");
  return resultado;
}

/** Milímetros enteros escritos en el formulario; vacío o texto = NaN (lo rechaza `core`). */
function mm(f: FormData, campo: string): number {
  const valor = texto(f, campo);
  return valor !== null && /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
}

/** Milímetros con decimal, con punto o coma ("3,5"). Vacío = 0 (sin margen o separación). */
function mmDecimal(f: FormData, campo: string): number {
  const valor = texto(f, campo);
  if (valor === null) return 0;
  return /^\d+([.,]\d+)?$/.test(valor) ? Number(valor.replace(",", ".")) : Number.NaN;
}

export async function accionGuardarFormatoEtiqueta(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      guardarFormatoEtiqueta(
        actor,
        {
          anchoMm: mm(f, "anchoMm"),
          altoMm: mm(f, "altoMm"),
          columnas: mm(f, "columnas"),
          margenMm: mmDecimal(f, "margenMm"),
          separacionMm: mmDecimal(f, "separacionMm"),
        },
        ip,
      ),
    "Formato de las etiquetas guardado.",
  );
  revalidatePath("/maestros/empresa");
  return resultado;
}

export async function accionCrearLocal(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const tipo = z.enum(["tienda", "almacen", ...CANALES_LOCAL_VIRTUAL]).safeParse(texto(f, "tipo"));
  if (!tipo.success) return { error: "Elige el tipo de local." };
  let nuevo = "";
  const resultado = await ejecutar(async () => {
    nuevo = await crearLocal(
      actor,
      {
        codigo: texto(f, "codigo") ?? "",
        nombre: texto(f, "nombre") ?? "",
        ...(tipo.data === "chat" || tipo.data === "web"
          ? { tipo: "virtual" as const, canalVirtual: tipo.data }
          : { tipo: tipo.data }),
        direccion: texto(f, "direccion") ?? "",
        ubigeo: texto(f, "ubigeo") ?? "",
        codigoEstablecimientoSunat: texto(f, "codigoEstablecimientoSunat") ?? "",
      },
      ip,
    );
  });
  if (resultado.error) return resultado;
  revalidatePath("/maestros/locales");
  redirect(`/maestros/locales/${nuevo}?creado=1`);
}

export async function accionEditarLocal(
  localId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      editarLocal(
        actor,
        id.parse(localId),
        {
          nombre: texto(f, "nombre") ?? "",
          direccion: texto(f, "direccion") ?? "",
          ubigeo: texto(f, "ubigeo") ?? "",
          // Solo el formulario de una tienda trae el campo; sin él, el horario no se toca.
          ...(f.has("horarioAtencion")
            ? { horarioAtencion: texto(f, "horarioAtencion") ?? "" }
            : {}),
        },
        ip,
      ),
    "Cambios guardados.",
  );
  revalidatePath("/maestros/locales");
  return resultado;
}

export async function accionEstadoLocal(
  localId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoLocal(actor, id.parse(localId), z.boolean().parse(activo), ip),
    activo ? "Local reactivado." : "Local desactivado.",
  );
  revalidatePath("/maestros/locales", "layout");
  return resultado;
}

export async function accionCrearCaja(
  localId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => crearCaja(actor, id.parse(localId), { nombre: texto(f, "nombre") ?? "" }, ip),
    "Caja agregada.",
  );
  revalidatePath(`/maestros/locales/${localId}`);
  return resultado;
}

export async function accionEstadoCaja(
  localId: string,
  cajaId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoCaja(actor, id.parse(cajaId), z.boolean().parse(activo), ip),
    activo ? "Caja reactivada." : "Caja desactivada.",
  );
  revalidatePath(`/maestros/locales/${localId}`);
  return resultado;
}

/** Desvincula un equipo de caja (por ejemplo, si se perdió la laptop). Su token deja de servir. */
export async function accionDesvincularEquipo(
  localId: string,
  equipoId: string,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => desvincularEquipo(actor, id.parse(equipoId), ip),
    "Equipo desvinculado.",
  );
  revalidatePath(`/maestros/locales/${id.parse(localId)}`);
  return resultado;
}

export async function accionCrearSerie(
  localId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const tipo = z.enum(TIPOS_DOCUMENTO_SERIE).safeParse(texto(f, "tipoDocumento"));
  if (!tipo.success) return { error: "Elige el tipo de documento." };
  const caja = texto(f, "cajaId");
  const resultado = await ejecutar(
    () =>
      crearSerie(
        actor,
        id.parse(localId),
        {
          tipoDocumento: tipo.data,
          serie: texto(f, "serie") ?? "",
          cajaId: caja ? id.parse(caja) : null,
        },
        ip,
      ),
    "Serie agregada.",
  );
  revalidatePath(`/maestros/locales/${localId}`);
  return resultado;
}

export async function accionEstadoSerie(
  localId: string,
  serieId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoSerie(actor, id.parse(serieId), z.boolean().parse(activo), ip),
    activo ? "Serie reactivada." : "Serie desactivada.",
  );
  revalidatePath(`/maestros/locales/${localId}`);
  return resultado;
}

/**
 * Montos en soles: acepta "S/ 1,000.00" o "1000" y deja que `core` valide el formato. La coma
 * se quita solo si separa miles: "1000,50" llega tal cual y `core` lo rechaza (no 100050).
 */
function soles(f: FormData, campo: string): string {
  const valor = (texto(f, campo) ?? "").replace(/^S\/\s*/i, "");
  return /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(valor) ? valor.replaceAll(",", "") : valor;
}

export async function accionGuardarLiberacion(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      cambiarPoliticaLiberacion(
        actor,
        { limiteNivel1: soles(f, "limiteNivel1"), limiteNivel2: soles(f, "limiteNivel2") },
        ip,
      ),
    "Montos guardados. Rigen para las compras que se envíen a liberación desde ahora.",
  );
  revalidatePath("/maestros/liberacion");
  return resultado;
}

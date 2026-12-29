"use server";

import {
  anonimizarCliente,
  asignarListaPrecio,
  buscarDuplicados,
  cambiarConsentimiento,
  cambiarEstadoCliente,
  crearCliente,
  editarCliente,
  ErrorDeNegocio,
  fusionarClientes,
  leerFichaCliente,
  quitarVinculoWeb,
  registrarSolicitudCancelacion,
  type Actor,
  type CanalSolicitudCancelacion,
  type AvisoDuplicado,
  type CambiosCliente,
  type DatosClienteNuevo,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";
import { marcasDeCancelacion } from "./marcas-cancelacion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida igual.
const esquemaId = z.uuid();

const MOTIVO_AVISO: Record<AvisoDuplicado["tipo"], string> = {
  TELEFONO_REPETIDO: "tiene el mismo teléfono",
  DNI_Y_RUC_PERSONA: "tiene el DNI o el RUC de la misma persona",
  NOMBRE_REPETIDO: "tiene el mismo nombre",
};

/** «Rosa Pérez (DNI 45678912) tiene el mismo teléfono», para mostrar antes de guardar. */
async function describirAvisos(actor: Actor, avisos: AvisoDuplicado[]): Promise<string[]> {
  const textos: string[] = [];
  for (const a of avisos) {
    const f = await leerFichaCliente(actor, a.clienteId);
    textos.push(
      `${f.nombre} (${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[f.tipoDocumento]} ${f.numeroDocumento}) ${MOTIVO_AVISO[a.tipo]}`,
    );
  }
  return textos;
}

function leerAlta(formulario: FormData) {
  return {
    tipoDocumento: (texto(formulario, "tipoDocumento") ??
      "1") as DatosClienteNuevo["tipoDocumento"],
    numeroDocumento: texto(formulario, "numeroDocumento") ?? "",
    nombre: texto(formulario, "nombre") ?? "",
    direccion: texto(formulario, "direccion"),
    telefono: texto(formulario, "telefono"),
    email: texto(formulario, "email"),
    aceptaMarketing: formulario.get("aceptaMarketing") === "on",
    consienteFechaNacimiento: formulario.get("consienteFechaNacimiento") === "on",
    fechaNacimiento: texto(formulario, "fechaNacimiento"),
  } satisfies DatosClienteNuevo;
}

/** Lo que se vuelve a mostrar si hubo error o avisos (React vacía el formulario). */
function valoresAlta(d: ReturnType<typeof leerAlta>): Record<string, string | null> {
  return {
    tipoDocumento: d.tipoDocumento,
    numeroDocumento: d.numeroDocumento,
    nombre: d.nombre,
    direccion: d.direccion,
    telefono: d.telefono,
    email: d.email,
    aceptaMarketing: d.aceptaMarketing ? "on" : null,
    consienteFechaNacimiento: d.consienteFechaNacimiento ? "on" : null,
    fechaNacimiento: d.fechaNacimiento,
  };
}

/**
 * Alta completa. Si hay posibles duplicados y no se confirmó, no guarda: devuelve los avisos
 * para que quien registra decida (regla 16 de la spec).
 */
export async function accionCrearCliente(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const datos = leerAlta(formulario);
  const confirmado = formulario.get("confirmarDuplicados") === "1";
  let id = "";
  let avisos: string[] = [];
  const resultado = await ejecutar(async () => {
    if (!confirmado) {
      const previo = await buscarDuplicados(actor, datos);
      if (previo.documentoExistente === null && previo.avisos.length > 0) {
        avisos = await describirAvisos(actor, previo.avisos);
        return;
      }
    }
    id = (await crearCliente(actor, datos, ip)).id;
  });
  if (resultado.error) return { ...resultado, valores: valoresAlta(datos) };
  if (avisos.length > 0) return { valores: { ...valoresAlta(datos), avisos } };
  revalidatePath("/clientes");
  redirect(`/clientes/${id}?creado=1`);
}

export async function accionEditarCliente(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const cambios: CambiosCliente = {
    nombre: texto(formulario, "nombre") ?? "",
    direccion: texto(formulario, "direccion"),
    telefono: texto(formulario, "telefono"),
    email: texto(formulario, "email"),
  };
  // El documento solo viene en el formulario del admin; el servidor lo vuelve a exigir.
  const tipo = texto(formulario, "tipoDocumento");
  const numero = texto(formulario, "numeroDocumento");
  if (tipo && numero) {
    cambios.tipoDocumento = tipo as CambiosCliente["tipoDocumento"];
    cambios.numeroDocumento = numero;
  }
  let ok = "Cambios guardados.";
  const resultado = await ejecutar(async () => {
    const r = await editarCliente(actor, esquemaId.parse(id), cambios, ip);
    if (r.campos.length === 0) ok = "No hay cambios que guardar.";
    if (r.avisos.length > 0) {
      ok += ` Ojo, posible duplicado: ${(await describirAvisos(actor, r.avisos)).join("; ")}.`;
    }
  });
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  if (resultado.error) {
    return {
      ...resultado,
      valores: {
        nombre: cambios.nombre ?? "",
        direccion: cambios.direccion ?? null,
        telefono: cambios.telefono ?? null,
        email: cambios.email ?? null,
        tipoDocumento: tipo,
        numeroDocumento: numero,
      },
    };
  }
  return { ok };
}

export async function accionCambiarEstadoCliente(
  id: string,
  activo: boolean,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => cambiarEstadoCliente(actor, esquemaId.parse(id), activo, ip),
    activo ? "Cliente reactivado." : "Cliente desactivado.",
  );
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

/** «Quitar vínculo» con la cuenta web (mis-compras.md, regla 9): solo `admin`, lo revisa core. */
export async function accionQuitarVinculoWeb(
  id: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(async () => {
    if (!(await quitarVinculoWeb(actor, esquemaId.parse(id), ip))) {
      throw new ErrorDeNegocio("SIN_VINCULO_WEB", "La ficha ya no estaba vinculada a la web.");
    }
  }, "Vínculo con la web quitado.");
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

export async function accionConsentimientoMarketing(
  id: string,
  acepta: boolean,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => cambiarConsentimiento(actor, esquemaId.parse(id), { tipo: "marketing", acepta }, ip),
    acepta ? "Marketing aceptado." : "Consentimiento de marketing retirado.",
  );
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

export async function accionRetirarFechaNacimiento(
  id: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      cambiarConsentimiento(
        actor,
        esquemaId.parse(id),
        { tipo: "fecha_nacimiento", consiente: false },
        ip,
      ),
    "Consentimiento retirado: la fecha de nacimiento se borró.",
  );
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

/** Da el consentimiento de la fecha de nacimiento y la guarda. */
export async function accionGuardarFechaNacimiento(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const fecha = texto(formulario, "fechaNacimiento");
  const resultado = await ejecutar(
    () =>
      cambiarConsentimiento(
        actor,
        esquemaId.parse(id),
        { tipo: "fecha_nacimiento", consiente: true, fecha },
        ip,
      ),
    "Fecha de nacimiento guardada.",
  );
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

/** Asigna la lista de precios del cliente; «sin lista» (vacío) la quita y vuelve a la base. */
export async function accionAsignarLista(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const listaId = texto(formulario, "listaPrecioId");
  let ok = "Lista de precios guardada.";
  const resultado = await ejecutar(async () => {
    const cambio = await asignarListaPrecio(actor, esquemaId.parse(id), listaId, ip);
    if (!cambio) ok = "No hay cambios que guardar.";
  });
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  return resultado.error ? resultado : { ok };
}

const eleccionFusion = z.enum(["destino", "origen"]).optional();

/** Une la ficha absorbida en la que queda (clientes.md, sección 13; solo `admin`). */
export async function accionFusionarClientes(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let destinoId: string | null = null;
  const resultado = await ejecutar(async () => {
    const elecciones = {
      telefono: eleccionFusion.parse(texto(formulario, "telefono") ?? undefined),
      correo: eleccionFusion.parse(texto(formulario, "correo") ?? undefined),
      direccion: eleccionFusion.parse(texto(formulario, "direccion") ?? undefined),
    };
    const r = await fusionarClientes(
      actor,
      {
        origenId: esquemaId.parse(texto(formulario, "origenId")),
        destinoId: esquemaId.parse(texto(formulario, "destinoId")),
        motivo: texto(formulario, "motivo") ?? "",
        elecciones: Object.fromEntries(
          Object.entries(elecciones).filter(([, v]) => v !== undefined),
        ),
      },
      ip,
    );
    destinoId = r.destinoId;
  });
  if (resultado.error) return { ...resultado, valores: { motivo: texto(formulario, "motivo") } };
  revalidatePath("/clientes");
  redirect(`/clientes/${destinoId}?unida=1`);
}

// --- Derecho de cancelación (clientes.md, sección 14) ----------------------------------------

/** C2: registra la solicitud del titular (solo admin; lo revisa `core`). */
export async function accionRegistrarSolicitudCancelacion(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const valores = {
    canal: texto(formulario, "canal"),
    recibidaEl: texto(formulario, "recibidaEl"),
    verificacion: texto(formulario, "verificacion"),
  };
  const resultado = await ejecutar(
    () =>
      registrarSolicitudCancelacion(
        actor,
        {
          clienteId: esquemaId.parse(id),
          canal: (valores.canal ?? "") as CanalSolicitudCancelacion,
          recibidaEl: valores.recibidaEl ?? "",
          verificacion: valores.verificacion ?? "",
        },
        ip,
      ),
    "Solicitud registrada: el plazo ya corre.",
  );
  if (resultado.error) return { ...resultado, valores };
  revalidatePath(`/clientes/${id}`);
  return resultado;
}

/** C13: anonimiza la ficha (y sus fichas unidas). No se deshace. */
export async function accionAnonimizarCliente(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const clienteId = esquemaId.parse(id);
  const resultado = await ejecutar(() =>
    anonimizarCliente(
      actor,
      {
        clienteId,
        confirmacion: texto(formulario, "confirmacion") ?? "",
        saldoInformado: formulario.get("saldoInformado") === "on",
        ...marcasDeCancelacion(formulario),
      },
      ip,
    ),
  );
  if (resultado.error) return resultado;
  revalidatePath("/clientes");
  redirect(`/clientes/${clienteId}?anonimizada=1`);
}

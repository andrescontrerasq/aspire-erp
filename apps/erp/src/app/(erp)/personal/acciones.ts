"use server";

import {
  anularCambioDeDia,
  anularHorario,
  anularMarca,
  cambiarFeriado,
  cesarTrabajador,
  corregirAsistencia,
  crearTrabajador,
  decidirHorasExtra,
  definirPinAsistencia,
  editarTrabajador,
  guardarCambioDeDia,
  guardarFeriado,
  guardarHorario,
  reingresarTrabajador,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { crudo, ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Fichas, horarios, correcciones y feriados (docs/modulos/trabajador.md). `core` autoriza cada
// acción (rol × tienda) y valida con Zod; aquí solo se leen los campos del formulario.

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

const id = (v: string) => z.uuid().parse(v);
const entero = (f: FormData, campo: string) => {
  const v = texto(f, campo);
  return v === null ? null : Number(v);
};

/** Los campos de la ficha que se pueden editar (el documento no cambia). */
function datosEditables(f: FormData) {
  return {
    nombres: texto(f, "nombres") ?? "",
    telefono: texto(f, "telefono"),
    emergenciaNombre: texto(f, "emergenciaNombre"),
    emergenciaTelefono: texto(f, "emergenciaTelefono"),
    cargo: texto(f, "cargo") ?? "",
    localId: texto(f, "localId") ?? "",
    vinculo: (texto(f, "vinculo") ?? "") as "planilla",
    jornadaSemanalHoras: entero(f, "jornadaSemanalHoras") ?? 48,
    fechaIngreso: texto(f, "fechaIngreso") ?? "",
    usuarioId: texto(f, "usuarioId"),
  };
}

export async function accionCrearTrabajador(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let nuevo = "";
  const resultado = await ejecutar(async () => {
    nuevo = await crearTrabajador(
      actor,
      {
        ...datosEditables(f),
        tipoDocumento: texto(f, "tipoDocumento") === "4" ? "4" : "1",
        numeroDocumento: texto(f, "numeroDocumento") ?? "",
      },
      ip,
    );
  });
  if (resultado.error) return resultado;
  revalidatePath("/personal");
  redirect(`/personal/${nuevo}`);
}

export async function accionEditarTrabajador(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => editarTrabajador(actor, id(trabajadorId), datosEditables(f), ip),
    "Ficha guardada.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionCesarTrabajador(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      cesarTrabajador(
        actor,
        id(trabajadorId),
        { fechaCese: texto(f, "fechaCese") ?? "", motivo: texto(f, "motivo") ?? "" },
        ip,
      ),
    "Cese registrado: desde el día siguiente ya no marca y su usuario vence ese día.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionReingresarTrabajador(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => reingresarTrabajador(actor, id(trabajadorId), texto(f, "fechaIngreso") ?? "", ip),
    "Reingreso registrado. Si tiene usuario, reactívalo en Usuarios.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionDefinirPin(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  return ejecutar(
    () => definirPinAsistencia(actor, id(trabajadorId), crudo(f, "pin"), ip),
    "PIN de asistencia definido: lo cambia en su primera marca.",
  );
}

export async function accionGuardarHorario(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const dias = [1, 2, 3, 4, 5, 6, 7].flatMap((d) => {
    const localId = texto(f, `local-${d}`);
    if (localId === null) return [];
    return [
      {
        diaSemana: d,
        localId,
        entrada: texto(f, `entrada-${d}`) ?? "",
        salida: texto(f, `salida-${d}`) ?? "",
        refrigerioMinutos: entero(f, `refrigerio-${d}`),
      },
    ];
  });
  const r = await ejecutar(
    () =>
      guardarHorario(
        actor,
        id(trabajadorId),
        { vigenteDesde: texto(f, "vigenteDesde") ?? "", dias },
        ip,
      ),
    "Horario guardado.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionAnularHorario(
  horarioId: string,
  trabajadorId: string,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(() => anularHorario(actor, id(horarioId), ip), "Horario anulado.");
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionGuardarCambioDeDia(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const tipo = texto(f, "tipo") ?? "";
  const base = { dia: texto(f, "dia") ?? "", nota: texto(f, "nota") };
  const entrada =
    tipo === "turno"
      ? {
          ...base,
          tipo: "turno" as const,
          localId: texto(f, "localId") ?? "",
          entrada: texto(f, "entrada") ?? "",
          salida: texto(f, "salida") ?? "",
          refrigerioMinutos: entero(f, "refrigerio"),
        }
      : { ...base, tipo };
  const r = await ejecutar(
    () => guardarCambioDeDia(actor, id(trabajadorId), entrada, ip),
    "Cambio del día guardado.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionAnularCambioDeDia(
  excepcionId: string,
  trabajadorId: string,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => anularCambioDeDia(actor, id(excepcionId), ip),
    "Cambio del día anulado.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionCorregirAsistencia(
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      corregirAsistencia(
        actor,
        id(trabajadorId),
        {
          dia: texto(f, "dia") ?? "",
          tipo: texto(f, "tipo") === "salida" ? "salida" : "entrada",
          hora: texto(f, "hora") ?? "",
          motivo: texto(f, "motivo") ?? "",
        },
        ip,
      ),
    "Corrección agregada.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  revalidatePath("/personal/asistencia");
  return r;
}

export async function accionAnularMarca(
  marcaId: string,
  trabajadorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => anularMarca(actor, id(marcaId), texto(f, "motivo") ?? "", ip),
    "Marca anulada.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  revalidatePath("/personal/asistencia");
  return r;
}

export async function accionDecidirHorasExtra(
  trabajadorId: string,
  dia: string,
  autorizada: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => decidirHorasExtra(actor, id(trabajadorId), { dia, autorizada }, ip),
    autorizada ? "Horas extra autorizadas." : "Horas extra marcadas como no autorizadas.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionGuardarFeriado(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      guardarFeriado(actor, { dia: texto(f, "dia") ?? "", nombre: texto(f, "nombre") ?? "" }, ip),
    "Feriado agregado.",
  );
  revalidatePath("/personal/feriados");
  return r;
}

export async function accionCambiarFeriado(
  feriadoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      cambiarFeriado(
        actor,
        id(feriadoId),
        { nombre: texto(f, "nombre") ?? "", activo: f.get("activo") === "on" },
        ip,
      ),
    "Feriado guardado.",
  );
  revalidatePath("/personal/feriados");
  return r;
}

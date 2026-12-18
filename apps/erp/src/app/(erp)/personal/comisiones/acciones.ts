"use server";

import {
  agregarAjuste,
  anularEsquema,
  cerrarMes,
  guardarEsquema,
  guardarMeta,
  marcarComisiona,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Esquema, metas, ajustes y cierre de comisiones (docs/modulos/comisiones.md). `core` autoriza
// cada acción (rol × tienda) y valida con Zod; aquí solo se leen los campos del formulario.

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

const id = (v: string) => z.uuid().parse(v);
const mes = (v: string) =>
  z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .parse(v);

export async function accionGuardarEsquema(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const tramos = [1, 2, 3].flatMap((n) => {
    const desde = texto(f, `desde-${n}`);
    const tasa = texto(f, `tasa-${n}`);
    return desde === null && tasa === null
      ? []
      : [{ desdeCumplimiento: desde ?? "", tasa: tasa ?? "" }];
  });
  const r = await ejecutar(
    () =>
      guardarEsquema(
        actor,
        {
          vigenteDesde: `${texto(f, "vigenteDesde") ?? ""}-01`,
          tasaBase: texto(f, "tasaBase") ?? "",
          tramos,
          factorLiquidacion: texto(f, "factorLiquidacion") ?? "",
        },
        ip,
      ),
    "Esquema guardado.",
  );
  revalidatePath("/personal/comisiones/esquema");
  return r;
}

export async function accionAnularEsquema(esquemaId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(() => anularEsquema(actor, id(esquemaId), ip), "Esquema anulado.");
  revalidatePath("/personal/comisiones/esquema");
  return r;
}

export async function accionMarcarComisiona(
  trabajadorId: string,
  valor: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => marcarComisiona(actor, id(trabajadorId), valor, ip),
    valor ? "Desde ahora comisiona." : "Ya no comisiona.",
  );
  revalidatePath(`/personal/${trabajadorId}`);
  return r;
}

export async function accionGuardarMeta(
  trabajadorId: string,
  mesMeta: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      guardarMeta(
        actor,
        id(trabajadorId),
        { mes: mes(mesMeta), monto: texto(f, "meta") ?? "", motivo: texto(f, "motivo") },
        ip,
      ),
    "Meta guardada.",
  );
  revalidatePath("/personal/comisiones");
  return r;
}

export async function accionAgregarAjuste(
  mesAjuste: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      agregarAjuste(
        actor,
        id(texto(f, "trabajadorId") ?? ""),
        { mes: mes(mesAjuste), monto: texto(f, "monto") ?? "", motivo: texto(f, "motivo") ?? "" },
        ip,
      ),
    "Ajuste agregado.",
  );
  revalidatePath("/personal/comisiones");
  return r;
}

export async function accionCerrarMes(mesCierre: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () => cerrarMes(actor, mes(mesCierre), ip),
    "Mes cerrado: el cálculo quedó guardado.",
  );
  revalidatePath("/personal/comisiones");
  return r;
}

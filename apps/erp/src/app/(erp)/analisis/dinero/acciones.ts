"use server";

import {
  anularMovimientoDinero,
  asignarMedioACuenta,
  crearCuentaDinero,
  editarCuentaDinero,
  registrarMovimientoDinero,
  registrarTrasladoDinero,
  sustentarMovimientoDinero,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Cuadro de banco y efectivo (docs/modulos/contabilidad.md §12.6). La autorización y la
// validación las hace core (dinero.registrar y dinero.cuentas, con Zod).

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

const montoDe = (f: FormData, campo: string) => texto(f, campo)?.replace(",", ".") ?? "";

function refrescar(): void {
  revalidatePath("/analisis/dinero", "layout");
}

export async function accionAnotarMovimiento(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      registrarMovimientoDinero(
        actor,
        {
          cuentaId: texto(f, "cuentaId") ?? "",
          fecha: texto(f, "fecha") ?? "",
          sentido: (texto(f, "sentido") ?? "") as "ingreso" | "salida",
          monto: montoDe(f, "monto"),
          numeroOperacion: texto(f, "numeroOperacion"),
          descripcion: texto(f, "descripcion") ?? "",
          comprobante: texto(f, "comprobante"),
          nota: texto(f, "nota"),
        },
        ip,
      ),
    "Movimiento anotado.",
  );
  refrescar();
  return r;
}

export async function accionTraslado(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      registrarTrasladoDinero(
        actor,
        {
          desdeCuentaId: texto(f, "desdeCuentaId") ?? "",
          haciaCuentaId: texto(f, "haciaCuentaId") ?? "",
          fecha: texto(f, "fecha") ?? "",
          monto: montoDe(f, "monto"),
          numeroOperacion: texto(f, "numeroOperacion"),
          descripcion: texto(f, "descripcion") ?? "",
        },
        ip,
      ),
    "Traslado anotado.",
  );
  refrescar();
  return r;
}

export async function accionSustentar(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      sustentarMovimientoDinero(
        actor,
        {
          origen: (texto(f, "origen") ?? "") as "manual",
          origenId: texto(f, "origenId") ?? "",
          comprobante: texto(f, "comprobante") ?? "",
          nota: texto(f, "nota"),
        },
        ip,
      ),
    "Sustentado.",
  );
  refrescar();
  return r;
}

export async function accionAnular(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      anularMovimientoDinero(
        actor,
        { id: texto(f, "id") ?? "", motivo: texto(f, "motivo") ?? "" },
        ip,
      ),
    "Anulado.",
  );
  refrescar();
  return r;
}

export async function accionCrearCuenta(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      crearCuentaDinero(
        actor,
        {
          tipo: (texto(f, "tipo") ?? "") as "banco",
          nombre: texto(f, "nombre") ?? "",
        },
        ip,
      ),
    "Cuenta creada.",
  );
  refrescar();
  return r;
}

export async function accionEditarCuenta(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      editarCuentaDinero(
        actor,
        {
          id: texto(f, "id") ?? "",
          nombre: texto(f, "nombre") ?? "",
          activa: f.get("activa") === "on",
          saldoInicial: texto(f, "saldoInicial")?.replace(",", ".") ?? null,
          saldoInicialFecha: texto(f, "saldoInicialFecha"),
        },
        ip,
      ),
    "Cuenta guardada.",
  );
  refrescar();
  return r;
}

export async function accionAsignarMedio(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const r = await ejecutar(
    () =>
      asignarMedioACuenta(
        actor,
        {
          medio: (texto(f, "medio") ?? "") as "yape",
          cuentaId: texto(f, "cuentaId") ?? "",
        },
        ip,
      ),
    "Medio asignado.",
  );
  refrescar();
  return r;
}

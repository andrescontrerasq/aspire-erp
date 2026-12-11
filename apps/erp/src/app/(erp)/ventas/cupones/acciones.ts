"use server";

// Cupones (docs/modulos/cupones.md, sección 5): crear, editar y desactivar (`cupones.gestionar`:
// admin y gerente) y aprobar o rechazar el que deja productos bajo costo
// (`ventas.aprobar_bajo_costo`: solo admin, nunca quien lo creó). La autorización y las reglas
// las hace `core`; aquí solo se lee el formulario y se valida su forma con Zod.
import {
  aprobarCuponBajoCosto,
  crearCupon,
  desactivarCupon,
  editarCupon,
  rechazarCuponBajoCosto,
  type EntradaCupon,
  type ResultadoGuardarCupon,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida igual.
const esquemaId = z.uuid();

const MONTO = /^\d+(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const montoOpcional = (nombre: string) =>
  z.string().regex(MONTO, `${nombre}: escribe un monto como 150 o 150.50.`).nullable();

const enteroOpcional = (nombre: string) =>
  z
    .string()
    .regex(/^\d+$/, `${nombre}: escribe un número entero.`)
    .transform(Number)
    .refine((n) => n > 0, `${nombre} debe ser mayor que cero.`)
    .nullable();

const esquemaFormulario = z
  .object({
    codigo: z
      .string({ error: "Escribe el código." })
      .min(1, "Escribe el código.")
      .max(30, "El código tiene hasta 30 caracteres."),
    descripcion: z.string().max(500, "La descripción tiene hasta 500 caracteres."),
    tipo: z.enum(["porcentaje", "monto_fijo", "envio_gratis"], { error: "Elige el tipo." }),
    valor: montoOpcional("El valor"),
    alcance: z.enum(["pedido", "categoria", "marca"], { error: "Elige el alcance." }),
    categoriaId: z.uuid().nullable(),
    marcaId: z.uuid().nullable(),
    canalWeb: z.boolean(),
    canalTienda: z.boolean(),
    canalChat: z.boolean(),
    vigenteDesde: z.string().regex(FECHA, "Revisa la fecha de inicio.").nullable(),
    vigenteHasta: z.string().regex(FECHA, "Revisa la fecha de fin.").nullable(),
    usosMaximos: enteroOpcional("Los usos totales"),
    usosPorDocumento: enteroOpcional("Los usos por documento"),
    compraMinima: montoOpcional("La compra mínima"),
    topeDescuento: montoOpcional("El tope"),
  })
  .transform((d) => ({
    ...d,
    // Lo que no corresponde al tipo o al alcance elegido no se envía (el formulario lo oculta).
    valor: d.tipo === "envio_gratis" ? null : d.valor,
    topeDescuento: d.tipo === "porcentaje" ? d.topeDescuento : null,
    categoriaId: d.alcance === "categoria" ? d.categoriaId : null,
    marcaId: d.alcance === "marca" ? d.marcaId : null,
  }));

const CAMPOS_TEXTO = [
  "codigo",
  "descripcion",
  "tipo",
  "valor",
  "alcance",
  "categoriaId",
  "marcaId",
  "vigenteDesde",
  "vigenteHasta",
  "usosMaximos",
  "usosPorDocumento",
  "compraMinima",
  "topeDescuento",
] as const;
const CANALES = ["canalWeb", "canalTienda", "canalChat"] as const;

/** Lo que se vuelve a mostrar si hubo error (React vacía el formulario). */
function valores(formulario: FormData): Record<string, string | null> {
  const v: Record<string, string | null> = {};
  for (const c of CAMPOS_TEXTO) v[c] = texto(formulario, c);
  for (const c of CANALES) v[c] = formulario.get(c) === "on" ? "on" : null;
  return v;
}

function leer(formulario: FormData): EntradaCupon {
  const v = valores(formulario);
  return esquemaFormulario.parse({
    ...v,
    descripcion: v.descripcion ?? "",
    canalWeb: v.canalWeb === "on",
    canalTienda: v.canalTienda === "on",
    canalChat: v.canalChat === "on",
  });
}

/** A dónde va después de guardar: la ficha del cupón, con el aviso de bajo costo si lo hay. */
function destino(r: ResultadoGuardarCupon): string {
  const q = new URLSearchParams({ guardado: r.estado });
  if (r.skusBajoCosto.length > 0) q.set("bajoCosto", String(r.skusBajoCosto.length));
  return `/ventas/cupones/${r.id}?${q.toString()}`;
}

export async function accionCrearCupon(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const salida: { guardado?: ResultadoGuardarCupon } = {};
  const resultado = await ejecutar(async () => {
    salida.guardado = await crearCupon(actor, leer(formulario), ip);
  });
  if (!salida.guardado) return { ...resultado, valores: valores(formulario) };
  revalidatePath("/ventas/cupones");
  redirect(destino(salida.guardado));
}

export async function accionEditarCupon(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const salida: { guardado?: ResultadoGuardarCupon } = {};
  const resultado = await ejecutar(async () => {
    salida.guardado = await editarCupon(actor, esquemaId.parse(id), leer(formulario), ip);
  });
  if (!salida.guardado) return { ...resultado, valores: valores(formulario) };
  revalidatePath("/ventas/cupones");
  redirect(destino(salida.guardado));
}

export async function accionDesactivarCupon(id: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () => desactivarCupon(actor, esquemaId.parse(id), ip),
    "Cupón desactivado: ya no se puede usar.",
  );
  revalidatePath("/ventas/cupones");
  revalidatePath(`/ventas/cupones/${id}`);
  return r;
}

/**
 * Aprobar o rechazar un cupón bajo costo desde «Por aprobar». Sin revalidar la ruta, como las
 * otras tarjetas: la tarjeta muestra el resultado y la lista la quita al refrescarse sola.
 */
export async function accionResponderCupon(datos: {
  id: string;
  aprobar: boolean;
}): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const entrada = z.object({ id: z.uuid(), aprobar: z.boolean() }).parse(datos);
  return ejecutar(
    () =>
      entrada.aprobar
        ? aprobarCuponBajoCosto(actor, entrada.id, ip)
        : rechazarCuponBajoCosto(actor, entrada.id, ip),
    entrada.aprobar
      ? "Aprobado: el cupón ya se puede usar."
      : "Rechazado: el cupón quedó desactivado.",
  );
}

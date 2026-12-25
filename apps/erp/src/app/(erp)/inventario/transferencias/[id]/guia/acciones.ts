"use server";

// Acciones de la guía de remisión de una transferencia (docs/modulos/facturacion.md, 13.4 a 13.9).
// Los permisos y las reglas los verifica `core`. Los datos del conductor nunca se devuelven ni se
// registran aquí.
import {
  consultarGuiaAhora,
  descartarGuia,
  emitirGuia,
  registrarBajaGuia,
  registrarEventoGuia,
  registrarGuiaDeSunat,
  puedeEnAlgunLocal,
  type DatosEmitirGuia,
  type ResultadoEnvioGuia,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { proveedorDeGuias, TOPE_GUIA_MS } from "@/servidor/guias";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();

const entero = (valor: string | null) => (/^\d{1,9}$/.test(valor ?? "") ? Number(valor) : 0);

const ruta = (transferenciaId: string) => `/inventario/transferencias/${transferenciaId}`;

/** La guía se ve en su transferencia y en Inventario → Guías de remisión. */
function refrescar(transferenciaId: string) {
  revalidatePath(ruta(transferenciaId));
  revalidatePath("/inventario/guias", "layout");
}

/** Lo que escribió la persona, con la forma que valida `core`. */
function leerTraslado(f: FormData): Pick<DatosEmitirGuia, "traslado" | "conductorId"> {
  const forma = z
    .enum(["vehiculo_propio", "empresa_transporte", "taxi_moto"], {
      error: "Elige quién lleva la mercadería.",
    })
    .parse(f.get("forma"));
  const propio = forma === "vehiculo_propio";
  const conductorId = propio ? texto(f, "conductorId") : null;
  const campo = (nombre: string) => texto(f, nombre) ?? "";
  return {
    conductorId,
    traslado: {
      forma,
      pesoBrutoKg: campo("pesoBrutoKg").replace(",", "."),
      bultos: entero(texto(f, "bultos")),
      fechaTraslado: campo("fechaTraslado"),
      vehiculoM1L: forma === "taxi_moto" || (propio && f.get("vehiculoM1L") === "1"),
      placa: texto(f, "placa"),
      conductor:
        propio && conductorId === null
          ? {
              tipoDocumento: z
                .enum(["1", "4", "7"], { error: "Elige el tipo de documento del conductor." })
                .parse(f.get("conductorTipoDocumento")),
              numeroDocumento: campo("conductorNumeroDocumento"),
              nombres: campo("conductorNombres"),
              apellidos: campo("conductorApellidos"),
              licencia: campo("conductorLicencia"),
            }
          : null,
      transportista: propio
        ? null
        : { ruc: campo("transportistaRuc"), razonSocial: campo("transportistaRazonSocial") },
    },
  };
}

export async function accionEmitirGuia(
  transferenciaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(transferenciaId);
  const resultado = await ejecutar(() =>
    emitirGuia(
      actor,
      { transferenciaId: id, ...leerTraslado(formulario) },
      { proveedor: proveedorDeGuias(), timeoutMs: TOPE_GUIA_MS, ip },
    ),
  );
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(ruta(id));
}

export async function accionRegistrarGuiaDeSunat(
  transferenciaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(transferenciaId);
  let faltan = false;
  let numero = "";
  const resultado = await ejecutar(async () => {
    const r = await registrarGuiaDeSunat(
      actor,
      {
        transferenciaId: id,
        serie: texto(formulario, "serie") ?? "",
        correlativo: entero(texto(formulario, "correlativo")),
        fechaEmision: texto(formulario, "fechaEmision") ?? "",
        confirmaAceptada: formulario.get("confirmaAceptada") === "1",
        ...leerTraslado(formulario),
      },
      { ip },
    );
    numero = r.numero;
    faltan = r.faltantes.length > 0;
  });
  if (resultado.error) return resultado;
  refrescar(id);
  // El contador registra guías, pero no abre transferencias.
  if (!puedeEnAlgunLocal(actor, "transferencias.gestionar")) {
    return {
      ok: faltan
        ? `Guía ${numero} registrada. El stock libre no alcanza: avisa a operaciones.`
        : `Guía ${numero} registrada.`,
    };
  }
  redirect(`${ruta(id)}?guia=${faltan ? "faltan" : "registrada"}`);
}

function mensajeDeConsulta(r: ResultadoEnvioGuia): string {
  if (r.siguiente.tipo === "ocupado") return "Ya se está consultando. Prueba en unos segundos.";
  if (r.siguiente.tipo === "detenido") return "Consultada: hay algo por revisar.";
  if (r.estado === "pendiente") return "Nubefact todavía no la recibe. Se vuelve a intentar sola.";
  if (r.estado === "enviado") return "SUNAT todavía no responde. Se vuelve a consultar sola.";
  return "Consultada: el estado ya está al día.";
}

export async function accionConsultarGuia(
  transferenciaId: string,
  guiaId: string,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let ok = "";
  const resultado = await ejecutar(async () => {
    const r = await consultarGuiaAhora(actor, esquemaId.parse(guiaId), {
      proveedor: proveedorDeGuias(),
      timeoutMs: TOPE_GUIA_MS,
      ip,
    });
    ok = mensajeDeConsulta(r);
  });
  refrescar(esquemaId.parse(transferenciaId));
  return resultado.error ? resultado : { ok };
}

export async function accionDescartarGuia(
  transferenciaId: string,
  guiaId: string,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      descartarGuia(actor, esquemaId.parse(guiaId), {
        proveedor: proveedorDeGuias(),
        timeoutMs: TOPE_GUIA_MS,
        ip,
      }),
    "Guía descartada.",
  );
  refrescar(esquemaId.parse(transferenciaId));
  return resultado;
}

export async function accionRegistrarBajaGuia(
  transferenciaId: string,
  guiaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      registrarBajaGuia(
        actor,
        {
          guiaId: esquemaId.parse(guiaId),
          fecha: texto(formulario, "fecha") ?? "",
          motivo: texto(formulario, "motivo") ?? "",
        },
        { ip },
      ),
    "Baja registrada: las unidades volvieron a estar disponibles.",
  );
  refrescar(esquemaId.parse(transferenciaId));
  return resultado;
}

export async function accionRegistrarEventoGuia(
  transferenciaId: string,
  guiaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      registrarEventoGuia(
        actor,
        {
          guiaId: esquemaId.parse(guiaId),
          numero: texto(formulario, "numero") ?? "",
          nota: texto(formulario, "nota") ?? "",
        },
        { ip },
      ),
    "Guía por evento anotada.",
  );
  refrescar(esquemaId.parse(transferenciaId));
  return resultado;
}

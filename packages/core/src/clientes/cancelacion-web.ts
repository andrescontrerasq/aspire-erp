// Completar el derecho de cancelación (docs/modulos/clientes.md, sección 14.8; aprobada por Andrés
// el 2026-12-29, Ley 29733): solicitudes y pedidos web sin ficha, garantías, borrado automático y
// aviso a la tienda. Reglas puras: la migración 0064 y los servicios de la entrega 3 las llaman.
import { z } from "zod";
import { diaEnLima } from "../acceso/vigencia";
import { ErrorDeNegocio } from "../errores";
import type { EstadoCaso } from "../garantias/reglas";
import type { EstadoPagoPasarela, ResultadoPagoPasarela } from "../tienda/pago-web";
import type { EstadoPedidoWeb } from "../tienda/pedido-web";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import type { PendienteDeCancelacion } from "./cancelacion";
import { problemaDocumento } from "./cliente-rapido";

/** C20 y C26 (CA-P8 y CA-P11): plazos provisionales hasta que los confirme un abogado. */
export const DIAS_BORRADO_PEDIDO_SIN_COBRO = 30;
export const MESES_BORRADO_PEDIDO_CON_COBRO = 12;
export const DIAS_BORRADO_CASO_GARANTIA = 30;

// --------------------------------------------------------------- Solicitud sin ficha (C16)

export interface DatosSolicitudSinFicha {
  documento: { tipo: TipoDocumentoIdentidad; numero: string } | null;
  correo: string | null;
  /** `GR-000012`: quien compró sin cliente y dejó su contacto en un caso de garantía. */
  casoNumero: string | null;
}

/** Con qué se busca a quien no tiene ficha: al menos un dato, y todos bien escritos. */
export function normalizarSolicitudSinFicha(
  entrada: Partial<DatosSolicitudSinFicha>,
): DatosSolicitudSinFicha {
  const correo = entrada.correo?.trim().toLowerCase() ?? "";
  const casoNumero = entrada.casoNumero?.trim().toUpperCase() ?? "";
  const documento = entrada.documento
    ? { tipo: entrada.documento.tipo, numero: entrada.documento.numero.trim().toUpperCase() }
    : null;
  if (documento) {
    const problema = problemaDocumento(documento.tipo, documento.numero);
    if (problema) throw new ErrorDeNegocio("SOLICITUD_INVALIDA", problema);
  }
  if (correo !== "" && !z.email().safeParse(correo).success) {
    throw new ErrorDeNegocio("SOLICITUD_INVALIDA", "El correo no es válido.");
  }
  if (casoNumero !== "" && !/^GR-\d{6,}$/.test(casoNumero)) {
    throw new ErrorDeNegocio(
      "SOLICITUD_INVALIDA",
      "El número del caso de garantía es como GR-000012.",
    );
  }
  if (!documento && correo === "" && casoNumero === "") {
    throw new ErrorDeNegocio(
      "SOLICITUD_INVALIDA",
      "Anota su documento, su correo o el número de su caso de garantía.",
    );
  }
  return { documento, correo: correo || null, casoNumero: casoNumero || null };
}

// --------------------------------------------------------- Qué pedidos sin ficha se vacían (C17)

interface Documento {
  tipo: string;
  numero: string;
}
const claveDocumento = (d: Documento) => `${d.tipo.trim()}|${d.numero.trim().toUpperCase()}`;
const claveCorreo = (correo: string) => correo.trim().toLowerCase();

/**
 * De los pedidos web sin ficha: los de su documento se vacían siempre; los que tienen su correo y
 * otro documento se muestran (`porMarcar`) y solo se vacían si el admin los marcó.
 */
export function pedidosWebSinFicha(datos: {
  documentos: readonly Documento[];
  correos: readonly string[];
  pedidos: readonly { id: string; documento: Documento; correo: string }[];
  marcados: readonly string[];
}): { vaciar: string[]; porMarcar: string[] } {
  const documentos = new Set(datos.documentos.map(claveDocumento));
  const correos = new Set(datos.correos.map(claveCorreo));
  const suyos: string[] = [];
  const porMarcar: string[] = [];
  for (const p of datos.pedidos) {
    if (documentos.has(claveDocumento(p.documento))) suyos.push(p.id);
    else if (correos.has(claveCorreo(p.correo))) porMarcar.push(p.id);
  }
  // Un pedido suyo marcado de más no estorba: ya se vacía.
  if (datos.marcados.some((id) => !porMarcar.includes(id) && !suyos.includes(id))) {
    throw new ErrorDeNegocio(
      "PEDIDO_NO_CORRESPONDE",
      "Uno de los pedidos marcados no tiene su documento ni su correo.",
    );
  }
  return {
    vaciar: [...suyos, ...porMarcar.filter((id) => datos.marcados.includes(id))],
    porMarcar,
  };
}

// ------------------------------------------------------------------------ Lo que frena (C18, C24)

export interface PedidoWebParaCancelar {
  numero: string;
  estado: EstadoPedidoWeb;
  venceEn: Date;
  canceladoEn: Date | null;
  cobros: readonly {
    estado: Extract<EstadoPagoPasarela, "aprobado" | "rechazado">;
    /** Nulo mientras el worker no lo procesa. */
    resultado: ResultadoPagoPasarela | null;
    procesadoEn: Date | null;
    /** Cuándo el admin cerró un cobro «a revisar». */
    resueltoEn: Date | null;
  }[];
  devoluciones: readonly {
    estado: Exclude<EstadoPagoPasarela, "aprobado" | "rechazado">;
    /** Cuándo se envió o se hizo a mano; nulo si no se terminó. */
    cerradaEn: Date | null;
  }[];
}

const cobroSinCerrar = (c: PedidoWebParaCancelar["cobros"][number]) =>
  c.resultado === null || (c.resultado === "a_revisar" && c.resueltoEn === null);
const devolucionSinTerminar = (d: PedidoWebParaCancelar["devoluciones"][number]) =>
  d.estado === "pendiente" || d.estado === "fallida";

/**
 * Lo abierto de un pedido web, con o sin ficha. Uno que espera el pago deja de frenar en el
 * instante en que vence, aunque la tarea aún no lo haya marcado (como `decidirAviso`).
 */
export function pendientesDePedidoWeb(
  p: PedidoWebParaCancelar,
  ahora: Date,
): PendienteDeCancelacion[] {
  const pendientes: PendienteDeCancelacion[] = [];
  if (p.estado === "esperando_pago" && ahora.getTime() < p.venceEn.getTime()) {
    pendientes.push({
      tipo: "pedido_web",
      referencia: `pedido web ${p.numero} (esperando pago)`,
    });
  }
  if (p.estado === "pagado") {
    pendientes.push({ tipo: "pedido_web", referencia: `pedido web ${p.numero} (sin entregar)` });
  }
  if (p.cobros.some(cobroSinCerrar)) {
    pendientes.push({ tipo: "pago_web", referencia: `pago del pedido web ${p.numero} sin cerrar` });
  }
  if (p.devoluciones.some(devolucionSinTerminar)) {
    pendientes.push({
      tipo: "pago_web",
      referencia: `devolución del pedido web ${p.numero} sin terminar`,
    });
  }
  return pendientes;
}

/** C24: con el caso abierto la tienda tiene su producto y necesita avisarle. */
export function pendienteDeCasoGarantia(caso: {
  numero: string;
  estado: EstadoCaso;
}): PendienteDeCancelacion | null {
  if (caso.estado === "cerrado" || caso.estado === "anulado") return null;
  return { tipo: "garantia", referencia: `caso de garantía ${caso.numero} abierto` };
}

// ------------------------------------------------------------------ Borrado automático (C20, C26)

/** Días calendario después de un día `AAAA-MM-DD`. */
function masDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** El mismo día, N meses después; si ese mes no lo tiene, su último día. */
function masMeses(dia: string, meses: number): string {
  const [anio, mes, d] = dia.split("-").map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(anio, mes + meses, 0)).getUTCDate();
  return new Date(Date.UTC(anio, mes - 1 + meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/**
 * El día de Lima desde el que la tarea vacía un pedido web sin venta, o nulo si no le toca: tiene
 * algo abierto (C18) o se llegó a pagar, y entonces solo se vacía con su ficha.
 */
export function fechaBorradoPedidoWeb(p: PedidoWebParaCancelar, ahora: Date): string | null {
  if (pendientesDePedidoWeb(p, ahora).length > 0) return null;
  const aprobados = p.cobros.filter((c) => c.estado === "aprobado");
  if (p.estado === "despachado" || aprobados.some((c) => c.resultado === "pagado")) return null;
  if (aprobados.length === 0) {
    const cierre = p.estado === "cancelado" ? p.canceladoEn : p.venceEn;
    return cierre && masDias(diaEnLima(cierre), DIAS_BORRADO_PEDIDO_SIN_COBRO);
  }
  const cierres = [
    ...aprobados.map((c) => c.resueltoEn ?? c.procesadoEn),
    ...p.devoluciones.map((d) => d.cerradaEn),
  ].filter((f) => f !== null);
  if (cierres.length === 0) return null;
  const ultimo = new Date(Math.max(...cierres.map((f) => f.getTime())));
  return masMeses(diaEnLima(ultimo), MESES_BORRADO_PEDIDO_CON_COBRO);
}

/** El día de Lima desde el que se borra el contacto de un caso; nulo si sigue abierto. */
export function fechaBorradoCaso(caso: {
  estado: EstadoCaso;
  /** Cuándo se cerró o se anuló. */
  terminadoEn: Date | null;
}): string | null {
  if (caso.estado !== "cerrado" && caso.estado !== "anulado") return null;
  return caso.terminadoEn && masDias(diaEnLima(caso.terminadoEn), DIAS_BORRADO_CASO_GARANTIA);
}

/** Si ya llegó el día de borrar, en Lima. */
export function tocaBorrar(fecha: string | null, ahora: Date): boolean {
  return fecha !== null && diaEnLima(ahora) >= fecha;
}

// --------------------------------------------------------------- Aviso a la tienda (C28 y C29)

/**
 * Las cuentas de la tienda que se mandan borrar: las verificadas con código y las que el admin
 * marcó de las usadas en sus pedidos. Una cuenta que hoy está vinculada a la ficha de otra persona
 * no sale ni se puede marcar: ya se probó que es de alguien más.
 */
export function cuentasParaAvisar(datos: {
  /** Vinculadas con el código de «Mis compras», ahora o antes. */
  verificadas: readonly string[];
  /** Las de sus pedidos web y la guardada al crear su ficha. */
  usadas: readonly string[];
  deOtraFicha: readonly string[];
  marcadas: readonly string[];
}): { avisar: string[]; sinVerificar: string[] } {
  const propias = (cuentas: readonly string[]) =>
    [...new Set(cuentas)].filter((c) => !datos.deOtraFicha.includes(c));
  const verificadas = propias(datos.verificadas);
  const sinVerificar = propias(datos.usadas).filter((c) => !verificadas.includes(c));
  if (datos.marcadas.some((c) => !sinVerificar.includes(c) && !verificadas.includes(c))) {
    throw new ErrorDeNegocio(
      "CUENTA_NO_CORRESPONDE",
      "Una de las cuentas marcadas no se usó en sus pedidos o es de otra persona.",
    );
  }
  return {
    avisar: [...verificadas, ...sinVerificar.filter((c) => datos.marcadas.includes(c))],
    sinVerificar,
  };
}

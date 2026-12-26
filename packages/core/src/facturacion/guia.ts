// Datos y armado de la guía de remisión remitente de una transferencia, motivo 04
// (docs/modulos/facturacion.md, 13.6). Funciones puras: sin costos, precios ni valores.
import { ErrorDeNegocio } from "../errores";
import { validarCantidad } from "../inventario/lineas";
import { esRucValido, esSerieValida } from "../maestros/validaciones";
import { limpiarTexto } from "./comun";
import { esCorrelativoValido, esFechaValida } from "./documento";

/** Hasta cuántos días después de la emisión se puede declarar el traslado (GR-P6). */
export const DIAS_MAXIMOS_TRASLADO = 3;
const BULTOS_MAXIMOS = 999_999;
const DESCRIPCION_MAXIMA = 250;

/** Quién lleva la mercadería. El primero es transporte privado; los otros dos, público. */
export type FormaTraslado = "vehiculo_propio" | "empresa_transporte" | "taxi_moto";
export type ModalidadTraslado = "privado" | "publico";

/** Datos personales (Ley 29733, 13.12): nunca van en logs, auditoría ni mensajes de error. */
export interface ConductorGuia {
  /** Catálogo SUNAT 06: `1` DNI, `4` carné de extranjería, `7` pasaporte. */
  tipoDocumento: "1" | "4" | "7";
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  licencia: string;
}

export interface TransportistaGuia {
  ruc: string;
  razonSocial: string;
}

/** Lo que escribe quien emite. */
export interface TrasladoIngresado {
  forma: FormaTraslado;
  /** Kilos con hasta 3 decimales, como texto. */
  pesoBrutoKg: string;
  bultos: number;
  /** `AAAA-MM-DD`: inicio del traslado (privado) o entrega al transportista (público). */
  fechaTraslado: string;
  /** Auto de hasta 8 pasajeros o moto. Solo se pregunta en el vehículo propio. */
  vehiculoM1L: boolean;
  placa: string | null;
  conductor: ConductorGuia | null;
  transportista: TransportistaGuia | null;
}

/** Validado y normalizado. Lo que su forma no pide queda en `null`: no se guarda. */
export interface TrasladoValido extends TrasladoIngresado {
  modalidad: ModalidadTraslado;
}

export interface LocalGuia {
  localId: string;
  direccion: string;
  ubigeo: string;
  codigoEstablecimiento: string;
}

export interface GuiaParaEmitir {
  serie: string;
  correlativo: number;
  /** Día de emisión en Lima, `AAAA-MM-DD`. */
  fechaEmision: string;
  /** `TR-000123`: va en las observaciones. */
  numeroTransferencia: string;
  /** Destinatario: la propia empresa. */
  empresa: { ruc: string; razonSocial: string; direccionFiscal: string };
  partida: LocalGuia;
  llegada: LocalGuia;
  traslado: TrasladoIngresado;
  lineas: readonly { codigo: string; descripcion: string; cantidad: number }[];
}

/** Cuerpo de `generar_guia`. Los campos opcionales solo van cuando aplican. */
export interface GuiaNubefact {
  operacion: "generar_guia";
  tipo_de_comprobante: 7;
  serie: string;
  numero: number;
  cliente_tipo_de_documento: 6;
  cliente_numero_de_documento: string;
  cliente_denominacion: string;
  cliente_direccion: string;
  fecha_de_emision: string;
  observaciones: string;
  motivo_de_traslado: "04";
  peso_bruto_total: string;
  peso_bruto_unidad_de_medida: "KGM";
  numero_de_bultos: number;
  /** `01` público, `02` privado. */
  tipo_de_transporte: "01" | "02";
  fecha_de_inicio_de_traslado: string;
  fecha_de_entrega_al_transportista?: string;
  transportista_documento_tipo?: 6;
  transportista_documento_numero?: string;
  transportista_denominacion?: string;
  transportista_placa_numero?: string;
  conductor_documento_tipo?: ConductorGuia["tipoDocumento"];
  conductor_documento_numero?: string;
  conductor_nombre?: string;
  conductor_apellidos?: string;
  conductor_numero_licencia?: string;
  /** `06`: traslado en vehículo de categoría M1 o L. */
  sunat_envio_indicador?: "06";
  punto_de_partida_ubigeo: string;
  punto_de_partida_direccion: string;
  punto_de_partida_codigo_establecimiento_sunat: string;
  punto_de_llegada_ubigeo: string;
  punto_de_llegada_direccion: string;
  punto_de_llegada_codigo_establecimiento_sunat: string;
  enviar_automaticamente_al_cliente: false;
  items: { unidad_de_medida: "NIU"; codigo: string; descripcion: string; cantidad: string }[];
}

function rechazar(codigo: string, mensaje: string): never {
  throw new ErrorDeNegocio(codigo, mensaje);
}

/** `fecha` más `dias`, en calendario. `fecha` es `AAAA-MM-DD` válida. */
export function masDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Sin guiones ni espacios, en mayúsculas. */
function normalizarCodigo(texto: string): string {
  return texto.replace(/[\s-]+/g, "").toUpperCase();
}

export function validarPlaca(texto: string): string {
  const placa = normalizarCodigo(texto);
  if (!/^[A-Z0-9]{6,8}$/.test(placa) || /^0+$/.test(placa)) {
    rechazar("GUIA_PLACA_INVALIDA", "La placa lleva de 6 a 8 letras o números, sin guion.");
  }
  return placa;
}

export function validarConductor(c: ConductorGuia | null): ConductorGuia {
  const conductor = c && {
    tipoDocumento: c.tipoDocumento,
    numeroDocumento: normalizarCodigo(c.numeroDocumento),
    nombres: limpiarTexto(c.nombres, 250),
    apellidos: limpiarTexto(c.apellidos, 250),
    licencia: normalizarCodigo(c.licencia),
  };
  if (!conductor || Object.values(conductor).includes("")) {
    rechazar(
      "GUIA_CONDUCTOR_INCOMPLETO",
      "Faltan datos del conductor: documento, nombres, apellidos y licencia.",
    );
  }
  const documento = conductor.tipoDocumento === "1" ? /^\d{8}$/ : /^[A-Z0-9]{1,15}$/;
  if (!documento.test(conductor.numeroDocumento)) {
    rechazar("GUIA_CONDUCTOR_INVALIDO", "El documento del conductor no es válido.");
  }
  if (!/^[A-Z0-9]{9,10}$/.test(conductor.licencia)) {
    rechazar("GUIA_CONDUCTOR_INVALIDO", "La licencia del conductor lleva 9 o 10 letras o números.");
  }
  return conductor;
}

function validarTransportista(
  t: TransportistaGuia | null,
  rucEmpresa: string,
  obligatorio: boolean,
): TransportistaGuia | null {
  const ruc = t?.ruc.trim() ?? "";
  const razonSocial = limpiarTexto(t?.razonSocial ?? "", 100);
  if (!obligatorio && ruc === "" && razonSocial === "") return null;
  if (ruc === "" || razonSocial === "") {
    rechazar("GUIA_TRANSPORTISTA_INCOMPLETO", "Faltan el RUC o la razón social del transportista.");
  }
  if (ruc === rucEmpresa) {
    rechazar(
      "GUIA_TRANSPORTISTA_PROPIO",
      "El transportista no puede ser la propia empresa: elige «vehículo de la empresa».",
    );
  }
  if (!esRucValido(ruc)) {
    rechazar("GUIA_TRANSPORTISTA_INVALIDO", "El RUC del transportista no es válido.");
  }
  return { ruc, razonSocial };
}

/**
 * Valida y normaliza los datos del traslado según quién lleva la mercadería (tabla de 13.6).
 * La fecha se mide desde la emisión, así un reintento del día siguiente sigue siendo válido.
 */
export function validarTraslado(
  t: TrasladoIngresado,
  contexto: { fechaEmision: string; rucEmpresa: string },
): TrasladoValido {
  const pesoBrutoKg = t.pesoBrutoKg.trim();
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(pesoBrutoKg) || !/[1-9]/.test(pesoBrutoKg)) {
    rechazar(
      "GUIA_PESO_INVALIDO",
      "El peso total va en kilos, mayor que 0 y con hasta 3 decimales.",
    );
  }
  if (!Number.isInteger(t.bultos) || t.bultos < 1 || t.bultos > BULTOS_MAXIMOS) {
    rechazar("GUIA_BULTOS_INVALIDOS", "Los bultos son un número entero de 1 a 999 999.");
  }
  if (
    !esFechaValida(t.fechaTraslado) ||
    t.fechaTraslado < contexto.fechaEmision ||
    t.fechaTraslado > masDias(contexto.fechaEmision, DIAS_MAXIMOS_TRASLADO)
  ) {
    rechazar(
      "GUIA_FECHA_INVALIDA",
      `La fecha del traslado va desde el día de la emisión hasta ${String(DIAS_MAXIMOS_TRASLADO)} días después.`,
    );
  }

  const comun = { pesoBrutoKg, bultos: t.bultos, fechaTraslado: t.fechaTraslado };
  const { forma } = t;
  switch (forma) {
    case "vehiculo_propio":
      return {
        ...comun,
        forma,
        modalidad: "privado",
        vehiculoM1L: t.vehiculoM1L,
        placa: validarPlaca(t.placa ?? ""),
        conductor: validarConductor(t.conductor),
        transportista: null,
      };
    case "empresa_transporte":
      return {
        ...comun,
        forma,
        modalidad: "publico",
        vehiculoM1L: false,
        placa: t.placa === null || t.placa.trim() === "" ? null : validarPlaca(t.placa),
        conductor: null,
        transportista: validarTransportista(t.transportista, contexto.rucEmpresa, true),
      };
    case "taxi_moto":
      return {
        ...comun,
        forma,
        modalidad: "publico",
        vehiculoM1L: true,
        placa: validarPlaca(t.placa ?? ""),
        conductor: null,
        transportista: validarTransportista(t.transportista, contexto.rucEmpresa, false),
      };
  }
}

/** «producto, marca, talla, color», sin lo que no haya, hasta 250 caracteres. */
export function descripcionLineaGuia(l: {
  producto: string;
  marca: string | null;
  talla: string | null;
  color: string | null;
}): string {
  const partes = [l.producto, l.marca, l.talla, l.color].filter((p) => p !== null && p !== "");
  return limpiarTexto(partes.join(", "), DESCRIPCION_MAXIMA);
}

function validarLocal(l: LocalGuia, cual: "partida" | "llegada"): string {
  const direccion = limpiarTexto(l.direccion, 150);
  if (direccion === "" || !/^\d{6}$/.test(l.ubigeo) || !/^\d{4}$/.test(l.codigoEstablecimiento)) {
    rechazar(
      "GUIA_LOCAL_INCOMPLETO",
      `Al local de ${cual} le falta la dirección, el ubigeo (6 dígitos) o el código de establecimiento (4 dígitos). Corrígelo en Maestros.`,
    );
  }
  return direccion;
}

function validarCabecera(g: GuiaParaEmitir): void {
  if (!esSerieValida("09", g.serie)) {
    rechazar("SERIE_NO_CORRESPONDE", `La serie ${g.serie} no es de guía: debe empezar con T.`);
  }
  if (!esCorrelativoValido(g.correlativo) || !esFechaValida(g.fechaEmision)) {
    rechazar("DATOS_INCONSISTENTES", "El correlativo o la fecha de emisión no son válidos.");
  }
  if (g.partida.localId === g.llegada.localId) {
    rechazar(
      "GUIA_MISMO_LOCAL",
      "Entre almacenes del mismo local no hace falta guía: puedes enviar.",
    );
  }
  if (g.lineas.length === 0) rechazar("SIN_LINEAS", "Agrega al menos un producto.");
}

const fechaNubefact = (fecha: string) => fecha.split("-").reverse().join("-");

/** Arma el cuerpo de `generar_guia`. Lanza `ErrorDeNegocio` si la guía no se puede emitir. */
export function armarGuiaNubefact(g: GuiaParaEmitir): GuiaNubefact {
  validarCabecera(g);
  const direccionPartida = validarLocal(g.partida, "partida");
  const direccionLlegada = validarLocal(g.llegada, "llegada");
  const t = validarTraslado(g.traslado, {
    fechaEmision: g.fechaEmision,
    rucEmpresa: g.empresa.ruc,
  });
  const items = g.lineas.map((l) => {
    validarCantidad(l.cantidad);
    const descripcion = limpiarTexto(l.descripcion, DESCRIPCION_MAXIMA);
    if (descripcion === "") {
      rechazar("DESCRIPCION_VACIA", "Una línea de la guía no tiene descripción.");
    }
    return {
      unidad_de_medida: "NIU" as const,
      codigo: l.codigo,
      descripcion,
      cantidad: String(l.cantidad),
    };
  });
  const fechaTraslado = fechaNubefact(t.fechaTraslado);

  return {
    operacion: "generar_guia",
    tipo_de_comprobante: 7,
    serie: g.serie,
    numero: g.correlativo,
    cliente_tipo_de_documento: 6,
    cliente_numero_de_documento: g.empresa.ruc,
    cliente_denominacion: limpiarTexto(g.empresa.razonSocial, 100),
    cliente_direccion: limpiarTexto(g.empresa.direccionFiscal, 100),
    fecha_de_emision: fechaNubefact(g.fechaEmision),
    observaciones: g.numeroTransferencia,
    motivo_de_traslado: "04",
    peso_bruto_total: t.pesoBrutoKg,
    peso_bruto_unidad_de_medida: "KGM",
    numero_de_bultos: t.bultos,
    tipo_de_transporte: t.modalidad === "privado" ? "02" : "01",
    fecha_de_inicio_de_traslado: fechaTraslado,
    ...(t.modalidad === "publico" ? { fecha_de_entrega_al_transportista: fechaTraslado } : {}),
    ...(t.transportista
      ? {
          transportista_documento_tipo: 6 as const,
          transportista_documento_numero: t.transportista.ruc,
          transportista_denominacion: t.transportista.razonSocial,
        }
      : {}),
    ...(t.placa === null ? {} : { transportista_placa_numero: t.placa }),
    // Nubefact rechaza los datos del conductor junto con el indicador M1/L (GR-02): en auto propio
    // solo quedan guardados en el ERP.
    ...(t.conductor && !t.vehiculoM1L
      ? {
          conductor_documento_tipo: t.conductor.tipoDocumento,
          conductor_documento_numero: t.conductor.numeroDocumento,
          conductor_nombre: t.conductor.nombres,
          conductor_apellidos: t.conductor.apellidos,
          conductor_numero_licencia: t.conductor.licencia,
        }
      : {}),
    ...(t.vehiculoM1L ? { sunat_envio_indicador: "06" as const } : {}),
    punto_de_partida_ubigeo: g.partida.ubigeo,
    punto_de_partida_direccion: direccionPartida,
    punto_de_partida_codigo_establecimiento_sunat: g.partida.codigoEstablecimiento,
    punto_de_llegada_ubigeo: g.llegada.ubigeo,
    punto_de_llegada_direccion: direccionLlegada,
    punto_de_llegada_codigo_establecimiento_sunat: g.llegada.codigoEstablecimiento,
    enviar_automaticamente_al_cliente: false,
    items,
  };
}

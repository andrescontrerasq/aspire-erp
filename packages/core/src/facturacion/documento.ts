// Documento que se envía a Nubefact (docs/modulos/facturacion.md, secciones 3 y 4, y la
// revisión del 2026-11-27). Función pura: transcribe lo que el POS ya guardó en `comprobante`
// y `comprobante_linea`; nunca recalcula montos. Los montos salen como texto y el adaptador
// de `packages/sunat` los escribe como números JSON.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { validarClienteComprobante, type ClienteDeVenta } from "../ventas/comprobante";
import { validarCantidadVenta } from "../ventas/montos";
import { limpiarTexto, tipoComprobanteNubefact, type TipoComprobanteElectronico } from "./comun";

const UNO_MAS_IGV = monto("1.18");
const CERO = monto("0");

/** Una línea de `comprobante_linea`. `precioUnitario` es con IGV y antes del descuento. */
export interface LineaParaEmitir {
  /** Código interno (el del SKU). */
  codigo: string | null;
  descripcion: string;
  unidadMedida: "NIU" | "ZZ";
  cantidad: number;
  precioUnitario: string;
  afectacionIgv: "10" | "20" | "30";
  baseImponible: string;
  igv: string;
  /** ICBPER de una bolsa plástica (bolsas.md, regla 3), incluido en `total`. */
  impuestoBolsas?: string;
  total: string;
  /**
   * Servicio prestado gratuitamente (sección 14): `precioUnitario` es su valor referencial y su
   * base, IGV y total son 0.00.
   */
  gratuita?: boolean;
}

/** Documento que modifica una nota de crédito. */
export interface ReferenciaNota {
  tipoDocumento: "01" | "03";
  serie: string;
  correlativo: number;
}

/**
 * El comprobante de anticipo que regulariza un comprobante final (personalizacion.md, 6.3): sus
 * montos ya están descontados de la cabecera del final; las líneas del final van completas.
 */
export interface AnticipoRegularizado {
  serie: string;
  correlativo: number;
  baseImponible: string;
  igv: string;
  total: string;
}

/** Un `comprobante` ya guardado, con sus líneas. */
export interface ComprobanteParaEmitir {
  tipoDocumento: TipoComprobanteElectronico;
  serie: string;
  correlativo: number;
  /** Día de emisión en Lima, `AAAA-MM-DD`. */
  fechaEmision: string;
  cliente: ClienteDeVenta;
  baseImponible: string;
  igv: string;
  /** Suma del ICBPER de las líneas; va aparte de la base y del IGV. */
  impuestoBolsas?: string;
  total: string;
  /** Solo en la nota de crédito. */
  referencia: ReferenciaNota | null;
  /** Catálogo 09: `06` devolución total, `07` devolución por ítem. Solo en la nota. */
  motivoNota: "01" | "06" | "07" | null;
  /** Solo si la cliente lo dio y aceptó recibir ahí el comprobante. */
  correoCliente: string | null;
  /** El canje de puntos de la venta (puntos.md, regla 11): va en las observaciones. */
  canjePuntos?: { puntos: number; monto: string } | null;
  /** Comprobante del adelanto de un pedido de personalización: venta interna – anticipos. */
  esAnticipo?: boolean;
  /** El anticipo que este comprobante final descuenta (regulariza). */
  regularizaAnticipo?: AnticipoRegularizado | null;
  lineas: readonly LineaParaEmitir[];
}

export interface ItemNubefact {
  unidad_de_medida: "NIU" | "ZZ";
  codigo: string;
  codigo_producto_sunat: string;
  descripcion: string;
  cantidad: string;
  valor_unitario: string;
  precio_unitario: string;
  descuento: string;
  subtotal: string;
  /** 1 gravado, 8 exonerado, 9 inafecto; 20 inafecto – transferencia gratuita. */
  tipo_de_igv: 1 | 8 | 9 | 20;
  igv: string;
  /** Solo en una bolsa plástica: el ICBPER de toda la línea. */
  impuesto_bolsas?: string;
  total: string;
  anticipo_regularizacion: boolean;
  /** Solo en la línea que regulariza un anticipo. */
  anticipo_documento_serie?: string;
  anticipo_documento_numero?: number;
}

/** Cuerpo de `generar_comprobante`. Un `""` es un campo condicional que no aplica. */
export interface DocumentoNubefact {
  operacion: "generar_comprobante";
  tipo_de_comprobante: 1 | 2 | 3;
  serie: string;
  numero: number;
  /** 1 venta interna; 4 venta interna – anticipos (el comprobante del adelanto). */
  sunat_transaction: 1 | 4;
  cliente_tipo_de_documento: "-" | "1" | "4" | "6" | "7";
  cliente_numero_de_documento: string;
  cliente_denominacion: string;
  cliente_direccion: string;
  cliente_email: string;
  fecha_de_emision: string;
  moneda: 1;
  porcentaje_de_igv: "18.00";
  total_gravada: string;
  total_exonerada: string;
  total_inafecta: string;
  /** Solo si hay un servicio gratuito: su valor referencial, que no entra en `total`. */
  total_gratuita?: string;
  total_igv: string;
  total_descuento: string;
  /** Solo en el comprobante que regulariza un anticipo: el total del anticipo. */
  total_anticipo?: string;
  /** Solo si hay bolsas plásticas: el ICBPER del comprobante. */
  total_impuestos_bolsas?: string;
  total: string;
  documento_que_se_modifica_tipo: 1 | 2 | "";
  documento_que_se_modifica_serie: string;
  documento_que_se_modifica_numero: number | "";
  tipo_de_nota_de_credito: 1 | 6 | 7 | "";
  enviar_automaticamente_a_la_sunat: true;
  enviar_automaticamente_al_cliente: boolean;
  /** Venta al contado: ya está pagada. */
  cancelado: true;
  /** Texto libre del comprobante: «Canje de puntos» cuando la venta usó puntos. */
  observaciones: string;
  items: ItemNubefact[];
}

const TIPO_IGV: Record<LineaParaEmitir["afectacionIgv"], ItemNubefact["tipo_de_igv"]> = {
  "10": 1,
  "20": 8,
  "30": 9,
};

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function inconsistente(mensaje: string): never {
  throw new ErrorDeNegocio("DATOS_INCONSISTENTES", mensaje);
}

/** Letra con que empieza la serie: F para factura y sus notas; B para boleta y sus notas. */
function letraSerie(c: ComprobanteParaEmitir): "F" | "B" {
  if (c.tipoDocumento === "01") return "F";
  if (c.tipoDocumento === "03") return "B";
  if (!c.referencia || !c.motivoNota) {
    throw new ErrorDeNegocio(
      "NOTA_SIN_REFERENCIA",
      "La nota de crédito necesita el documento que modifica y su motivo.",
    );
  }
  return c.referencia.tipoDocumento === "01" ? "F" : "B";
}

export function esCorrelativoValido(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 99_999_999;
}

/** `AAAA-MM-DD` de un día que existe (2026-02-30 no). */
export function esFechaValida(fecha: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function validarCabecera(c: ComprobanteParaEmitir): void {
  if (c.tipoDocumento !== "07" && (c.referencia !== null || c.motivoNota !== null)) {
    inconsistente("Una boleta o factura no lleva documento de referencia ni motivo de nota.");
  }
  const letra = letraSerie(c);
  if (!/^[FB][A-Z0-9]{3}$/.test(c.serie) || !c.serie.startsWith(letra)) {
    throw new ErrorDeNegocio(
      "SERIE_NO_CORRESPONDE",
      `La serie ${c.serie} no corresponde al documento: debe empezar con ${letra}.`,
    );
  }
  if (!esCorrelativoValido(c.correlativo)) {
    inconsistente(`Correlativo inválido: ${String(c.correlativo)}.`);
  }
  if (!esFechaValida(c.fechaEmision)) {
    inconsistente(`Fecha de emisión inválida: ${c.fechaEmision}.`);
  }
  if (c.referencia) {
    const { serie, correlativo, tipoDocumento } = c.referencia;
    const letraRef = tipoDocumento === "01" ? "F" : "B";
    if (
      !/^[FB][A-Z0-9]{3}$/.test(serie) ||
      !serie.startsWith(letraRef) ||
      !esCorrelativoValido(correlativo)
    ) {
      inconsistente(
        `El documento que modifica la nota no es válido: ${serie}-${String(correlativo)}.`,
      );
    }
  }
  if (c.lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "El comprobante no tiene líneas.");
  }
  if (c.tipoDocumento === "07") {
    // La nota de una factura sigue siendo a un cliente con RUC; la de una boleta copia su cliente.
    if (c.referencia?.tipoDocumento === "01") {
      validarClienteComprobante({ tipo: "01", total: c.total, cliente: c.cliente });
    }
    return;
  }
  validarClienteComprobante({ tipo: c.tipoDocumento, total: c.total, cliente: c.cliente });
}

function validarAnticipo(c: ComprobanteParaEmitir): void {
  const a = c.regularizaAnticipo ?? null;
  if (c.esAnticipo === true && (c.tipoDocumento === "07" || a !== null)) {
    inconsistente(
      "Solo una boleta o factura que no regulariza otro anticipo puede ser de anticipo.",
    );
  }
  if (a === null) return;
  if (c.tipoDocumento === "07") {
    inconsistente("Una nota de crédito no regulariza un anticipo.");
  }
  const letra = c.tipoDocumento === "01" ? "F" : "B";
  const base = monto(a.baseImponible);
  const igv = monto(a.igv);
  const total = monto(a.total);
  if (
    !/^[FB][A-Z0-9]{3}$/.test(a.serie) ||
    !a.serie.startsWith(letra) ||
    !esCorrelativoValido(a.correlativo) ||
    comparar(base, CERO) <= 0 ||
    comparar(igv, CERO) < 0 ||
    comparar(sumar(base, igv), total) !== 0
  ) {
    inconsistente(
      `El anticipo que regulariza ${c.serie}-${String(c.correlativo)} no es válido: ${a.serie}-${String(a.correlativo)}, total ${a.total}.`,
    );
  }
}

/** Línea que regulariza el anticipo: sus montos positivos; la cabecera ya viene descontada. */
function itemDeAnticipo(a: AnticipoRegularizado): ItemNubefact {
  return {
    unidad_de_medida: "ZZ",
    codigo: "",
    codigo_producto_sunat: "",
    descripcion: `Anticipo ${a.serie}-${String(a.correlativo)}`,
    cantidad: "1",
    valor_unitario: aTexto(monto(a.baseImponible), 10),
    precio_unitario: aTexto(monto(a.total)),
    descuento: "",
    subtotal: aTexto(monto(a.baseImponible)),
    tipo_de_igv: 1,
    igv: aTexto(monto(a.igv)),
    total: aTexto(monto(a.total)),
    anticipo_regularizacion: true,
    anticipo_documento_serie: a.serie,
    anticipo_documento_numero: a.correlativo,
  };
}

interface ItemCalculado {
  item: ItemNubefact;
  base: Monto;
  igv: Monto;
  impuestoBolsas: Monto;
  total: Monto;
  descuento: Monto;
  /** Valor referencial de una línea gratuita; no suma a ningún otro total. */
  gratuito: Monto;
}

/**
 * Línea gratuita (sección 14): hoy, solo el envío regalado. Va con su valor referencial, que no
 * entra en la base, el IGV ni el total del comprobante.
 */
function armarItemGratuito(linea: LineaParaEmitir, descripcion: string): ItemCalculado {
  const valor = monto(linea.precioUnitario);
  const gratuito = redondear(multiplicar(valor, monto(String(linea.cantidad))));
  if (
    linea.unidadMedida !== "ZZ" ||
    linea.afectacionIgv !== "30" ||
    comparar(valor, CERO) <= 0 ||
    !esCero(monto(linea.baseImponible)) ||
    !esCero(monto(linea.igv)) ||
    !esCero(monto(linea.impuestoBolsas ?? "0")) ||
    !esCero(monto(linea.total))
  ) {
    throw new ErrorDeNegocio(
      "LINEA_INCONSISTENTE",
      `La línea gratuita «${descripcion}» no cuadra: debe ser un servicio inafecto con valor mayor que cero y base, IGV y total en 0.00.`,
    );
  }
  return {
    base: CERO,
    igv: CERO,
    impuestoBolsas: CERO,
    total: CERO,
    descuento: CERO,
    gratuito,
    item: {
      unidad_de_medida: linea.unidadMedida,
      codigo: linea.codigo ?? "",
      codigo_producto_sunat: "",
      descripcion,
      cantidad: String(linea.cantidad),
      valor_unitario: aTexto(valor, 10),
      precio_unitario: aTexto(valor),
      descuento: "",
      subtotal: aTexto(gratuito),
      tipo_de_igv: 20,
      igv: "0.00",
      total: aTexto(gratuito),
      anticipo_regularizacion: false,
    },
  };
}

/**
 * Descuento por línea (revisión 2026-11-27): valor_unitario = precio ÷ 1.18 con 10 decimales;
 * descuento = redondeo(valor_unitario × cantidad) − base guardada; subtotal = base guardada.
 *
 * El ICBPER va en `impuesto_bolsas` y dentro de `total`, no en el precio. Nubefact no usa
 * ese `total` en el XML, solo en el importe del PDF: con el impuesto, las líneas suman la cabecera
 * (probado en la demo el 2026-12-28; bolsas.md, sección 6).
 */
function armarItem(linea: LineaParaEmitir): ItemCalculado {
  validarCantidadVenta(linea.cantidad);
  const descripcion = limpiarTexto(linea.descripcion, 250);
  if (descripcion === "") {
    throw new ErrorDeNegocio(
      "DESCRIPCION_VACIA",
      "Una línea del comprobante no tiene descripción.",
    );
  }
  if (linea.gratuita === true) return armarItemGratuito(linea, descripcion);
  const cantidad = monto(String(linea.cantidad));
  const precio = monto(linea.precioUnitario);
  const base = monto(linea.baseImponible);
  const igv = monto(linea.igv);
  const total = monto(linea.total);
  const impuestoBolsas = monto(linea.impuestoBolsas ?? "0");
  const gravada = linea.afectacionIgv === "10";

  const valorUnitario = gravada ? dividir(precio, UNO_MAS_IGV) : precio;
  const descuento = restar(redondear(multiplicar(valorUnitario, cantidad)), base);
  if (
    comparar(precio, CERO) <= 0 ||
    comparar(total, CERO) <= 0 ||
    comparar(base, CERO) <= 0 ||
    comparar(igv, CERO) < 0 ||
    comparar(impuestoBolsas, CERO) < 0 ||
    comparar(sumar(base, igv, impuestoBolsas), total) !== 0 ||
    comparar(sumar(base, igv), multiplicar(precio, cantidad)) > 0 ||
    comparar(descuento, CERO) < 0 ||
    (gravada ? esCero(igv) : !esCero(igv))
  ) {
    throw new ErrorDeNegocio(
      "LINEA_INCONSISTENTE",
      `La línea «${descripcion}» no cuadra: total ${linea.total}, base ${linea.baseImponible}, IGV ${linea.igv}, ICBPER ${linea.impuestoBolsas ?? "0.00"}, precio ${linea.precioUnitario} × ${String(linea.cantidad)}.`,
    );
  }

  return {
    base,
    igv,
    impuestoBolsas,
    total,
    descuento,
    gratuito: CERO,
    item: {
      unidad_de_medida: linea.unidadMedida,
      codigo: linea.codigo ?? "",
      codigo_producto_sunat: "",
      descripcion,
      cantidad: String(linea.cantidad),
      valor_unitario: aTexto(valorUnitario, 10),
      precio_unitario: aTexto(precio),
      descuento: esCero(descuento) ? "" : aTexto(descuento),
      subtotal: aTexto(base),
      tipo_de_igv: TIPO_IGV[linea.afectacionIgv],
      igv: aTexto(igv),
      ...(esCero(impuestoBolsas) ? {} : { impuesto_bolsas: aTexto(impuestoBolsas) }),
      total: aTexto(total),
      anticipo_regularizacion: false,
    },
  };
}

/** `""` cuando es cero: Nubefact los trata como condicionales. */
function opcional(valor: Monto): string {
  return esCero(valor) ? "" : aTexto(valor);
}

function correo(c: ComprobanteParaEmitir): string {
  if (c.correoCliente === null) return "";
  const limpio = c.correoCliente.trim();
  if (limpio.length > 250 || !CORREO.test(limpio)) {
    throw new ErrorDeNegocio("CORREO_INVALIDO", `El correo «${limpio}» no es válido.`);
  }
  return limpio;
}

/**
 * Arma el cuerpo de `generar_comprobante`. Lanza `ErrorDeNegocio` si el comprobante no se puede
 * enviar: `CUADRE_INVALIDO` (la suma de las líneas no es la cabecera), `LINEA_INCONSISTENTE`,
 * `SIN_LINEAS`, `SERIE_NO_CORRESPONDE`, `NOTA_SIN_REFERENCIA`, `DATOS_INCONSISTENTES`,
 * `CORREO_INVALIDO`, `DESCRIPCION_VACIA` y los del cliente (`CLIENTE_REQUERIDO`, `RUC_REQUERIDO`…).
 */
export function armarDocumentoNubefact(c: ComprobanteParaEmitir): DocumentoNubefact {
  validarCabecera(c);
  validarAnticipo(c);
  const anticipo = c.regularizaAnticipo ?? null;
  const calculados = c.lineas.map(armarItem);

  const sumaDe = (filtro: (i: number) => boolean, campo: Exclude<keyof ItemCalculado, "item">) =>
    sumar(...calculados.filter((_, i) => filtro(i)).map((x) => x[campo]));
  const todas = () => true;
  const con = (afectacion: LineaParaEmitir["afectacionIgv"]) => (i: number) =>
    c.lineas[i]?.afectacionIgv === afectacion;

  // Con anticipo: las líneas van completas y la cabecera ya lo descuenta (gravado).
  const menos = (m: Monto, campo: "baseImponible" | "igv" | "total") =>
    anticipo ? restar(m, monto(anticipo[campo])) : m;
  const base = menos(sumaDe(todas, "base"), "baseImponible");
  const igv = menos(sumaDe(todas, "igv"), "igv");
  const total = menos(sumaDe(todas, "total"), "total");
  const impuestoBolsas = sumaDe(todas, "impuestoBolsas");
  if (c.tipoDocumento === "07" && !esCero(impuestoBolsas)) {
    inconsistente("Una nota de crédito no lleva ICBPER: las bolsas no se devuelven.");
  }
  const gratuito = sumaDe(todas, "gratuito");
  if (c.tipoDocumento === "07" && !esCero(gratuito)) {
    inconsistente("Una nota de crédito no lleva el envío gratuito: no hay nada que devolver.");
  }
  if (comparar(total, CERO) < 0) {
    inconsistente("El anticipo es mayor que el total de las líneas.");
  }
  if (
    comparar(base, monto(c.baseImponible)) !== 0 ||
    comparar(igv, monto(c.igv)) !== 0 ||
    comparar(impuestoBolsas, monto(c.impuestoBolsas ?? "0")) !== 0 ||
    comparar(total, monto(c.total)) !== 0
  ) {
    throw new ErrorDeNegocio(
      "CUADRE_INVALIDO",
      `${c.serie}-${String(c.correlativo)} no cuadra: las líneas suman base ${aTexto(base)}, IGV ${aTexto(igv)}, ICBPER ${aTexto(impuestoBolsas)} y total ${aTexto(total)}; la cabecera dice ${c.baseImponible}, ${c.igv}, ${c.impuestoBolsas ?? "0.00"} y ${c.total}.`,
    );
  }

  const email = correo(c);
  const esNota = c.tipoDocumento === "07";
  const ref = esNota ? c.referencia : null;

  return {
    operacion: "generar_comprobante",
    tipo_de_comprobante: tipoComprobanteNubefact(c.tipoDocumento),
    serie: c.serie,
    numero: c.correlativo,
    sunat_transaction: c.esAnticipo === true ? 4 : 1,
    cliente_tipo_de_documento: c.cliente.tipoDocumento === "0" ? "-" : c.cliente.tipoDocumento,
    cliente_numero_de_documento: c.cliente.numeroDocumento.trim(),
    cliente_denominacion: limpiarTexto(c.cliente.nombre, 100),
    cliente_direccion: limpiarTexto(c.cliente.direccion ?? "", 100),
    cliente_email: email,
    fecha_de_emision: c.fechaEmision.split("-").reverse().join("-"),
    moneda: 1,
    porcentaje_de_igv: "18.00",
    total_gravada: opcional(menos(sumaDe(con("10"), "base"), "baseImponible")),
    total_exonerada: opcional(sumaDe(con("20"), "base")),
    total_inafecta: opcional(sumaDe(con("30"), "base")),
    ...(esCero(gratuito) ? {} : { total_gratuita: aTexto(gratuito) }),
    total_igv: aTexto(igv),
    total_descuento: opcional(sumaDe(todas, "descuento")),
    ...(anticipo ? { total_anticipo: aTexto(monto(anticipo.total)) } : {}),
    ...(esCero(impuestoBolsas) ? {} : { total_impuestos_bolsas: aTexto(impuestoBolsas) }),
    total: aTexto(total),
    documento_que_se_modifica_tipo: ref ? (ref.tipoDocumento === "01" ? 1 : 2) : "",
    documento_que_se_modifica_serie: ref ? ref.serie : "",
    documento_que_se_modifica_numero: ref ? ref.correlativo : "",
    tipo_de_nota_de_credito: esNota
      ? c.motivoNota === "01"
        ? 1
        : c.motivoNota === "06"
          ? 6
          : 7
      : "",
    enviar_automaticamente_a_la_sunat: true,
    enviar_automaticamente_al_cliente: email !== "",
    cancelado: true,
    observaciones: c.canjePuntos
      ? `Canje de puntos: S/ ${c.canjePuntos.monto} (${String(c.canjePuntos.puntos)} puntos), incluido en los descuentos.`
      : "",
    items: [...calculados.map((x) => x.item), ...(anticipo ? [itemDeAnticipo(anticipo)] : [])],
  };
}

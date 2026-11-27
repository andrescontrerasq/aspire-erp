// Del comprobante guardado al documento para el proveedor (facturacion.md, secciones 4 y 10).
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { validarClienteComprobante } from "../ventas/comprobante";
import { montoEnLetras } from "./letras";
import type {
  ComprobanteGuardado,
  DocumentoElectronico,
  LineaComprobanteGuardada,
  LineaDocumentoElectronico,
} from "./tipos";

const CERO = monto("0");
const UNO_MAS_IGV = monto("1.18");

function descuadrado(detalle: string): ErrorDeNegocio {
  return new ErrorDeNegocio(
    "COMPROBANTE_DESCUADRADO",
    `El comprobante no se puede enviar: ${detalle}. Revisa los montos guardados.`,
  );
}

function validarReferencia(comprobante: ComprobanteGuardado): void {
  const { tipo, serie, referencia } = comprobante;
  if (tipo !== "07") {
    if (referencia) {
      throw new ErrorDeNegocio(
        "REFERENCIA_NO_CORRESPONDE",
        "Solo la nota de crédito lleva un comprobante de referencia.",
      );
    }
    return;
  }
  if (!referencia) {
    throw new ErrorDeNegocio(
      "REFERENCIA_REQUERIDA",
      "La nota de crédito necesita el comprobante que corrige y el motivo.",
    );
  }
  const letra = referencia.tipo === "03" ? "B" : "F";
  if (!serie.startsWith(letra)) {
    throw new ErrorDeNegocio(
      "SERIE_NO_CORRESPONDE",
      `La nota de crédito de ${referencia.tipo === "03" ? "una boleta" : "una factura"} va con una serie que empieza con ${letra} (es ${serie}).`,
    );
  }
}

/**
 * Valor unitario (sin IGV, sin ICBPER y antes del descuento) y descuento sin IGV:
 * redondeo a 2 de (cantidad × precio − ICBPER) ÷ 1.18, menos la base guardada.
 */
function lineaDocumento(linea: LineaComprobanteGuardada): LineaDocumentoElectronico {
  const base = monto(linea.baseImponible);
  const igv = monto(linea.igv);
  const icbper = monto(linea.icbper);
  const total = monto(linea.total);
  if (comparar(sumar(base, igv, icbper), total) !== 0) {
    throw descuadrado(`en «${linea.descripcion}» el total no es base + IGV + ICBPER`);
  }
  const cantidad = monto(String(linea.cantidad));
  const bruto = restar(multiplicar(monto(linea.precioUnitario), cantidad), icbper);
  const brutoSinIgv = linea.afectacionIgv === "10" ? dividir(bruto, UNO_MAS_IGV) : bruto;
  const descuento = restar(redondear(brutoSinIgv), base);
  if (comparar(descuento, CERO) < 0) {
    throw descuadrado(`en «${linea.descripcion}» la base es mayor que el precio por la cantidad`);
  }
  return {
    descripcion: linea.descripcion,
    cantidad: linea.cantidad,
    afectacionIgv: linea.afectacionIgv,
    valorUnitario: aTexto(dividir(brutoSinIgv, cantidad), 6),
    precioUnitario: linea.precioUnitario,
    descuento: aTexto(descuento),
    baseImponible: linea.baseImponible,
    igv: linea.igv,
    icbper: linea.icbper,
    total: linea.total,
  };
}

/**
 * Arma el documento que se envía. No recalcula montos: usa los de cada línea y verifica que la
 * cabecera sea su suma. Lanza `ErrorDeNegocio` si el comprobante no se puede declarar así.
 */
export function documentoElectronico(comprobante: ComprobanteGuardado): DocumentoElectronico {
  if (comprobante.lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "El comprobante no tiene líneas.");
  }
  validarReferencia(comprobante);
  if (comprobante.tipo !== "07") {
    validarClienteComprobante({
      tipo: comprobante.tipo,
      total: comprobante.total,
      cliente: comprobante.cliente,
    });
  }

  const lineas = comprobante.lineas.map(lineaDocumento);
  const suma = (valores: string[]): Monto => sumar(...valores.map((v) => monto(v)));
  const baseDe = (afectacion: string) =>
    aTexto(suma(lineas.filter((l) => l.afectacionIgv === afectacion).map((l) => l.baseImponible)));

  for (const campo of ["baseImponible", "igv", "icbper", "total"] as const) {
    if (comparar(suma(lineas.map((l) => l[campo])), monto(comprobante[campo])) !== 0) {
      throw descuadrado(`la cabecera (${campo}) no es la suma de las líneas`);
    }
  }

  return {
    tipo: comprobante.tipo,
    serie: comprobante.serie,
    correlativo: comprobante.correlativo,
    fechaEmision: comprobante.fechaEmision,
    moneda: "PEN",
    cliente: comprobante.cliente,
    referencia: comprobante.referencia,
    lineas,
    totales: {
      gravado: baseDe("10"),
      exonerado: baseDe("20"),
      inafecto: baseDe("30"),
      igv: aTexto(suma(lineas.map((l) => l.igv))),
      icbper: aTexto(suma(lineas.map((l) => l.icbper))),
      descuentos: aTexto(suma(lineas.map((l) => l.descuento))),
      total: aTexto(monto(comprobante.total)),
    },
    leyenda: montoEnLetras(aTexto(monto(comprobante.total))),
  };
}

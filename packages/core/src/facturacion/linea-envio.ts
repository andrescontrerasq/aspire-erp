// Línea de envío del comprobante de un pedido por chat o web (docs/modulos/facturacion.md,
// sección 14). Pagado, es un servicio gravado; regalado, una operación gratuita con su tarifa
// como valor referencial y sin sumar al total. Función pura.
import { aTexto, comparar, esCero, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { desglosarTotal } from "../ventas/montos";

export interface LineaEnvioComprobante {
  descripcion: string;
  unidadMedida: "ZZ";
  cantidad: 1;
  /** Sin IGV; en una línea gratuita, el valor referencial. */
  valorUnitario: string;
  /** Con IGV; en una línea gratuita, el valor referencial. */
  precioUnitario: string;
  afectacionIgv: "10" | "30";
  baseImponible: string;
  igv: string;
  total: string;
  gratuita: boolean;
}

/**
 * `tarifa` es lo que cuesta el envío con IGV y `descuento`, lo que se regala: nada o todo.
 * Sin tarifa (recojo, zona en S/ 0.00 o 0.00 escrito a mano) no hay línea: `null`.
 */
export function lineaEnvioComprobante(envio: {
  tarifa: string;
  descuento: string;
}): LineaEnvioComprobante | null {
  const tarifa = monto(envio.tarifa);
  const descuento = monto(envio.descuento);
  const gratuita = !esCero(descuento);
  if (comparar(tarifa, monto("0")) < 0 || (gratuita && comparar(descuento, tarifa) !== 0)) {
    throw new ErrorDeNegocio(
      "ENVIO_INVALIDO",
      `El envío se cobra entero o se regala entero: tarifa ${envio.tarifa}, descuento ${envio.descuento}.`,
    );
  }
  if (esCero(tarifa)) return null;

  const comun = {
    descripcion: "Servicio de envío",
    unidadMedida: "ZZ",
    cantidad: 1,
    precioUnitario: aTexto(tarifa),
  } as const;
  if (gratuita) {
    return {
      ...comun,
      valorUnitario: aTexto(tarifa, 6),
      afectacionIgv: "30",
      baseImponible: "0.00",
      igv: "0.00",
      total: "0.00",
      gratuita: true,
    };
  }
  const { base, igv } = desglosarTotal(tarifa, "10");
  return {
    ...comun,
    valorUnitario: aTexto(base, 6),
    afectacionIgv: "10",
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    total: aTexto(tarifa),
    gratuita: false,
  };
}

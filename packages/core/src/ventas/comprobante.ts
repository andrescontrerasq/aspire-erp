// Tipo de comprobante y cliente (docs/modulos/pos.md, sección 5). Función pura.
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { esRucValido } from "../maestros/validaciones";

/** Catálogo SUNAT 01: `01` factura, `03` boleta. */
export type TipoComprobanteVenta = "01" | "03";

/** Catálogo SUNAT 06: `0` sin documento (VARIOS), `1` DNI, `4` carné de extranjería, `6` RUC, `7` pasaporte. */
export type TipoDocumentoIdentidad = "0" | "1" | "4" | "6" | "7";

/** Desde este total la boleta exige identificar al cliente. */
export const UMBRAL_BOLETA_IDENTIFICADA = "700.00";

export interface ClienteDeVenta {
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
}

function validarDocumento(cliente: ClienteDeVenta): void {
  const numero = cliente.numeroDocumento.trim();
  const valido =
    cliente.tipoDocumento === "0" ||
    (cliente.tipoDocumento === "1" && /^\d{8}$/.test(numero)) ||
    (cliente.tipoDocumento === "6" && esRucValido(numero)) ||
    ((cliente.tipoDocumento === "4" || cliente.tipoDocumento === "7") && numero !== "");
  if (!valido) {
    throw new ErrorDeNegocio(
      "DOCUMENTO_INVALIDO",
      `El documento del cliente no es válido (${cliente.numeroDocumento}).`,
    );
  }
}

/**
 * Verifica que el cliente sirva para el comprobante. Lanza `ErrorDeNegocio`:
 * - `CLIENTE_REQUERIDO`: boleta desde S/ 700.00 sin DNI, carné ni pasaporte (o RUC).
 * - `RUC_REQUERIDO`, `RUC_INVALIDO`, `DIRECCION_REQUERIDA`: factura.
 * - `DOCUMENTO_INVALIDO`: DNI que no tiene 8 dígitos, RUC errado en boleta o documento vacío.
 */
export function validarClienteComprobante(datos: {
  tipo: TipoComprobanteVenta;
  total: string;
  cliente: ClienteDeVenta;
}): void {
  const { cliente } = datos;
  if (datos.tipo === "01") {
    if (cliente.tipoDocumento !== "6") {
      throw new ErrorDeNegocio("RUC_REQUERIDO", "La factura necesita un cliente con RUC.");
    }
    if (!esRucValido(cliente.numeroDocumento.trim())) {
      throw new ErrorDeNegocio(
        "RUC_INVALIDO",
        `El RUC ${cliente.numeroDocumento} no es válido (revisa los 11 dígitos).`,
      );
    }
    if (!cliente.direccion?.trim()) {
      throw new ErrorDeNegocio(
        "DIRECCION_REQUERIDA",
        "La factura necesita la dirección del cliente.",
      );
    }
    return;
  }

  validarDocumento(cliente);
  if (
    cliente.tipoDocumento === "0" &&
    comparar(monto(datos.total), monto(UMBRAL_BOLETA_IDENTIFICADA)) >= 0
  ) {
    throw new ErrorDeNegocio(
      "CLIENTE_REQUERIDO",
      `Desde S/ ${UMBRAL_BOLETA_IDENTIFICADA} la boleta necesita el DNI, carné de extranjería o pasaporte del cliente.`,
    );
  }
}

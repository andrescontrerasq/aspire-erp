// El mensaje de pago listo para copiar y pegar en el chat (docs/modulos/pedidos-mensaje.md,
// secciones 2 y 6). Puro: la hora y los números de la empresa se reciben.
import { ErrorDeNegocio } from "../errores";

export interface DatosTextoPago {
  numero: string;
  /** Con IGV y envío, ya con dos decimales. */
  total: string;
  venceEn: Date;
  yape: string | null;
  plin: string | null;
  entrega: "despacho" | "recojo";
}

const hora = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** Lanza `SIN_CUENTA_DE_PAGO` si Empresa no tiene ni Yape ni Plin. */
export function textoMensajePago(d: DatosTextoPago): string {
  const cuentas: string[] = [];
  if (d.yape) cuentas.push(`Yape: ${d.yape}`);
  if (d.plin) cuentas.push(`Plin: ${d.plin}`);
  if (cuentas.length === 0) {
    throw new ErrorDeNegocio(
      "SIN_CUENTA_DE_PAGO",
      "Falta el número de Yape o Plin de la empresa: regístralo en Empresa.",
    );
  }
  // Intl usa espacios especiales entre «p.» y «m.»: se normalizan para que el texto se pegue igual.
  const limite = hora.format(d.venceEn).replace(/\s/g, " ");
  const entrega =
    d.entrega === "recojo"
      ? "Cuando pagues, te avisamos para que recojas tu pedido en la tienda en su horario de atención."
      : "Cuando pagues, preparamos el envío de tu pedido.";
  return [
    `Tu pedido ${d.numero} está reservado. Total a pagar: S/ ${d.total}.`,
    `Paga por ${cuentas.join(" o ")}.`,
    `Tienes hasta las ${limite} para pagar: pasada esa hora, liberamos tu reserva.`,
    "Envíanos la captura con el número de operación.",
    entrega,
  ].join("\n");
}

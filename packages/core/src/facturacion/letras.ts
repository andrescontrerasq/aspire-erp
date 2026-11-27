// Importe en letras para la leyenda del comprobante (facturacion.md, sección 10).
import { ErrorDeNegocio } from "../errores";

const UNIDADES = ["", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE"];
const DIEZ_A_VEINTINUEVE = [
  "DIEZ",
  "ONCE",
  "DOCE",
  "TRECE",
  "CATORCE",
  "QUINCE",
  "DIECISÉIS",
  "DIECISIETE",
  "DIECIOCHO",
  "DIECINUEVE",
  "VEINTE",
  "VEINTIUNO",
  "VEINTIDÓS",
  "VEINTITRÉS",
  "VEINTICUATRO",
  "VEINTICINCO",
  "VEINTISÉIS",
  "VEINTISIETE",
  "VEINTIOCHO",
  "VEINTINUEVE",
];
const DECENAS = [
  "",
  "",
  "",
  "TREINTA",
  "CUARENTA",
  "CINCUENTA",
  "SESENTA",
  "SETENTA",
  "OCHENTA",
  "NOVENTA",
];
const CENTENAS = [
  "",
  "CIENTO",
  "DOSCIENTOS",
  "TRESCIENTOS",
  "CUATROCIENTOS",
  "QUINIENTOS",
  "SEISCIENTOS",
  "SETECIENTOS",
  "OCHOCIENTOS",
  "NOVECIENTOS",
];

/** Máximo que se escribe: S/ 999,999,999.99 (de sobra para una venta de tienda). */
const FORMATO = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** 0 a 99. `apocope`: «UN» y «VEINTIÚN» delante de MIL o MILLÓN. */
function decenas(n: number, apocope: boolean): string {
  if (n < 10) return apocope && n === 1 ? "UN" : (UNIDADES[n] ?? "");
  if (n < 30) return apocope && n === 21 ? "VEINTIÚN" : (DIEZ_A_VEINTINUEVE[n - 10] ?? "");
  const unidad = n % 10;
  const decena = DECENAS[Math.floor(n / 10)] ?? "";
  if (unidad === 0) return decena;
  return `${decena} Y ${apocope && unidad === 1 ? "UN" : (UNIDADES[unidad] ?? "")}`;
}

/** 1 a 999 («CIEN» solo; «CIENTO» con algo detrás). */
function centenas(n: number, apocope: boolean): string {
  if (n === 100) return "CIEN";
  const resto = n % 100;
  return [CENTENAS[Math.floor(n / 100)] ?? "", resto > 0 ? decenas(resto, apocope) : ""]
    .filter((parte) => parte !== "")
    .join(" ");
}

function enteroEnLetras(n: number): string {
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor(n / 1000) % 1000;
  const resto = n % 1000;
  const partes: string[] = [];
  if (millones === 1) partes.push("UN MILLÓN");
  else if (millones > 1) partes.push(`${centenas(millones, true)} MILLONES`);
  if (miles === 1) partes.push("MIL");
  else if (miles > 1) partes.push(`${centenas(miles, true)} MIL`);
  if (resto > 0) partes.push(centenas(resto, false));
  return partes.join(" ");
}

/** «CUATROCIENTOS DIECINUEVE CON 30/100 SOLES». Hasta S/ 999,999,999.99. */
export function montoEnLetras(total: string): string {
  const partes = FORMATO.exec(total);
  if (!partes) {
    throw new ErrorDeNegocio(
      "MONTO_INVALIDO",
      `No se puede escribir en letras el monto "${total}" (positivo, hasta 2 decimales y menos de mil millones).`,
    );
  }
  // Conteo entero de soles (no aritmética de dinero): menos de mil millones, exacto en `number`.
  const soles = Number(partes[1]);
  const centimos = (partes[2] ?? "").padEnd(2, "0");
  return `${enteroEnLetras(soles)} CON ${centimos}/100 SOLES`;
}

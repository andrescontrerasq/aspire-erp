import { createHmac, timingSafeEqual } from "node:crypto";

// Firma de los eventos ERP → tienda (docs/modulos/tienda.md, sección 4.3).
// Cabecera `Aspire-Firma: t=<segundos unix>,v1=<hex>` con
// v1 = HMAC-SHA256(secreto, t + "." + cuerpo crudo). El ERP firma con `firmarCuerpo`
// y la tienda comprueba con `verificarFirma`; el mismo código en los dos lados.

/** Nombre de la cabecera HTTP. */
export const CABECERA_FIRMA = "Aspire-Firma";

/** La tienda rechaza si `t` difiere más de 5 minutos de su hora. */
export const TOLERANCIA_FIRMA_SEGUNDOS = 300;

/** Un secreto más corto que esto no se acepta ni para firmar ni para comprobar. */
const LARGO_MINIMO_SECRETO = 16;

function hmacHex(secreto: string, segundos: number, cuerpo: string): string {
  return createHmac("sha256", secreto)
    .update(`${String(segundos)}.${cuerpo}`)
    .digest("hex");
}

export function firmarCuerpo(entrada: {
  secreto: string;
  cuerpo: string;
  /** Hora en segundos unix. */
  segundos: number;
}): string {
  const { secreto, cuerpo, segundos } = entrada;
  if (secreto.length < LARGO_MINIMO_SECRETO) {
    throw new Error(
      `El secreto de firma debe tener al menos ${String(LARGO_MINIMO_SECRETO)} caracteres.`,
    );
  }
  if (!Number.isSafeInteger(segundos) || segundos < 0) {
    throw new Error("La hora de la firma debe ser un entero de segundos unix.");
  }
  return `t=${String(segundos)},v1=${hmacHex(secreto, segundos, cuerpo)}`;
}

export type ResultadoFirma =
  { ok: true } | { ok: false; motivo: "falta" | "formato" | "fuera_de_ventana" | "no_coincide" };

/**
 * Comprueba la cabecera. Acepta una lista de secretos (`actual` y `anterior`) para poder
 * rotarlo sin cortar los envíos pendientes. La comparación es en tiempo constante.
 */
export function verificarFirma(entrada: {
  cabecera: string | null | undefined;
  cuerpo: string;
  secretos: readonly string[];
  /** Hora de quien comprueba, en segundos unix. */
  segundos: number;
  toleranciaSegundos?: number;
}): ResultadoFirma {
  const { cabecera, cuerpo, secretos, segundos } = entrada;
  const tolerancia = entrada.toleranciaSegundos ?? TOLERANCIA_FIRMA_SEGUNDOS;
  if (!cabecera) return { ok: false, motivo: "falta" };

  const partes = new Map(
    cabecera.split(",").map((p) => {
      const i = p.indexOf("=");
      return i < 0 ? [p, ""] : [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = partes.get("t");
  const v1 = partes.get("v1");
  if (!t || !v1 || !/^\d+$/.test(t) || !/^[0-9a-f]+$/i.test(v1)) {
    return { ok: false, motivo: "formato" };
  }
  const hora = Number(t);
  if (!Number.isSafeInteger(hora)) return { ok: false, motivo: "formato" };

  // Evita reenvíos de un mensaje capturado: solo se rechaza lo que difiere MÁS de 5 minutos.
  if (Math.abs(hora - segundos) > tolerancia) return { ok: false, motivo: "fuera_de_ventana" };

  const recibida = Buffer.from(v1, "hex");
  let coincide = false;
  for (const secreto of secretos) {
    if (secreto.length < LARGO_MINIMO_SECRETO) continue;
    const esperada = Buffer.from(hmacHex(secreto, hora, cuerpo), "hex");
    // timingSafeEqual lanza si los largos difieren; una firma de otro largo simplemente no coincide.
    if (recibida.length === esperada.length && timingSafeEqual(recibida, esperada)) coincide = true;
  }
  return coincide ? { ok: true } : { ok: false, motivo: "no_coincide" };
}

// Comisiones de vendedoras (docs/modulos/comisiones.md, aprobada 2026-12-18): qué línea comisiona,
// la venta neta del mes, el tramo por cumplimiento de la meta y la comisión con un solo redondeo
// al final. Funciones puras, sin base: la persistencia va en la 10.3c.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  redondear,
  redondearHaciaAbajo,
  redondearHaciaArriba,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { VinculoTrabajador } from "../personal/reglas";

/** Vínculos que pueden comisionar (CM-P3); además hace falta la casilla «comisiona». */
export const VINCULOS_QUE_COMISIONAN: readonly VinculoTrabajador[] = ["planilla", "temporal"];
export const MAXIMO_TRAMOS = 3;

export interface TramoComision {
  /** Desde este % de cumplimiento de la meta (incluido). */
  desdeCumplimiento: string;
  /** Tasa en % sobre toda la venta neta del mes. */
  tasa: string;
}

export interface EsquemaComision {
  /** Día 1 de un mes, `AAAA-MM-01`. */
  vigenteDesde: string;
  /** Tasa en % sin meta o por debajo del primer tramo. */
  tasaBase: string;
  /** Ordenados de menor a mayor cumplimiento. */
  tramos: readonly TramoComision[];
  /** Fracción de la tasa que paga la liquidación (0 a 1). */
  factorLiquidacion: string;
}

/** CM-P1: 1 %, 1,5 % desde el 100 % de la meta y 2 % desde el 120 %; liquidación al 50 %. */
export const ESQUEMA_DE_ARRANQUE: EsquemaComision = {
  vigenteDesde: "2027-01-01",
  tasaBase: "1",
  tramos: [
    { desdeCumplimiento: "100", tasa: "1.5" },
    { desdeCumplimiento: "120", tasa: "2" },
  ],
  factorLiquidacion: "0.5",
};

function invalido(mensaje: string): never {
  throw new ErrorDeNegocio("ESQUEMA_INVALIDO", mensaje);
}

export function validarEsquema(e: EsquemaComision): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(e.vigenteDesde)) {
    invalido("El esquema empieza el día 1 de un mes.");
  }
  const enRango = (v: string, max: string) =>
    comparar(monto(v), monto("0")) >= 0 && comparar(monto(v), monto(max)) <= 0;
  if (!enRango(e.tasaBase, "100")) invalido("La tasa base va de 0 % a 100 %.");
  if (!enRango(e.factorLiquidacion, "1")) invalido("El factor de liquidación va de 0 a 1.");
  if (e.tramos.length > MAXIMO_TRAMOS) invalido(`Hasta ${MAXIMO_TRAMOS} tramos.`);
  let anterior: Monto | null = null;
  for (const t of e.tramos) {
    if (!enRango(t.tasa, "100")) invalido("Cada tasa va de 0 % a 100 %.");
    const desde = monto(t.desdeCumplimiento);
    if (comparar(desde, monto("0")) <= 0) invalido("Un tramo empieza en más de 0 %.");
    if (anterior && comparar(desde, anterior) <= 0) {
      invalido("Los tramos van de menor a mayor cumplimiento.");
    }
    anterior = desde;
  }
}

export interface LineaParaComision {
  tipo: "producto" | "servicio" | "anticipo";
  canal: "tienda" | "whatsapp" | "instagram" | "telefono" | "web";
  ventaAnulada: boolean;
  conVendedora: boolean;
  /** Vendida bajo costo con aprobación del admin (CM-P5). */
  bajoCosto: boolean;
  enLiquidacion: boolean;
  /** Base imponible (sin IGV), ya neta de descuentos, cupones y puntos. */
  base: string;
  /** Bolsa plástica: no comisiona (bolsas.md, regla 5). Opcional hasta que el producto tenga la marca (B2). */
  esBolsa?: boolean;
}

/** Sección 5: lo que aporta una línea (nulo si no comisiona). `liquidacion` es parte de `comisionable`. */
export function lineaComisionable(
  l: LineaParaComision,
): { comisionable: string; liquidacion: string } | null {
  if (l.tipo !== "producto" || l.ventaAnulada || !l.conVendedora || l.canal === "web") return null;
  if (l.bajoCosto || l.esBolsa) return null;
  const base = aTexto(monto(l.base));
  return { comisionable: base, liquidacion: l.enLiquidacion ? base : "0.00" };
}

/** CM-14: una devolución resta salvo que ocurra después del cese de la vendedora. */
export function devolucionResta(d: { diaDevolucion: string; fechaCese: string | null }): boolean {
  return d.fechaCese === null || d.diaDevolucion <= d.fechaCese;
}

/** Sección 4 (CM-P3). */
export function comisiona(t: {
  vinculo: VinculoTrabajador;
  comisiona: boolean;
  usuarioId: string | null;
}): boolean {
  return t.comisiona && t.usuarioId !== null && VINCULOS_QUE_COMISIONAN.includes(t.vinculo);
}

/** Venta neta ÷ meta en %, truncado a 2 decimales (99,995 % → 99.99). Nulo sin meta. */
export function cumplimientoDeMeta(ventaNeta: string, meta: string | null): string | null {
  if (meta === null || comparar(monto(meta), monto("0")) <= 0) return null;
  return aTexto(
    redondearHaciaAbajo(dividir(multiplicar(monto(ventaNeta), monto("100")), monto(meta))),
  );
}

/** La tasa del tramo alcanzado; sin meta, la base. */
export function tasaDelTramo(esquema: EsquemaComision, cumplimiento: string | null): string {
  let tasa = esquema.tasaBase;
  if (cumplimiento === null) return tasa;
  for (const t of esquema.tramos) {
    if (comparar(monto(cumplimiento), monto(t.desdeCumplimiento)) >= 0) tasa = t.tasa;
  }
  return tasa;
}

/**
 * «Mi comisión» (sección 8): el siguiente tramo por alcanzar y cuánta venta neta falta, redondeada
 * hacia arriba al céntimo (con el cumplimiento truncado, un céntimo menos no llega). Sin meta o con
 * el último tramo ya alcanzado, nulo.
 */
export function siguienteTramo(
  esquema: EsquemaComision,
  ventaNeta: string,
  meta: string | null,
): { desdeCumplimiento: string; tasa: string; falta: string } | null {
  const cumplimiento = cumplimientoDeMeta(ventaNeta, meta);
  if (cumplimiento === null || meta === null) return null;
  const t = esquema.tramos.find(
    (x) => comparar(monto(cumplimiento), monto(x.desdeCumplimiento)) < 0,
  );
  if (!t) return null;
  const necesaria = redondearHaciaArriba(
    dividir(multiplicar(monto(meta), monto(t.desdeCumplimiento)), monto("100")),
  );
  return {
    desdeCumplimiento: t.desdeCumplimiento,
    tasa: t.tasa,
    falta: aTexto(restar(necesaria, monto(ventaNeta))),
  };
}

export interface ComisionCalculada {
  ventaNeta: string;
  /** De la venta neta, la de liquidación. */
  liquidacionNeta: string;
  cumplimiento: string | null;
  /** Tasa en % aplicada. */
  tasa: string;
  comision: string;
}

/**
 * Secciones 5 y 6: venta neta = comisionable − devoluciones; si es negativa o cero, comisión 0
 * (sin arrastre, CM-P6). La tasa del tramo se aplica a toda la venta neta, la liquidación con su
 * factor; un solo redondeo half up al final.
 */
export function calcularComision(d: {
  /** Incluye la liquidación. */
  comisionable: string;
  liquidacion: string;
  /** Incluye las de liquidación. */
  devoluciones: string;
  devolucionesLiquidacion: string;
  meta: string | null;
  esquema: EsquemaComision;
}): ComisionCalculada {
  const ventaNeta = restar(monto(d.comisionable), monto(d.devoluciones));
  const liquidacionNeta = restar(monto(d.liquidacion), monto(d.devolucionesLiquidacion));
  const normalNeta = restar(ventaNeta, liquidacionNeta);
  const cumplimiento = cumplimientoDeMeta(aTexto(ventaNeta), d.meta);
  const tasa = tasaDelTramo(d.esquema, cumplimiento);
  let comision = monto("0");
  if (comparar(ventaNeta, monto("0")) > 0) {
    const fraccion = dividir(monto(tasa), monto("100"));
    const bruta = sumar(
      multiplicar(normalNeta, fraccion),
      multiplicar(liquidacionNeta, multiplicar(fraccion, monto(d.esquema.factorLiquidacion))),
    );
    comision = comparar(bruta, monto("0")) > 0 ? redondear(bruta) : monto("0");
  }
  return {
    ventaNeta: aTexto(ventaNeta),
    liquidacionNeta: aTexto(liquidacionNeta),
    cumplimiento,
    tasa: monto(tasa).toString(),
    comision: esCero(comision) ? "0.00" : aTexto(comision),
  };
}

const mesSiguiente = (mes: string): string => {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
};

/** CM-22/CM-23 (CM-P9): la encargada hasta el último día del mes anterior; después, el admin con motivo. */
export function validarCambioDeMeta(d: {
  /** `AAAA-MM`. */
  mes: string;
  /** Hoy en Lima, `AAAA-MM-DD`. */
  hoy: string;
  esAdmin: boolean;
  motivo: string | null;
}): void {
  const enPlazo = d.hoy.slice(0, 7) < d.mes;
  if (enPlazo) return;
  if (!d.esAdmin) {
    throw new ErrorDeNegocio(
      "META_FUERA_DE_PLAZO",
      "La meta de un mes se carga hasta el último día del mes anterior; después solo el admin.",
    );
  }
  if (!d.motivo || d.motivo.trim().length < 3) {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Cambiar una meta ya empezada pide un motivo.");
  }
}

/** CM-24/CM-25 (CM-P10): se cierra desde el día 1 del mes siguiente, una sola vez. */
export function validarCierre(d: { mes: string; hoy: string; cerrado: boolean }): void {
  if (d.cerrado) throw new ErrorDeNegocio("MES_YA_CERRADO", "Ese mes ya está cerrado.");
  if (d.hoy.slice(0, 7) < mesSiguiente(d.mes)) {
    throw new ErrorDeNegocio("MES_EN_CURSO", "Un mes se cierra desde el día 1 del mes siguiente.");
  }
}

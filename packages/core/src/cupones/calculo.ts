// Descuento de un cupón por línea (docs/modulos/cupones.md, secciones 4.1 a 4.6 y 4.9;
// tienda.md 9.2). Una sola función para los tres canales: el redondeo depende del canal.
// En la web se cobra el céntimo exacto; en caja y chat cada total de línea sube a S/ 0.10.
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondearHaciaAbajo,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { esBajoCosto } from "../ventas/aprobaciones";
import { repartirDescuentoTotal } from "../ventas/descuento-total";
import {
  calcularLineaVenta,
  desglosarTotal,
  validarCantidadVenta,
  type AfectacionIgvVenta,
  type LineaVentaCalculada,
} from "../ventas/montos";
import { validarCompraMinima } from "./uso";
import type {
  CanalCupon,
  CuponParaUso,
  EnvioParaCupon,
  LineaParaCupon,
  MotivoNoParticipa,
  ResultadoCupon,
  ResultadoLineaCupon,
} from "./tipos";

const CERO = monto("0");
const CIEN = monto("100");
const AVISO_BAJO_COSTO = "Este producto no participa de la promoción";

/** Lo que el cálculo necesita del cupón. */
export type CuponParaCalculo = Pick<
  CuponParaUso,
  | "tipo"
  | "valor"
  | "alcance"
  | "categoriaId"
  | "marcaId"
  | "compraMinima"
  | "topeDescuento"
  | "aprobadoBajoCosto"
>;

interface Item {
  cantidad: number;
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  bruto: Monto;
}

function brutoDe(linea: LineaParaCupon): Monto {
  validarCantidadVenta(linea.cantidad);
  const precio = monto(linea.precioUnitario);
  if (comparar(precio, CERO) <= 0) {
    throw new ErrorDeNegocio("PRECIO_INVALIDO", "El precio debe ser mayor que cero.");
  }
  return multiplicar(precio, monto(String(linea.cantidad)));
}

function enAlcance(cupon: CuponParaCalculo, linea: LineaParaCupon): boolean {
  if (cupon.alcance === "categoria") {
    return cupon.categoriaId !== null && linea.categorias.includes(cupon.categoriaId);
  }
  if (cupon.alcance === "marca") return cupon.marcaId !== null && linea.marcaId === cupon.marcaId;
  return true;
}

/** Nunca en liquidación: la casilla del producto o, en caja y chat, el motivo manual (P1). */
function enLiquidacion(linea: LineaParaCupon): boolean {
  return linea.enLiquidacion || linea.descuentoManual?.motivo === "liquidacion";
}

/** Montos de la línea a partir de su total con IGV: base = total ÷ 1.18; IGV = la resta. */
function montosDesdeTotal(item: Item, total: Monto): LineaVentaCalculada {
  const { baseExacta, base, igv } = desglosarTotal(total, item.afectacionIgv);
  return {
    bruto: aTexto(item.bruto),
    descuento: aTexto(restar(item.bruto, total)),
    total: aTexto(total),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    valorUnitario: aTexto(dividir(baseExacta, monto(String(item.cantidad))), 6),
  };
}

/**
 * Reparte un descuento en soles entre las líneas, en proporción a su bruto.
 * Web: cada parte se trunca al céntimo y los céntimos que faltan van a la línea de mayor
 * bruto (la primera si empatan; P4). Caja y chat: `repartirDescuentoTotal` (décimos de sol).
 */
function repartirMonto(items: readonly Item[], descuento: Monto, canal: CanalCupon): Monto[] {
  const suma = sumar(...items.map((i) => i.bruto));
  if (canal !== "web") {
    const reparto = repartirDescuentoTotal(
      items.map((i) => ({ bruto: aTexto(i.bruto) })),
      aTexto(restar(suma, descuento)),
    );
    return reparto.lineas.map((l) => monto(l.total));
  }
  const partes = items.map((i) =>
    redondearHaciaAbajo(dividir(multiplicar(descuento, i.bruto), suma), 2),
  );
  const faltan = restar(descuento, sumar(...partes));
  let mayor = 0;
  items.forEach((i, indice) => {
    if (comparar(i.bruto, exigir(items[mayor], "línea mayor").bruto) > 0) mayor = indice;
  });
  return items.map((i, indice) =>
    restar(
      i.bruto,
      indice === mayor
        ? sumar(exigir(partes[indice], "parte"), faltan)
        : exigir(partes[indice], "parte"),
    ),
  );
}

function rechazarMontoMayor(valor: Monto): never {
  throw new ErrorDeNegocio(
    "CUPON_MINIMO",
    `Tu compra debe superar S/ ${aTexto(valor)} para usar este cupón`,
  );
}

/** Montos de las líneas que participan, según el tipo del cupón y el canal. */
function calcularLineas(
  cupon: CuponParaCalculo,
  canal: CanalCupon,
  items: readonly Item[],
): LineaVentaCalculada[] {
  const valor = monto(exigir(cupon.valor, "El cupón no tiene valor."));
  const suma = sumar(...items.map((i) => i.bruto));

  let totales: Monto[];
  if (cupon.tipo === "monto_fijo") {
    // P6: el monto fijo debe ser menor que lo que entra en el alcance.
    if (comparar(suma, valor) <= 0) rechazarMontoMayor(valor);
    totales = repartirMonto(items, valor, canal);
  } else {
    const exacto = dividir(multiplicar(suma, valor), CIEN);
    const tope = cupon.topeDescuento === null ? null : monto(cupon.topeDescuento);
    if (tope !== null && comparar(exacto, tope) > 0) {
      // Pasa el tope: se reparte el tope como un monto fijo (CU-31, CU-32).
      totales = repartirMonto(items, tope, canal);
    } else if (canal === "web") {
      // P2: el descuento se trunca al céntimo, a favor de la tienda.
      totales = items.map((i) =>
        restar(i.bruto, redondearHaciaAbajo(dividir(multiplicar(i.bruto, valor), CIEN), 2)),
      );
    } else {
      // P3: por línea, igual que el descuento manual del POS.
      return items.map((i) =>
        calcularLineaVenta({
          cantidad: i.cantidad,
          precioUnitario: i.precioUnitario,
          afectacionIgv: i.afectacionIgv,
          descuento: { tipo: "porcentaje", valor: aTexto(valor) },
        }),
      );
    }
  }
  if (totales.some((t) => comparar(t, CERO) <= 0)) rechazarMontoMayor(valor);
  return items.map((i, indice) => montosDesdeTotal(i, exigir(totales[indice], "total")));
}

function aplicarEnvioGratis(
  envio: EnvioParaCupon | null,
  lineas: readonly LineaParaCupon[],
): ResultadoCupon {
  if (envio === null || envio.entrega === "recojo") {
    throw new ErrorDeNegocio(
      "CUPON_SIN_ENVIO",
      "Este cupón es de envío gratis y tu pedido no tiene envío",
    );
  }
  const costo = monto(envio.costo);
  if (comparar(costo, CERO) < 0) {
    throw new ErrorDeNegocio("ENVIO_INVALIDO", "El costo de envío no puede ser negativo.");
  }
  // P7: si el envío ya es gratis, el cupón no se aplica y no gasta uso.
  if (comparar(costo, CERO) === 0) return { aplicado: false, aviso: "Tu envío ya es gratis" };
  return {
    aplicado: true,
    lineas: lineas.map(() => ({ participa: false, motivo: "envio_gratis", aviso: null })),
    envio: {
      bruto: aTexto(costo),
      descuento: aTexto(costo),
      total: "0.00",
      baseImponible: "0.00",
      igv: "0.00",
    },
    descuentoTotal: aTexto(costo),
  };
}

/**
 * Aplica un cupón ya validado (`validarUsoCupon`) a las líneas de un carrito o pedido.
 * Devuelve los montos de cada línea que participa; las demás se calculan como siempre.
 * Rechaza con `ErrorDeNegocio`: sin alcance, compra mínima, monto mayor que la compra,
 * envío gratis sin envío, o una línea del alcance con descuento manual.
 * Una línea que con el cupón quedaría bajo costo no participa si el cupón no tiene la
 * aprobación de `admin` (tienda.md 9.3); tampoco cuenta para el mínimo (P10).
 */
export function aplicarCupon(datos: {
  cupon: CuponParaCalculo;
  canal: CanalCupon;
  lineas: readonly LineaParaCupon[];
  /** Solo pedidos por chat y web; `null` en caja. */
  envio: EnvioParaCupon | null;
}): ResultadoCupon {
  const { cupon, canal, lineas } = datos;
  if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  const items: Item[] = lineas.map((l) => ({
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    afectacionIgv: l.afectacionIgv,
    bruto: brutoDe(l),
  }));
  const motivos: (MotivoNoParticipa | null)[] = lineas.map((l) => {
    if (l.esBolsa) return "bolsa";
    if (!enAlcance(cupon, l)) return "fuera_de_alcance";
    if (enLiquidacion(l)) return "liquidacion";
    return null;
  });
  const sumaDe = (indices: readonly number[]) =>
    aTexto(sumar(...indices.map((i) => exigir(items[i], "línea").bruto)));

  let participan = motivos.flatMap((m, i) => (m === null ? [i] : []));
  if (participan.length === 0) {
    throw new ErrorDeNegocio(
      "CUPON_SIN_ALCANCE",
      "Ningún producto de tu compra participa de este cupón",
    );
  }

  if (cupon.tipo === "envio_gratis") {
    validarCompraMinima(sumaDe(participan), cupon.compraMinima);
    return aplicarEnvioGratis(datos.envio, lineas);
  }

  if (participan.some((i) => exigir(lineas[i], "línea").descuentoManual !== null)) {
    throw new ErrorDeNegocio(
      "CUPON_CON_DESCUENTO_MANUAL",
      "Quita el descuento manual de la línea para usar el cupón",
    );
  }

  // Las líneas que quedarían bajo costo salen y se vuelve a calcular con las demás.
  let montos: LineaVentaCalculada[];
  for (;;) {
    validarCompraMinima(sumaDe(participan), cupon.compraMinima);
    montos = calcularLineas(
      cupon,
      canal,
      participan.map((i) => exigir(items[i], "línea")),
    );
    const bajoCosto = cupon.aprobadoBajoCosto
      ? []
      : participan.filter((i, k) =>
          esBajoCosto({
            valorUnitario: exigir(montos[k], "montos").valorUnitario,
            costoPromedio: exigir(lineas[i], "línea").costoPromedio,
          }),
        );
    if (bajoCosto.length === 0) break;
    for (const i of bajoCosto) motivos[i] = "bajo_costo";
    participan = participan.filter((i) => !bajoCosto.includes(i));
    if (participan.length === 0) {
      throw new ErrorDeNegocio("CUPON_SIN_ALCANCE", AVISO_BAJO_COSTO);
    }
  }

  const porIndice = new Map(participan.map((i, k) => [i, exigir(montos[k], "montos")]));
  const resultado: ResultadoLineaCupon[] = motivos.map((motivo, i) => {
    const m = porIndice.get(i);
    if (m) return { participa: true, montos: m };
    const razon = exigir(motivo, "motivo");
    return {
      participa: false,
      motivo: razon,
      aviso: razon === "bajo_costo" ? AVISO_BAJO_COSTO : null,
    };
  });
  return {
    aplicado: true,
    lineas: resultado,
    envio: null,
    descuentoTotal: aTexto(sumar(...[...porIndice.values()].map((m) => monto(m.descuento)))),
  };
}

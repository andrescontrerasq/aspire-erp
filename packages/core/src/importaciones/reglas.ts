// Importaciones con costeo (docs/modulos/importaciones.md, aprobada por Andrés el 2026-12-19):
// conversión con tipo de cambio, qué entra al costo, prorrateo con mayor residuo, costo de la
// línea, costo provisional, liquidación con su reparto entre almacenes, requisitos y lecturas.
// Funciones puras, sin base: la persistencia va en la 10.4c.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  menor,
  monto,
  multiplicar,
  piso,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  compararRecepcion,
  type LineaCantidadCompra,
  type LineaOrdenAvance,
  type ResultadoRecepcionCompra,
} from "../compras";
import { aplicarAjusteCosto } from "../inventario";
import { compararTexto } from "../inventario/lineas";

const CERO = monto("0");
const CIEN = monto("100");
const UNO_MAS_IGV = monto("1.18");
/** Decimales del costo unitario (`numeric(14,6)`), como el kardex. */
const DECIMALES_COSTO = 6;

/** IM-P4: dólares y soles. */
export type Moneda = "USD" | "PEN";

export type EstadoImportacion =
  | "borrador"
  | "por_liberar"
  | "emitida"
  | "recibida_parcial"
  | "recibida"
  | "liquidada"
  | "rechazada"
  | "anulada";

function unidades(cantidad: number): Monto {
  if (!Number.isInteger(cantidad) || cantidad < 0) {
    throw new ErrorDeNegocio("CANTIDAD_INVALIDA", `Cantidad inválida: ${String(cantidad)}.`);
  }
  return monto(String(cantidad));
}

/** Tipo de cambio SUNAT venta: mayor que cero y con hasta 3 decimales (sección 5). */
function leerTipoCambio(tipoCambio: string | null): Monto {
  if (tipoCambio === null || !/^\d+(\.\d{1,3})?$/.test(tipoCambio)) {
    throw new ErrorDeNegocio(
      "TIPO_CAMBIO_INVALIDO",
      "Escribe el tipo de cambio venta de SUNAT, con hasta 3 decimales.",
    );
  }
  const tc = monto(tipoCambio);
  if (comparar(tc, CERO) <= 0) {
    throw new ErrorDeNegocio("TIPO_CAMBIO_INVALIDO", "El tipo de cambio debe ser mayor que cero.");
  }
  return tc;
}

/** Un monto en la moneda del documento, ya redondeado a 2, pasado a soles y redondeado a 2. */
function aSoles(enMoneda: Monto, moneda: Moneda, tipoCambio: string | null): Monto {
  const redondo = redondear(enMoneda);
  return moneda === "PEN" ? redondo : redondear(multiplicar(redondo, leerTipoCambio(tipoCambio)));
}

// ── 5. Tipo de cambio ────────────────────────────────────────────────────────────────────────

/**
 * FOB de una línea: `round2(cantidad × unitario)` en la moneda del expediente y luego
 * `round2(× TC de la DUA)` en soles (IM-01, IM-02).
 */
export function fobLineaEnSoles(
  cantidad: number,
  fobUnitario: string,
  moneda: Moneda,
  tipoCambio: string | null,
): { enMoneda: string; soles: string } {
  const enMoneda = redondear(multiplicar(unidades(cantidad), monto(fobUnitario)));
  return { enMoneda: aTexto(enMoneda), soles: aTexto(aSoles(enMoneda, moneda, tipoCambio)) };
}

/**
 * Diferencia de cambio al pagar al proveedor (IM-08): pago × TC del pago − FOB en soles.
 * Positiva es pérdida. Solo se muestra: no es costo del producto; su asiento es de la Ola 9.
 */
export function diferenciaDeCambio(datos: {
  fobEnMoneda: string;
  moneda: Moneda;
  tipoCambioDua: string | null;
  tipoCambioPago: string | null;
}): {
  fobSoles: string;
  pagadoSoles: string;
  monto: string;
  resultado: "perdida" | "ganancia" | "ninguna";
} {
  const fob = monto(datos.fobEnMoneda);
  const fobSoles = aSoles(fob, datos.moneda, datos.tipoCambioDua);
  const pagado = aSoles(fob, datos.moneda, datos.tipoCambioPago);
  const diferencia = restar(pagado, fobSoles);
  const signo = comparar(diferencia, CERO);
  return {
    fobSoles: aTexto(fobSoles),
    pagadoSoles: aTexto(pagado),
    monto: aTexto(diferencia.abs()),
    resultado: signo > 0 ? "perdida" : signo < 0 ? "ganancia" : "ninguna",
  };
}

// ── 6. Qué entra al costo ────────────────────────────────────────────────────────────────────

/**
 * Concepto de un gasto del expediente. El ad valorem y la tasa de despacho vienen de la DUA;
 * el IGV, el IPM y la percepción de la DUA son crédito fiscal y no son gastos.
 */
export type ConceptoGasto =
  | "flete"
  | "seguro"
  | "derechos_antidumping"
  | "agente_aduanas"
  | "almacen"
  | "estiba"
  | "transporte_local"
  | "comision_bancaria"
  | "intereses"
  | "itf"
  | "multa";

/** IM-P1 (sección 6): el concepto decide si entra al costo; quien registra no lo elige. */
export const CONCEPTOS_AL_COSTO: ReadonlySet<ConceptoGasto> = new Set<ConceptoGasto>([
  "flete",
  "seguro",
  "derechos_antidumping",
  "agente_aduanas",
  "almacen",
  "estiba",
  "transporte_local",
]);

export type MetodoProrrateo = "fob" | "cantidad";

/** `factura` da crédito fiscal (al costo, la base sin IGV); `boleta` y `ninguno`, todo lo pagado. */
export type ComprobanteGasto = "factura" | "boleta" | "ninguno";

export interface GastoImportacion {
  id: string;
  concepto: ConceptoGasto;
  comprobante: ComprobanteGasto;
  moneda: Moneda;
  /** El de la fecha de emisión de su comprobante (IM-03). `null` en soles. */
  tipoCambio: string | null;
  base: string;
  igv: string;
  total: string;
  metodo: MetodoProrrateo;
  /** IM-P9: registrado con su monto estimado; se reemplaza por el real antes de liquidar. */
  estimado: boolean;
}

/** Lo que el gasto suma al costo, en soles; `null` si su concepto no entra (IM-07, IM-16). */
export function montoAlCosto(gasto: GastoImportacion): string | null {
  if (!CONCEPTOS_AL_COSTO.has(gasto.concepto)) return null;
  const importe = gasto.comprobante === "factura" ? gasto.base : gasto.total;
  return aTexto(aSoles(monto(importe), gasto.moneda, gasto.tipoCambio));
}

/** Un monto al costo que se prorratea entre los SKU del expediente. */
export interface Cargo {
  etiqueta: string;
  /** En soles, 2 decimales. */
  monto: string;
  metodo: MetodoProrrateo;
  /** Solo entre estos SKU (una serie de la DUA); `null` = entre todos. */
  skuIds: readonly string[] | null;
}

export function cargoDeGasto(gasto: GastoImportacion): Cargo | null {
  const alCosto = montoAlCosto(gasto);
  if (alCosto === null) return null;
  return { etiqueta: gasto.id, monto: alCosto, metodo: gasto.metodo, skuIds: null };
}

export interface SerieDua {
  numero: number;
  /** En soles. */
  adValorem: string;
  /** Los SKU que cubre la serie; `null` = todos (DUA de una sola serie). */
  skuIds: readonly string[] | null;
}

/** Montos de la DUA en soles. */
export interface DuaImportacion {
  tipoCambio: string;
  series: readonly SerieDua[];
  tasaDespacho: string;
  /** IGV 16 %, IPM 2 % y percepción: crédito fiscal y pago a cuenta; no van al costo (IM-04). */
  igv: string;
  ipm: string;
  percepcion: string;
}

/** Lo de la DUA que entra al costo: el ad valorem de cada serie y la tasa de despacho, por FOB. */
export function cargosDeLaDua(dua: DuaImportacion): Cargo[] {
  return [
    ...dua.series.map((s) => ({
      etiqueta: `ad_valorem_serie_${String(s.numero)}`,
      monto: aTexto(redondear(monto(s.adValorem))),
      metodo: "fob" as const,
      skuIds: s.skuIds,
    })),
    {
      etiqueta: "tasa_despacho",
      monto: aTexto(redondear(monto(dua.tasaDespacho))),
      metodo: "fob",
      skuIds: null,
    },
  ];
}

// ── 7. Prorrateo y redondeo ──────────────────────────────────────────────────────────────────

/**
 * Reparte un monto (2 decimales, con signo) en proporción a las bases con **mayor residuo**: a
 * cada parte su porción truncada al céntimo y los céntimos que faltan, de a uno, a las de mayor
 * residuo; con empate, a la de mayor base y luego a la primera. La suma es siempre el monto.
 */
export function repartirMayorResiduo(total: string, bases: readonly string[]): string[] {
  const valores = bases.map((b) => monto(b));
  if (valores.some((b) => comparar(b, CERO) < 0)) {
    throw new ErrorDeNegocio("BASE_INVALIDA", "Una base de prorrateo no puede ser negativa.");
  }
  const suma = sumar(...valores);
  if (esCero(suma)) {
    throw new ErrorDeNegocio(
      "SIN_BASE_DE_PRORRATEO",
      "No hay base para prorratear: todas las líneas tienen cero.",
    );
  }
  const montoTotal = redondear(monto(total));
  const negativo = comparar(montoTotal, CERO) < 0;
  const centimos = multiplicar(montoTotal.abs(), CIEN);

  const exactos = valores.map((b) => dividir(multiplicar(centimos, b), suma));
  const asignados = exactos.map((e) => piso(e));
  let faltan = restar(centimos, sumar(...asignados)).toNumber();
  const orden = exactos
    .map((e, i) => ({ i, residuo: restar(e, piso(e)), base: valores[i]! }))
    .sort((a, b) => comparar(b.residuo, a.residuo) || comparar(b.base, a.base) || a.i - b.i);
  for (const { i } of orden) {
    if (faltan <= 0) break;
    asignados[i] = asignados[i]!.plus(1);
    faltan -= 1;
  }
  return asignados.map((c) => {
    const parte = dividir(c, CIEN);
    return esCero(parte) ? "0.00" : aTexto(negativo ? parte.negated() : parte);
  });
}

export interface LineaParaCosteo {
  skuId: string;
  /** Unidades de la factura comercial: su FOB es lo pagado. */
  cantidad: number;
  /** Base del prorrateo (sección 7). */
  cantidadRecibida: number;
  /** En la moneda del expediente, hasta 6 decimales. */
  fobUnitario: string;
}

export interface DatosCosteo {
  moneda: Moneda;
  tipoCambioDua: string | null;
  lineas: readonly LineaParaCosteo[];
  cargos: readonly Cargo[];
}

export interface LineaCosteada {
  skuId: string;
  cantidadRecibida: number;
  /** FOB pagado en soles (de la cantidad de la factura). */
  fobSoles: string;
  /** FOB de lo recibido en soles: la base del prorrateo por valor. */
  baseFobSoles: string;
  /** La parte de cada cargo, en el orden de `cargos`. */
  partes: string[];
  /**
   * Su parte del FOB pagado de las líneas de las que no llegó ninguna unidad, por FOB recibido
   * (IM-P8 ajustada, IM-45). "0.00" si no hay.
   */
  parteFaltantes: string;
  /** FOB pagado + sus partes + su parte de faltantes, 2 decimales. */
  costoLinea: string;
  /** Costo de la línea ÷ unidades recibidas, 6 decimales. */
  costoUnitario: string;
}

/**
 * Costo de cada línea recibida (sección 7): el FOB pagado en soles más su parte de cada cargo.
 * Las bases son las cantidades y el FOB **recibidos**. El FOB pagado de lo que no llegó (y el
 * proveedor no repone ni descuenta) queda en el costo de lo recibido del mismo SKU (IM-P8, IM-34);
 * si de una línea no llegó ninguna unidad, su FOB pagado se reparte por FOB recibido entre las
 * líneas que sí llegaron (IM-45, 2026-12-19), y esa línea no aparece en el resultado.
 */
export function costear(datos: DatosCosteo): LineaCosteada[] {
  const vistos = new Set<string>();
  for (const l of datos.lineas) {
    if (vistos.has(l.skuId)) {
      throw new ErrorDeNegocio("SKU_REPETIDO", "Un SKU va en una sola línea del expediente.");
    }
    vistos.add(l.skuId);
    if (l.cantidadRecibida > l.cantidad) {
      throw new ErrorDeNegocio(
        "RECIBIDO_MAYOR_QUE_FACTURA",
        "Lo recibido no puede pasar de la cantidad de la factura comercial.",
      );
    }
  }
  if (datos.lineas.every((l) => l.cantidadRecibida === 0)) {
    throw new ErrorDeNegocio(
      "EXPEDIENTE_SIN_RECEPCION",
      "No llegó nada del expediente: no hay a qué cargarle el costo.",
    );
  }

  const todas = datos.lineas.map((l) => ({
    skuId: l.skuId,
    cantidadRecibida: l.cantidadRecibida,
    fobPagado: monto(
      fobLineaEnSoles(l.cantidad, l.fobUnitario, datos.moneda, datos.tipoCambioDua).soles,
    ),
    fobRecibido: monto(
      fobLineaEnSoles(l.cantidadRecibida, l.fobUnitario, datos.moneda, datos.tipoCambioDua).soles,
    ),
  }));
  const base = todas.filter((l) => l.cantidadRecibida > 0);
  const faltantes = sumar(...todas.filter((l) => l.cantidadRecibida === 0).map((l) => l.fobPagado));
  const parteFaltantes = esCero(faltantes)
    ? base.map(() => "0.00")
    : repartirMayorResiduo(
        aTexto(faltantes),
        base.map((l) => aTexto(l.fobRecibido)),
      );

  const partes: string[][] = base.map(() => []);
  for (const cargo of datos.cargos) {
    if (cargo.skuIds) {
      const ajeno = cargo.skuIds.find((s) => !vistos.has(s));
      if (ajeno !== undefined) {
        throw new ErrorDeNegocio(
          "SKU_AJENO_AL_EXPEDIENTE",
          "Una serie de la DUA nombra un SKU que no está en el expediente.",
        );
      }
    }
    const incluidas = base
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => cargo.skuIds === null || cargo.skuIds.includes(l.skuId));
    const reparto = esCero(monto(cargo.monto))
      ? incluidas.map(() => "0.00")
      : repartirMayorResiduo(
          cargo.monto,
          incluidas.map(({ l }) =>
            cargo.metodo === "fob" ? aTexto(l.fobRecibido) : String(l.cantidadRecibida),
          ),
        );
    const porIndice = new Map(incluidas.map(({ i }, k) => [i, reparto[k]!]));
    base.forEach((_, i) => partes[i]!.push(porIndice.get(i) ?? "0.00"));
  }

  return base.map((l, i) => {
    const costoLinea = sumar(
      l.fobPagado,
      monto(parteFaltantes[i]!),
      ...partes[i]!.map((p) => monto(p)),
    );
    return {
      skuId: l.skuId,
      cantidadRecibida: l.cantidadRecibida,
      fobSoles: aTexto(l.fobPagado),
      baseFobSoles: aTexto(l.fobRecibido),
      partes: partes[i]!,
      parteFaltantes: parteFaltantes[i]!,
      costoLinea: aTexto(costoLinea),
      costoUnitario: aTexto(dividir(costoLinea, unidades(l.cantidadRecibida)), DECIMALES_COSTO),
    };
  });
}

// ── 8. Recepción y costo provisional ─────────────────────────────────────────────────────────

/**
 * Costo provisional al recibir (sección 8, IM-18): los cargos registrados hasta ese momento,
 * incluidos los estimados, prorrateados sobre las cantidades de la factura. Cada parte que llega
 * entra al kardex con este unitario (IM-19).
 */
export function costoProvisional(datos: DatosCosteo): LineaCosteada[] {
  return costear({
    ...datos,
    lineas: datos.lineas.map((l) => ({ ...l, cantidadRecibida: l.cantidad })),
  });
}

/**
 * Recepción ciega contra el expediente (sección 8): sin DUA no se recibe (IM-17); lo demás es la
 * recepción de compras: entra hasta lo pendiente y lo de más se avisa (IM-20).
 */
export function recibirContraExpediente(
  expediente: { estado: EstadoImportacion; tieneDua: boolean },
  lineas: readonly LineaOrdenAvance[],
  contado: readonly LineaCantidadCompra[],
): ResultadoRecepcionCompra {
  if (expediente.estado !== "emitida" && expediente.estado !== "recibida_parcial") {
    throw new ErrorDeNegocio(
      "EXPEDIENTE_NO_SE_RECIBE",
      "Solo se recibe un expediente emitido o recibido en parte.",
    );
  }
  if (!expediente.tieneDua) {
    throw new ErrorDeNegocio("SIN_DUA", "Registra la DUA antes de recibir la mercadería.");
  }
  return compararRecepcion(lineas, contado);
}

// ── 9. Liquidación y ajuste de costo ─────────────────────────────────────────────────────────

/** Saldo de un SKU en un almacén (incluido el de tránsito) al momento de liquidar. */
export interface SaldoAlmacen {
  almacenId: string;
  nombre: string;
  esCentral: boolean;
  cantidad: number;
  costoPromedio: string | null;
}

/** Empate del reparto: más unidades (lo hace el reparto), luego el central y luego por nombre. */
function ordenAlmacenes(a: SaldoAlmacen, b: SaldoAlmacen): number {
  if (a.esCentral !== b.esCentral) return a.esCentral ? -1 : 1;
  return compararTexto(a.nombre, b.nombre) || compararTexto(a.almacenId, b.almacenId);
}

/**
 * Reparte la parte al stock entre los almacenes con saldo, por sus unidades y con mayor residuo
 * (sección 9, paso 4; IM-29). Devuelve los almacenes en orden: el central y luego por nombre.
 */
export function repartirEntreAlmacenes(
  parte: string,
  saldos: readonly SaldoAlmacen[],
): { almacenId: string; monto: string }[] {
  const conSaldo = saldos.filter((s) => s.cantidad > 0).sort(ordenAlmacenes);
  if (conSaldo.length === 0) return [];
  const reparto = repartirMayorResiduo(
    parte,
    conSaldo.map((s) => String(s.cantidad)),
  );
  return conSaldo.map((s, i) => ({ almacenId: s.almacenId, monto: reparto[i]! }));
}

export interface SkuParaLiquidar {
  skuId: string;
  cantidadRecibida: number;
  /** Suma del `costo_total` de sus recepciones (el costo provisional ingresado). */
  costoIngresado: string;
  /** Costo de la línea en la liquidación (`costear`). */
  costoFinal: string;
  /** Saldos actuales del SKU en todos los almacenes, incluido tránsito. */
  saldos: readonly SaldoAlmacen[];
}

export interface AjusteAlmacen {
  almacenId: string;
  unidades: number;
  /** Lo que el movimiento `ajuste_costo` suma al valor del stock (con signo). */
  monto: string;
  promedioAnterior: string;
  promedioNuevo: string;
}

export interface LiquidacionSku {
  skuId: string;
  costoIngresado: string;
  costoFinal: string;
  /** D = costo final − costo ingresado. */
  diferencia: string;
  unidadesAplicadas: number;
  /** Suma de los ajustes del kardex. */
  parteStock: string;
  /** D − parte al stock: va al costo de ventas del mes de la liquidación. */
  parteCostoVentas: string;
  ajustes: AjusteAlmacen[];
}

/**
 * Liquida un SKU (sección 9): la diferencia D se aplica a lo que queda en stock, hasta la cantidad
 * importada (IM-P10); el resto va al costo de ventas. Las ventas ya hechas conservan su costo.
 * Un ajuste a la baja mayor que el valor en stock deja el promedio en 0 y lo que sobra pasa al
 * costo de ventas. Siempre: parte al stock + parte al costo de ventas = D.
 */
export function liquidarSku(sku: SkuParaLiquidar): LiquidacionSku {
  const recibida = unidades(sku.cantidadRecibida);
  if (esCero(recibida)) {
    throw new ErrorDeNegocio("LINEA_SIN_RECEPCION", "No se liquida un SKU sin unidades recibidas.");
  }
  const diferencia = restar(monto(sku.costoFinal), monto(sku.costoIngresado));
  const enStock = sku.saldos.reduce((t, s) => t + Math.max(s.cantidad, 0), 0);
  const aplicadas = menor(unidades(enStock), recibida).toNumber();
  const parteAlStock = redondear(dividir(multiplicar(diferencia, unidades(aplicadas)), recibida));

  const ajustes: AjusteAlmacen[] = [];
  let aplicadoTotal = CERO;
  if (!esCero(parteAlStock)) {
    const porId = new Map(sku.saldos.map((s) => [s.almacenId, s]));
    for (const { almacenId, monto: parte } of repartirEntreAlmacenes(
      aTexto(parteAlStock),
      sku.saldos,
    )) {
      if (esCero(monto(parte))) continue;
      const saldo = porId.get(almacenId)!;
      const { movimiento } = aplicarAjusteCosto(
        {
          almacenId,
          skuId: sku.skuId,
          cantidad: saldo.cantidad,
          costoPromedio: saldo.costoPromedio,
        },
        parte,
      );
      aplicadoTotal = sumar(aplicadoTotal, monto(movimiento.costoTotal));
      ajustes.push({
        almacenId,
        unidades: saldo.cantidad,
        monto: movimiento.costoTotal,
        promedioAnterior: aTexto(monto(saldo.costoPromedio ?? "0"), DECIMALES_COSTO),
        promedioNuevo: movimiento.saldoCostoPromedio,
      });
    }
  }
  const alCostoDeVentas = restar(diferencia, aplicadoTotal);
  const texto = (m: Monto) => (esCero(m) ? "0.00" : aTexto(m));
  return {
    skuId: sku.skuId,
    costoIngresado: aTexto(monto(sku.costoIngresado)),
    costoFinal: aTexto(monto(sku.costoFinal)),
    diferencia: texto(diferencia),
    unidadesAplicadas: aplicadas,
    parteStock: texto(aplicadoTotal),
    parteCostoVentas: texto(alCostoDeVentas),
    ajustes,
  };
}

// ── Requisitos y estados ─────────────────────────────────────────────────────────────────────

/** Un gasto nuevo solo en un expediente vivo y no liquidado (IM-35, IM-P13). */
export function validarGastoNuevo(estado: EstadoImportacion): void {
  if (estado === "liquidada") {
    throw new ErrorDeNegocio(
      "EXPEDIENTE_LIQUIDADO",
      "El expediente ya se liquidó: un gasto tardío se registra como gasto del periodo.",
    );
  }
  if (estado === "anulada" || estado === "rechazada") {
    throw new ErrorDeNegocio("EXPEDIENTE_CERRADO", "El expediente está anulado o rechazado.");
  }
}

export interface ExpedienteParaLiquidar {
  estado: EstadoImportacion;
  /** Lo que faltaba recibir se cerró: el proveedor no lo enviará (IM-34). */
  pendienteCerrado: boolean;
  tieneDua: boolean;
  creadoPor: string;
  gastos: readonly { estimado: boolean; reemplazadoPor: string | null }[];
}

/**
 * Requisitos para liquidar (sección 9): recibido (o con lo pendiente cerrado), con DUA, sin
 * gastos estimados sin reemplazar, y lo liquida otra persona que quien lo creó (IM-P12). El rol
 * (admin o gerente) lo verifica `importaciones.liquidar`.
 */
export function validarLiquidacion(
  expediente: ExpedienteParaLiquidar,
  quien: { id: string },
): void {
  if (expediente.estado === "liquidada") {
    throw new ErrorDeNegocio("EXPEDIENTE_LIQUIDADO", "El expediente ya se liquidó.");
  }
  if (quien.id === expediente.creadoPor) {
    throw new ErrorDeNegocio(
      "LIQUIDA_OTRA_PERSONA",
      "Quien creó el expediente no lo liquida: lo hace otra persona de gerencia.",
    );
  }
  const recibido =
    expediente.estado === "recibida" ||
    (expediente.estado === "recibida_parcial" && expediente.pendienteCerrado);
  if (!recibido) {
    throw new ErrorDeNegocio(
      "EXPEDIENTE_NO_RECIBIDO",
      "Se liquida cuando llegó todo o se cerró lo pendiente.",
    );
  }
  if (!expediente.tieneDua) {
    throw new ErrorDeNegocio("SIN_DUA", "Registra la DUA antes de liquidar.");
  }
  if (expediente.gastos.some((g) => g.estimado && g.reemplazadoPor === null)) {
    throw new ErrorDeNegocio(
      "GASTO_ESTIMADO_PENDIENTE",
      "Hay un gasto estimado: reemplázalo por el real antes de liquidar.",
    );
  }
}

// ── 10. Lecturas ─────────────────────────────────────────────────────────────────────────────

function porcentaje(parte: Monto, total: Monto): string {
  return aTexto(multiplicar(dividir(parte, total), CIEN), 1);
}

/** Factor de importación (2 decimales) y gastos sobre FOB en % (1 decimal) (IM-40). */
export function indicadoresImportacion(datos: { costoFinal: string; fobSoles: string }): {
  factor: string;
  gastosSobreFob: string;
} {
  const costo = monto(datos.costoFinal);
  const fob = monto(datos.fobSoles);
  return {
    factor: aTexto(dividir(costo, fob)),
    gastosSobreFob: porcentaje(restar(costo, fob), fob),
  };
}

/** Frente a la compra local (IM-41, IM-P11): referencia sin IGV − costo importado, y su %. */
export function frenteACompraLocal(datos: { costoUnitario: string; referencia: string }): {
  ahorro: string;
  porcentaje: string;
} {
  const referencia = monto(datos.referencia);
  const ahorro = restar(referencia, monto(datos.costoUnitario));
  return { ahorro: aTexto(ahorro), porcentaje: porcentaje(ahorro, referencia) };
}

/** Margen al precio de lista (IM-42): lista sin IGV (2 decimales) − costo, por unidad y en %. */
export function margenAlPrecioDeLista(datos: {
  costoUnitario: string;
  precioListaConIgv: string;
}): {
  precioSinIgv: string;
  margen: string;
  porcentaje: string;
} {
  const sinIgv = redondear(dividir(monto(datos.precioListaConIgv), UNO_MAS_IGV));
  const margen = restar(sinIgv, monto(datos.costoUnitario));
  return {
    precioSinIgv: aTexto(sinIgv),
    margen: aTexto(margen),
    porcentaje: porcentaje(margen, sinIgv),
  };
}

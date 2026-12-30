// Garantía (docs/modulos/garantias.md, secciones 5 a 9; aprobada 2026-12-19): plazo por marca y
// producto, apertura del caso (con la excepción del admin), POS o caso (GS-P7), estados,
// efecto de cada resolución en stock y dinero, costo de la garantía y lecturas de Análisis.
// Funciones puras, sin base: la persistencia, el kardex y la nota de crédito van en la 10.5c.
import { diaEnLima } from "../acceso";
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { EstadoSerie, OrigenSerie } from "../series/reglas";
import { PLAZO_DEVOLUCION_DIAS } from "../ventas/devolucion";

export const PLAZO_MESES_MIN = 1;
export const PLAZO_MESES_MAX = 60;
/** GS-P11: días en el almacén de garantía sin caso con el proveedor antes de avisar. */
export const DIAS_UNIDAD_OLVIDADA = 60;
/** GS-P12: días que un caso reparado o «no procede» espera al cliente antes de «Sin recoger». */
export const DIAS_SIN_RECOGER = 90;
/** GS-P14: unidades vendidas desde las que la tasa de fallas no lleva el aviso «pocos datos». */
export const UNIDADES_MINIMAS_TASA = 20;

export type EstadoCaso = "recibido" | "en_proveedor" | "respondido" | "cerrado" | "anulado";
export type AccionCaso = "enviar" | "responder" | "cerrar" | "anular";
/** Respuesta del proveedor o del servicio técnico (sección 6.2). */
export type RespuestaProveedor = "reparado" | "reponer" | "no_procede" | "nota_credito_proveedor";
/** Resolución al cliente (sección 6.3). */
export type ResolucionCaso =
  "reparado" | "cambio_misma_unidad" | "cambio_otro_producto" | "nota_credito" | "no_procede";
export type CanalVenta = "tienda" | "whatsapp" | "instagram" | "facebook" | "telefono" | "web";

const DIA_MS = 24 * 60 * 60 * 1000;

function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA_MS);
}

function invalido(codigo: string, mensaje: string): never {
  throw new ErrorDeNegocio(codigo, mensaje);
}

// ─── 5. Plazo ────────────────────────────────────────────────────────────────

/** Sección 10: los plazos van de 1 a 60 meses (o vacíos). */
export function validarPlazoMeses(meses: number | null): void {
  if (meses === null) return;
  if (!Number.isInteger(meses) || meses < PLAZO_MESES_MIN || meses > PLAZO_MESES_MAX) {
    invalido(
      "PLAZO_INVALIDO",
      `El plazo de garantía va de ${String(PLAZO_MESES_MIN)} a ${String(PLAZO_MESES_MAX)} meses.`,
    );
  }
}

/** Sección 5: manda el del producto; si no, el de la marca; sin ninguno, sin garantía comercial. */
export function plazoDeGarantia(p: {
  marcaMeses: number | null;
  productoMeses: number | null;
}): number | null {
  return p.productoMeses ?? p.marcaMeses;
}

/**
 * Sección 5: desde la venta en Lima (caja) o desde el despacho o la entrega (chat y web).
 * Devuelve el día `AAAA-MM-DD`.
 */
export function inicioDeGarantia(v: {
  canal: CanalVenta;
  fechaVenta: Date;
  fechaEntrega: Date | null;
}): string {
  if (v.canal === "tienda") return diaEnLima(v.fechaVenta);
  if (v.fechaEntrega === null) {
    invalido(
      "PEDIDO_SIN_DESPACHAR",
      "El pedido aún no se despacha ni se entrega: su garantía no empieza.",
    );
  }
  return diaEnLima(v.fechaEntrega);
}

/**
 * Sección 5: el mismo día del mes, N meses después, inclusive; si ese mes no tiene ese día, el
 * último día del mes (31/01 + 1 mes = 28/02, o 29 en bisiesto).
 */
export function venceGarantia(desde: string, meses: number): string {
  const [anio, mes, dia] = desde.split("-").map(Number) as [number, number, number];
  const indice = mes - 1 + meses;
  const anioFin = anio + Math.floor(indice / 12);
  const mesFin = indice % 12;
  const ultimo = new Date(Date.UTC(anioFin, mesFin + 1, 0)).getUTCDate();
  return new Date(Date.UTC(anioFin, mesFin, Math.min(dia, ultimo))).toISOString().slice(0, 10);
}

/**
 * Hasta cuándo cubre una unidad. Tras un cambio, la unidad nueva conserva el vencimiento de la
 * original (GS-P8). Nulo: sin garantía comercial.
 */
export function vencimientoDeUnidad(u: {
  desde: string;
  meses: number | null;
  venceDeLaOriginal: string | null;
}): string | null {
  if (u.venceDeLaOriginal !== null) return u.venceDeLaOriginal;
  return u.meses === null ? null : venceGarantia(u.desde, u.meses);
}

/** Sección 5: si el caso llega fuera de la garantía del proveedor (solo informa). */
export function fueraDeGarantiaProveedor(d: {
  desde: string;
  mesesProveedor: number | null;
  ahora: Date;
}): boolean {
  if (d.mesesProveedor === null) return false;
  return diaEnLima(d.ahora) > venceGarantia(d.desde, d.mesesProveedor);
}

// ─── 6.1 POS o caso (GS-P7) ──────────────────────────────────────────────────

/**
 * POS: falla evidente, dentro de los 15 días, sin serie, resuelta en el mostrador. Caso: con
 * serie, fuera de los 15 días o si hay que revisarlo o enviarlo.
 */
export function dondeSeResuelve(d: {
  fechaVenta: Date;
  ahora: Date;
  controlaSerie: boolean;
  hayQueRevisarlo: boolean;
}): "pos" | "caso" {
  if (d.controlaSerie || d.hayQueRevisarlo) return "caso";
  const dias = diasEntre(diaEnLima(d.fechaVenta), diaEnLima(d.ahora));
  return dias > PLAZO_DEVOLUCION_DIAS ? "caso" : "pos";
}

// ─── 6.2 Apertura y estados ──────────────────────────────────────────────────

/**
 * Sección 6.2 y GS-P10: un caso abierto por unidad (`CASO_YA_ABIERTO`); dentro del plazo (hasta
 * las 23:59 en Lima del día que vence) se abre; vencido (`GARANTIA_VENCIDA`) o sin garantía
 * (`GARANTIA_NO_APLICA`), solo por excepción con motivo. El permiso `garantias.excepcion` (admin)
 * lo verifica el servicio.
 */
export function validarAperturaCaso(d: {
  vence: string | null;
  ahora: Date;
  casoAbierto: boolean;
  excepcion: { motivo: string } | null;
}): { porExcepcion: boolean; motivoExcepcion: string | null } {
  if (d.casoAbierto) {
    invalido("CASO_YA_ABIERTO", "Esta unidad ya tiene un caso de garantía abierto.");
  }
  if (d.vence !== null && diaEnLima(d.ahora) <= d.vence) {
    return { porExcepcion: false, motivoExcepcion: null };
  }
  if (d.excepcion !== null) {
    const motivo = d.excepcion.motivo.trim();
    if (motivo === "") invalido("MOTIVO_REQUERIDO", "Indica el motivo de la excepción.");
    return { porExcepcion: true, motivoExcepcion: motivo };
  }
  if (d.vence === null) {
    invalido(
      "GARANTIA_NO_APLICA",
      "El producto no tiene garantía comercial. Dentro de 15 días, usa la devolución por falla del POS.",
    );
  }
  invalido("GARANTIA_VENCIDA", `La garantía venció el ${d.vence}.`);
}

/** Sección 6.2: cantidad de 1 a lo que queda de la línea; con serie, un caso por unidad. */
export function validarCantidadCaso(d: {
  cantidad: number;
  disponible: number;
  controlaSerie: boolean;
}): void {
  if (!Number.isInteger(d.cantidad) || d.cantidad < 1 || (d.controlaSerie && d.cantidad !== 1)) {
    invalido(
      "CANTIDAD_INVALIDA",
      d.controlaSerie
        ? "Con número de serie, cada unidad es un caso."
        : "La cantidad es un entero desde 1.",
    );
  }
  if (d.cantidad > d.disponible) {
    invalido("CANTIDAD_EXCEDE", "La cantidad supera lo vendido en la línea.");
  }
}

const SIGUIENTE: Record<AccionCaso, Partial<Record<EstadoCaso, EstadoCaso>>> = {
  enviar: { recibido: "en_proveedor" },
  responder: { en_proveedor: "respondido" },
  cerrar: { recibido: "cerrado", respondido: "cerrado" },
  anular: { recibido: "anulado" },
};

/** Sección 6.2: recibido → en_proveedor → respondido → cerrado; de recibido, cerrado o anulado. */
export function siguienteEstadoCaso(estado: EstadoCaso, accion: AccionCaso): EstadoCaso {
  const siguiente = SIGUIENTE[accion][estado];
  if (!siguiente) {
    invalido("TRANSICION_INVALIDA", `Un caso ${estado.replace("_", " ")} no se puede ${accion}.`);
  }
  return siguiente;
}

/** Sección 6.2: se cierra con una resolución al cliente. */
export function validarCierreCaso(d: {
  estado: EstadoCaso;
  resolucion: ResolucionCaso | null;
}): void {
  siguienteEstadoCaso(d.estado, "cerrar");
  if (d.resolucion === null) {
    invalido("RESOLUCION_REQUERIDA", "Elige la resolución que se le da al cliente.");
  }
}

/** Sección 6.2: solo en `recibido`, por error de registro, el admin o quien lo creó, con motivo. */
export function validarAnulacionCaso(d: {
  estado: EstadoCaso;
  motivo: string;
  esAdmin: boolean;
  esQuienLoCreo: boolean;
}): void {
  siguienteEstadoCaso(d.estado, "anular");
  if (!d.esAdmin && !d.esQuienLoCreo) {
    invalido("NO_AUTORIZADO", "Solo el admin o quien registró el caso puede anularlo.");
  }
  if (d.motivo.trim() === "") invalido("MOTIVO_REQUERIDO", "Indica el motivo de la anulación.");
}

// ─── 6.3 y 6.4 Efecto en stock, dinero y serie ───────────────────────────────

export interface MovimientoDeCaso {
  tipo:
    | "ingreso_devolucion"
    | "ingreso_garantia"
    | "salida_garantia"
    | "salida_garantia_proveedor"
    | "ingreso_garantia_proveedor";
  /** `tienda`: el almacén de venta del local; `garantia`: su almacén de garantía; `elegido`: el que se elija. */
  almacen: "tienda" | "garantia" | "elegido";
  /** `venta_original`: costo de la línea de venta; `unidad_fallada`: el costo con que entró la fallada. */
  costo: "promedio" | "venta_original" | "unidad_fallada";
}

export interface EfectoDeResolucion {
  kardex: MovimientoDeCaso[];
  /** Nota de crédito con la función de devolución del POS, motivo «falla» y el número del caso. */
  notaCredito: boolean;
  /** Venta nueva pagada con la nota (el cambio de talla del POS). */
  ventaNueva: boolean;
  /** Ninguna resolución emite un comprobante propio (GS-P6: el cambio es una reposición). */
  comprobante: false;
  /** Estado de la serie de la unidad que trajo el cliente. */
  serieDevuelta: EstadoSerie;
  /** Estado de la serie de la unidad que recibe el cliente en un cambio por la misma unidad. */
  serieNueva: EstadoSerie | null;
}

const INGRESO_A_GARANTIA: MovimientoDeCaso = {
  tipo: "ingreso_devolucion",
  almacen: "garantia",
  costo: "venta_original",
};

/** Sección 6.3: qué mueve cada resolución al cliente. */
export function efectoDeResolucion(r: ResolucionCaso): EfectoDeResolucion {
  const sinEfecto: EfectoDeResolucion = {
    kardex: [],
    notaCredito: false,
    ventaNueva: false,
    comprobante: false,
    serieDevuelta: "vendida",
    serieNueva: null,
  };
  switch (r) {
    case "reparado":
    case "no_procede":
      return sinEfecto;
    case "cambio_misma_unidad":
      return {
        ...sinEfecto,
        kardex: [
          { tipo: "salida_garantia", almacen: "tienda", costo: "promedio" },
          { tipo: "ingreso_garantia", almacen: "garantia", costo: "venta_original" },
        ],
        serieDevuelta: "en_garantia",
        serieNueva: "vendida",
      };
    case "cambio_otro_producto":
      // La venta nueva mueve su propia serie, si la tiene.
      return {
        ...sinEfecto,
        kardex: [INGRESO_A_GARANTIA],
        notaCredito: true,
        ventaNueva: true,
        serieDevuelta: "en_garantia",
      };
    case "nota_credito":
      return {
        ...sinEfecto,
        kardex: [INGRESO_A_GARANTIA],
        notaCredito: true,
        serieDevuelta: "en_garantia",
      };
  }
}

export type RespuestaSobreUnidad = "repone" | "nota_credito" | "no_cubre";

/** Sección 6.4: qué pasa con la unidad fallada que está en el almacén de garantía. */
export function efectoSobreUnidadEnGarantia(r: RespuestaSobreUnidad): {
  kardex: MovimientoDeCaso[];
  /** Sale con un ajuste `dañado` aprobado como cualquier ajuste. */
  ajusteDanado: boolean;
  serieFallada: EstadoSerie;
  serieNueva: { estado: EstadoSerie; origen: OrigenSerie } | null;
} {
  const salida: MovimientoDeCaso = {
    tipo: "salida_garantia_proveedor",
    almacen: "garantia",
    costo: "promedio",
  };
  switch (r) {
    case "repone":
      return {
        kardex: [
          salida,
          { tipo: "ingreso_garantia_proveedor", almacen: "elegido", costo: "unidad_fallada" },
        ],
        ajusteDanado: false,
        serieFallada: "devuelta_proveedor",
        serieNueva: { estado: "en_stock", origen: "reposicion_proveedor" },
      };
    case "nota_credito":
      return {
        kardex: [salida],
        ajusteDanado: false,
        serieFallada: "devuelta_proveedor",
        serieNueva: null,
      };
    case "no_cubre":
      return { kardex: [], ajusteDanado: true, serieFallada: "baja", serieNueva: null };
  }
}

// ─── 6.4 y 6.5 Avisos ────────────────────────────────────────────────────────

/** GS-P11: una unidad en el almacén de garantía sin caso con el proveedor a los 60 días. */
export function unidadOlvidada(d: {
  ingreso: Date;
  ahora: Date;
  conCasoEnProveedor: boolean;
}): boolean {
  if (d.conCasoEnProveedor) return false;
  return diasEntre(diaEnLima(d.ingreso), diaEnLima(d.ahora)) >= DIAS_UNIDAD_OLVIDADA;
}

/** GS-P12: caso respondido «reparado» o «no procede» que el cliente no recoge a los 90 días. */
export function sinRecoger(d: {
  estado: EstadoCaso;
  respuesta: RespuestaProveedor | null;
  respondido: Date;
  ahora: Date;
}): boolean {
  if (d.estado !== "respondido") return false;
  if (d.respuesta !== "reparado" && d.respuesta !== "no_procede") return false;
  return diasEntre(diaEnLima(d.respondido), diaEnLima(d.ahora)) >= DIAS_SIN_RECOGER;
}

// ─── 7. Costo de la garantía ─────────────────────────────────────────────────

export type DestinoUnidad =
  | { destino: "con_el_cliente" }
  | { destino: "en_garantia" }
  | { destino: "repuesta" }
  | { destino: "nota_credito_proveedor"; montoNota: string }
  | { destino: "danado" };

/**
 * Sección 7 (una sola definición): costo de unidades = la fallada que salió por `dañado` + lo que
 * no cubre la nota del proveedor (nunca negativo, GS-41); costo de reparación = lo que pagó la empresa.
 * Sin IGV. Mientras la unidad sigue en el almacén de garantía su costo va «en riesgo», aparte.
 * La nota de crédito al cliente no es costo: es una devolución.
 */
export function costoDelCaso(d: {
  /** Costo unitario de la línea de venta original, `numeric(14,6)`. */
  costoUnitario: string;
  cantidad: number;
  unidad: DestinoUnidad;
  reparacion: { monto: string; paga: "empresa" | "proveedor" } | null;
}): { costoUnidades: string; costoReparacion: string; costoTotal: string; enRiesgo: string } {
  const cero = monto("0");
  const fallada = multiplicar(monto(d.costoUnitario), monto(String(d.cantidad)));
  let unidades: Monto = cero;
  let enRiesgo: Monto = cero;
  switch (d.unidad.destino) {
    case "danado":
      unidades = fallada;
      break;
    case "nota_credito_proveedor": {
      const noCubierto = restar(fallada, monto(d.unidad.montoNota));
      unidades = comparar(noCubierto, cero) > 0 ? noCubierto : cero;
      break;
    }
    case "en_garantia":
      enRiesgo = fallada;
      break;
    case "con_el_cliente":
    case "repuesta":
      break;
  }
  const reparacion = d.reparacion?.paga === "empresa" ? monto(d.reparacion.monto) : cero;
  return {
    costoUnidades: aTexto(unidades),
    costoReparacion: aTexto(reparacion),
    costoTotal: aTexto(sumar(unidades, reparacion)),
    enRiesgo: aTexto(enRiesgo),
  };
}

// ─── 9. Análisis ─────────────────────────────────────────────────────────────

export interface CasoParaTasa {
  estado: EstadoCaso;
  resolucion: ResolucionCaso | null;
  respuesta: RespuestaProveedor | null;
}

/**
 * Sección 9: procedente = cerrado como reparado, cambio o nota de crédito, o abierto aún.
 * «No procede» (en la resolución o ya en la respuesta del proveedor) y los anulados no cuentan.
 */
export function esProcedente(c: CasoParaTasa): boolean {
  if (c.estado === "anulado") return false;
  if (c.resolucion === "no_procede" || c.respuesta === "no_procede") return false;
  return c.estado !== "cerrado" || c.resolucion !== null;
}

function porcentaje(parte: Monto, todo: Monto): string {
  return aTexto(dividir(multiplicar(parte, monto("100")), todo), 1);
}

/**
 * Sección 9: casos procedentes ÷ unidades vendidas en el período netas de devoluciones que no
 * fueron por falla, en % con un decimal. Con menos de 20 unidades, «pocos datos» (GS-P14).
 */
export function tasaDeFallas(d: {
  vendidas: number;
  devueltasSinFalla: number;
  casos: readonly CasoParaTasa[];
  /** GS-42: unidades que una devolución por falla del POS mandó al almacén de garantía. */
  fallasSinCaso?: number;
}): { unidades: number; procedentes: number; tasa: string | null; pocosDatos: boolean } {
  const unidades = d.vendidas - d.devueltasSinFalla;
  const procedentes = d.casos.filter(esProcedente).length + (d.fallasSinCaso ?? 0);
  return {
    unidades,
    procedentes,
    tasa: unidades > 0 ? porcentaje(monto(String(procedentes)), monto(String(unidades))) : null,
    pocosDatos: unidades < UNIDADES_MINIMAS_TASA,
  };
}

/** Sección 9: «poca madurez» si desde el fin del período aún no pasa la mitad del plazo. */
export function pocaMadurez(d: {
  finPeriodo: string;
  hoy: Date;
  mesesGarantia: number | null;
}): boolean {
  if (d.mesesGarantia === null) return false;
  const plazo = diasEntre(d.finPeriodo, venceGarantia(d.finPeriodo, d.mesesGarantia));
  return diasEntre(d.finPeriodo, diaEnLima(d.hoy)) * 2 < plazo;
}

/** Sección 9: días de calendario en Lima de `recibido` a `cerrado`. */
export function diasDeResolucion(recibido: Date, cerrado: Date): number {
  return diasEntre(diaEnLima(recibido), diaEnLima(cerrado));
}

/** Sección 9: mediana (un decimal) y el día en que se resolvió el 90 % de los casos. */
export function tiemposDeResolucion(dias: readonly number[]): {
  casos: number;
  mediana: string | null;
  p90: number | null;
} {
  const n = dias.length;
  if (n === 0) return { casos: 0, mediana: null, p90: null };
  const orden = [...dias].sort((a, b) => a - b);
  const medio = Math.floor(n / 2);
  const mediana =
    n % 2 === 1 ? (orden[medio] ?? 0) : ((orden[medio - 1] ?? 0) + (orden[medio] ?? 0)) / 2;
  return { casos: n, mediana: mediana.toFixed(1), p90: orden[Math.ceil(0.9 * n) - 1] ?? null };
}

/** Sección 9: costo de las garantías como % de la venta sin IGV, con un decimal. */
export function costoSobreVenta(costo: string, ventaSinIgv: string): string | null {
  const venta = monto(ventaSinIgv);
  if (comparar(venta, monto("0")) <= 0) return null;
  return porcentaje(monto(costo), venta);
}

/**
 * Sección 9 «Para decidir»: marcas o modelos cuya tasa supera el doble de la tasa promedio de su
 * categoría (procedentes ÷ unidades de toda la categoría).
 */
export function marcasARevisar(
  filas: readonly { clave: string; categoria: string; unidades: number; procedentes: number }[],
): { clave: string; categoria: string; tasa: string; promedioCategoria: string }[] {
  const porCategoria = new Map<string, { unidades: number; procedentes: number }>();
  for (const f of filas) {
    const c = porCategoria.get(f.categoria) ?? { unidades: 0, procedentes: 0 };
    porCategoria.set(f.categoria, {
      unidades: c.unidades + f.unidades,
      procedentes: c.procedentes + f.procedentes,
    });
  }
  const resultado: { clave: string; categoria: string; tasa: string; promedioCategoria: string }[] =
    [];
  for (const f of filas) {
    const c = porCategoria.get(f.categoria);
    if (!c || c.unidades === 0 || f.unidades === 0) continue;
    // f.procedentes / f.unidades > 2 × c.procedentes / c.unidades, sin dividir.
    const izquierda = multiplicar(monto(String(f.procedentes)), monto(String(c.unidades)));
    const derecha = multiplicar(monto(String(2 * c.procedentes)), monto(String(f.unidades)));
    if (comparar(izquierda, derecha) > 0) {
      resultado.push({
        clave: f.clave,
        categoria: f.categoria,
        tasa: porcentaje(monto(String(f.procedentes)), monto(String(f.unidades))),
        promedioCategoria: porcentaje(monto(String(c.procedentes)), monto(String(c.unidades))),
      });
    }
  }
  return resultado;
}

// ─── 11.3 Datos personales ───────────────────────────────────────────────────

/**
 * Sección 11.3: operaciones, compras y la hoja al proveedor ven el caso sin nombre ni teléfono del
 * cliente. Quién los ve lo decide el permiso en el servidor (10.5c).
 */
export function sinDatosDelCliente<
  T extends { clienteNombre: string | null; clienteTelefono: string | null },
>(caso: T): T {
  return { ...caso, clienteNombre: null, clienteTelefono: null };
}

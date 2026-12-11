// Reglas puras del envío (docs/modulos/envios.md, aprobada el 2026-12-11).
// Sin base de datos ni HTTP: el servicio arma el tarifario y llama aquí.
import {
  DEPARTAMENTOS,
  DESTINO_LIMA_PROVINCIAS,
  DISTRITOS_LIMA_CALLAO,
  NOMBRE_LIMA_PROVINCIAS,
  PROVINCIAS_LIMA,
} from "@aspire/contratos";
import { diaEnLima } from "../acceso/vigencia";
import { aTexto, comparar, monto, multiplicar, piso } from "../dinero";
import { ErrorDeNegocio } from "../errores";

export const TIPOS_ZONA_ENVIO = ["lima_callao", "provincias"] as const;
export type TipoZonaEnvio = (typeof TIPOS_ZONA_ENVIO)[number];

export const MOTIVOS_COSTO_ENVIO = ["tarifa", "monto", "cupon", "recojo"] as const;
export type MotivoCostoEnvio = (typeof MOTIVOS_COSTO_ENVIO)[number];

export const PLAZO_MAXIMO_DIAS = 30;

export interface TarifaEnvio {
  /** Con IGV, múltiplo de S/ 0.10. */
  tarifa: string;
  /** Nulo = la zona no tiene envío gratis. */
  envioGratisDesde: string | null;
  diasMin: number;
  diasMax: number;
  vigenteDesde: Date;
  /** Excluido. Nulo = vigente. */
  vigenteHasta: Date | null;
}

export interface ZonaEnvio {
  id: string;
  nombre: string;
  tipo: TipoZonaEnvio;
  activa: boolean;
  /** Códigos de destino: distrito (6 dígitos), departamento (2) o `LIMA_PROV`. */
  destinos: readonly string[];
  tarifas: readonly TarifaEnvio[];
}

export type EntradaCotizacionEnvio =
  | {
      entrega: "despacho";
      /** Ubigeo del distrito de entrega (6 dígitos). */
      ubigeo: string;
      destino?: undefined;
      /** Total de productos con IGV, ya con el cupón y sin el envío. */
      totalProductos: string;
      cuponEnvioGratis?: boolean;
      ahora: Date;
    }
  | {
      entrega: "despacho";
      /**
       * Código de destino del tarifario, cuando no hay ubigeo de distrito (el pedido por chat,
       * que guarda el distrito como texto y lo busca con `destinoPorNombre`).
       */
      destino: string;
      ubigeo?: undefined;
      totalProductos: string;
      cuponEnvioGratis?: boolean;
      ahora: Date;
    }
  | { entrega: "recojo"; totalProductos: string; cuponEnvioGratis?: boolean; ahora: Date };

export interface CotizacionEnvio {
  /** Lo que costaría el envío sin nada gratis. */
  bruto: string;
  descuento: string;
  /** Lo que paga la clienta. */
  costo: string;
  motivo: MotivoCostoEnvio;
  zona: { id: string; nombre: string } | null;
  plazo: { diasMin: number; diasMax: number; texto: string } | null;
  /** Si el cupón de envío gratis se usó (si no, no gasta uso; cupones.md P7). */
  cuponAplicado: boolean;
}

const CERO = "0.00";

function destinoInvalido(): never {
  throw new ErrorDeNegocio("ENVIO_DESTINO_INVALIDO", "Revisa el distrito de entrega");
}

const esLimaCallao = (codigo: string): boolean => Object.hasOwn(DISTRITOS_LIMA_CALLAO, codigo);
const esDepartamento = (codigo: string): boolean => Object.hasOwn(DEPARTAMENTOS, codigo);

/** El código de destino del tarifario para un ubigeo de distrito (sección 3, regla 1). */
export function destinoDeUbigeo(ubigeo: string): string {
  if (!/^\d{6}$/.test(ubigeo)) destinoInvalido();
  const provincia = ubigeo.slice(0, 4);
  const departamento = ubigeo.slice(0, 2);
  if (provincia === "1501" || provincia === "0701") {
    if (!esLimaCallao(ubigeo)) destinoInvalido();
    return ubigeo;
  }
  if (departamento === "15") {
    if (!Object.hasOwn(PROVINCIAS_LIMA, provincia)) destinoInvalido();
    return DESTINO_LIMA_PROVINCIAS;
  }
  if (departamento === "07" || !esDepartamento(departamento)) destinoInvalido();
  return departamento;
}

/** Un código de destino del tarifario: distrito de Lima o Callao, departamento o `LIMA_PROV`. */
function destinoValido(codigo: string): string {
  const esProvincia =
    codigo === DESTINO_LIMA_PROVINCIAS ||
    (esDepartamento(codigo) && codigo !== "15" && codigo !== "07");
  if (!esLimaCallao(codigo) && !esProvincia) destinoInvalido();
  return codigo;
}

export interface DestinoEnvio {
  codigo: string;
  nombre: string;
}

const porNombre = (a: DestinoEnvio, b: DestinoEnvio) => a.nombre.localeCompare(b.nombre, "es-PE");

/**
 * Los destinos que puede agrupar una zona: distritos de Lima y Callao (`lima_callao`), o
 * departamentos sin Lima ni Callao más «Lima provincias» (`provincias`). Por nombre.
 */
export function destinosDeTipo(tipo: TipoZonaEnvio): DestinoEnvio[] {
  if (tipo === "lima_callao") {
    return Object.entries(DISTRITOS_LIMA_CALLAO)
      .map(([codigo, nombre]) => ({ codigo, nombre }))
      .sort(porNombre);
  }
  return [
    { codigo: DESTINO_LIMA_PROVINCIAS, nombre: NOMBRE_LIMA_PROVINCIAS },
    ...Object.entries(DEPARTAMENTOS)
      .filter(([codigo]) => codigo !== "15" && codigo !== "07")
      .map(([codigo, nombre]) => ({ codigo, nombre })),
  ].sort(porNombre);
}

/** Sin mayúsculas, tildes ni espacios de más: «JESUS  maría» = «Jesús María». */
const normalizarLugar = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-PE")
    .replace(/\s+/g, " ")
    .trim();

/** Nombres que se escriben distinto del INEI en el chat. */
const OTROS_NOMBRES: Record<string, string> = {
  surco: "150140",
  "cercado de lima": "150101",
  cercado: "150101",
  magdalena: "150120",
  smp: "150135",
  sjl: "150132",
  sjm: "150133",
  vmt: "150143",
  ves: "150142",
};

let indiceNombres: Map<string, string> | null = null;

/**
 * El destino del tarifario para un lugar escrito a mano (el distrito del pedido por chat):
 * un distrito de Lima o Callao, una provincia de Lima fuera de Lima Metropolitana
 * («Huaral» → «Lima provincias») o un departamento. `null` si no se reconoce: la vendedora
 * escribe el envío a mano, como antes (E2).
 */
export function destinoPorNombre(lugar: string): string | null {
  if (!indiceNombres) {
    const indice = new Map<string, string>();
    for (const [codigo, nombre] of Object.entries(DEPARTAMENTOS)) {
      if (codigo !== "15" && codigo !== "07") indice.set(normalizarLugar(nombre), codigo);
    }
    for (const nombre of Object.values(PROVINCIAS_LIMA)) {
      indice.set(normalizarLugar(nombre), DESTINO_LIMA_PROVINCIAS);
    }
    indice.set(normalizarLugar(NOMBRE_LIMA_PROVINCIAS), DESTINO_LIMA_PROVINCIAS);
    // Los distritos van al final: «Lima» y «Callao» son el distrito, no el departamento.
    for (const [codigo, nombre] of Object.entries(DISTRITOS_LIMA_CALLAO)) {
      indice.set(normalizarLugar(nombre), codigo);
    }
    for (const [nombre, codigo] of Object.entries(OTROS_NOMBRES)) indice.set(nombre, codigo);
    indiceNombres = indice;
  }
  return indiceNombres.get(normalizarLugar(lugar)) ?? null;
}

/** Nombre para mostrar de un código de destino. */
export function nombreDeDestino(codigo: string): string {
  if (codigo === DESTINO_LIMA_PROVINCIAS) return NOMBRE_LIMA_PROVINCIAS;
  if (esLimaCallao(codigo))
    return DISTRITOS_LIMA_CALLAO[codigo as keyof typeof DISTRITOS_LIMA_CALLAO];
  if (esDepartamento(codigo)) return DEPARTAMENTOS[codigo as keyof typeof DEPARTAMENTOS];
  return codigo;
}

export function textoPlazo(diasMin: number, diasMax: number): string {
  if (diasMin === diasMax) return diasMin === 1 ? "1 día hábil" : `${diasMin} días hábiles`;
  return `${diasMin} a ${diasMax} días hábiles`;
}

/** La tarifa vigente en `ahora`: `vigenteDesde` incluido, `vigenteHasta` excluido. */
export function tarifaVigente(tarifas: readonly TarifaEnvio[], ahora: Date): TarifaEnvio | null {
  const t = ahora.getTime();
  return (
    tarifas.find(
      (x) =>
        x.vigenteDesde.getTime() <= t && (x.vigenteHasta === null || t < x.vigenteHasta.getTime()),
    ) ?? null
  );
}

export function cotizarEnvio(
  entrada: EntradaCotizacionEnvio,
  zonas: readonly ZonaEnvio[],
): CotizacionEnvio {
  if (entrada.entrega === "recojo") {
    if (entrada.cuponEnvioGratis) {
      throw new ErrorDeNegocio(
        "CUPON_SIN_ENVIO",
        "Este cupón es de envío gratis y tu pedido no tiene envío",
      );
    }
    return {
      bruto: CERO,
      descuento: CERO,
      costo: CERO,
      motivo: "recojo",
      zona: null,
      plazo: null,
      cuponAplicado: false,
    };
  }

  const destino =
    entrada.ubigeo !== undefined ? destinoDeUbigeo(entrada.ubigeo) : destinoValido(entrada.destino);
  const zona = zonas.find((z) => z.activa && z.destinos.includes(destino));
  const tarifa = zona ? tarifaVigente(zona.tarifas, entrada.ahora) : null;
  if (!zona || !tarifa) {
    throw new ErrorDeNegocio(
      "ENVIO_SIN_COBERTURA",
      `Por ahora no hacemos envíos a ${nombreDeDestino(destino)}`,
    );
  }

  const bruto = aTexto(monto(tarifa.tarifa));
  const base = {
    bruto,
    zona: { id: zona.id, nombre: zona.nombre },
    plazo: {
      diasMin: tarifa.diasMin,
      diasMax: tarifa.diasMax,
      texto: textoPlazo(tarifa.diasMin, tarifa.diasMax),
    },
  };
  const gratisPorMonto =
    tarifa.envioGratisDesde !== null &&
    comparar(monto(entrada.totalProductos), monto(tarifa.envioGratisDesde)) >= 0;
  if (gratisPorMonto) {
    return { ...base, descuento: bruto, costo: CERO, motivo: "monto", cuponAplicado: false };
  }
  if (entrada.cuponEnvioGratis) {
    return { ...base, descuento: bruto, costo: CERO, motivo: "cupon", cuponAplicado: true };
  }
  return { ...base, descuento: CERO, costo: bruto, motivo: "tarifa", cuponAplicado: false };
}

export interface DatosTarifa {
  tarifa: string;
  envioGratisDesde: string | null;
  diasMin: number;
  diasMax: number;
}

export function validarTarifa(t: DatosTarifa): void {
  const tarifa = monto(t.tarifa);
  const decimos = multiplicar(tarifa, monto("10"));
  if (comparar(tarifa, monto(CERO)) < 0 || comparar(decimos, piso(decimos)) !== 0) {
    throw new ErrorDeNegocio("ENVIO_TARIFA_INVALIDA", "La tarifa debe ser múltiplo de S/ 0.10");
  }
  if (t.envioGratisDesde !== null && comparar(monto(t.envioGratisDesde), monto(CERO)) <= 0) {
    throw new ErrorDeNegocio(
      "ENVIO_TARIFA_INVALIDA",
      "El monto para el envío gratis debe ser mayor que cero",
    );
  }
  const enteros = Number.isInteger(t.diasMin) && Number.isInteger(t.diasMax);
  if (!enteros || t.diasMin < 1 || t.diasMin > t.diasMax || t.diasMax > PLAZO_MAXIMO_DIAS) {
    throw new ErrorDeNegocio(
      "ENVIO_PLAZO_INVALIDO",
      `El plazo va de 1 a ${PLAZO_MAXIMO_DIAS} días hábiles y el mínimo no puede superar al máximo`,
    );
  }
}

/** Un distrito de Lima o Callao va en una zona `lima_callao`; un departamento o `LIMA_PROV`, en `provincias`. */
export function validarDestinoEnZona(tipo: TipoZonaEnvio, codigo: string): void {
  const limaCallao = esLimaCallao(codigo);
  const provincia =
    codigo === DESTINO_LIMA_PROVINCIAS ||
    (esDepartamento(codigo) && codigo !== "15" && codigo !== "07");
  if (!limaCallao && !provincia && !esDepartamento(codigo)) destinoInvalido();
  if ((tipo === "lima_callao" && !limaCallao) || (tipo === "provincias" && !provincia)) {
    throw new ErrorDeNegocio(
      "ENVIO_DESTINO_TIPO",
      tipo === "lima_callao"
        ? "Esta zona agrupa distritos de Lima y Callao"
        : "Esta zona agrupa departamentos y Lima provincias (Lima y Callao van por distrito)",
    );
  }
}

/** Un destino está como máximo en una zona: para cambiarlo de zona se mueve. */
export function validarAgregarDestino(
  codigo: string,
  zonaId: string,
  asignados: ReadonlyMap<string, { zonaId: string; zonaNombre: string }>,
): void {
  const actual = asignados.get(codigo);
  if (actual && actual.zonaId !== zonaId) {
    throw new ErrorDeNegocio(
      "ENVIO_DESTINO_EN_OTRA_ZONA",
      `${nombreDeDestino(codigo)} ya está en ${actual.zonaNombre}`,
    );
  }
}

const normalizarNombre = (n: string) => n.trim().toLocaleLowerCase("es-PE");

export function validarNombreZona(
  nombre: string,
  existentes: readonly { id: string; nombre: string }[],
  id?: string,
): string {
  const limpio = nombre.trim();
  if (limpio === "") {
    throw new ErrorDeNegocio("ENVIO_ZONA_INVALIDA", "Escribe el nombre de la zona");
  }
  const repetida = existentes.find(
    (z) => z.id !== id && normalizarNombre(z.nombre) === normalizarNombre(limpio),
  );
  if (repetida) {
    throw new ErrorDeNegocio("ENVIO_ZONA_REPETIDA", `Ya existe la zona «${repetida.nombre}»`);
  }
  return limpio;
}

export const DIAS_RECOJO = 7;
export const DIA_RECORDATORIO_RECOJO = 5;

/** Inicio (00:00 de Lima) del día que está `dias` después del día de `fecha` en Lima. */
function inicioDiaLima(fecha: Date, dias: number): Date {
  const [a, m, d] = diaEnLima(fecha).split("-").map(Number) as [number, number, number];
  const dia = new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
  return new Date(`${dia}T00:00:00-05:00`);
}

/**
 * Recojo de un pedido web pagado (sección 3, regla 8): el día 1 es el siguiente al pago,
 * el día 5 se recuerda una vez y al terminar el día 7 vence.
 */
export function estadoRecojo(
  pagadoEn: Date,
  ahora: Date,
  yaRecordado: boolean,
): "vigente" | "recordar" | "vencido" {
  const t = ahora.getTime();
  if (t >= inicioDiaLima(pagadoEn, DIAS_RECOJO + 1).getTime()) return "vencido";
  if (!yaRecordado && t >= inicioDiaLima(pagadoEn, DIA_RECORDATORIO_RECOJO).getTime()) {
    return "recordar";
  }
  return "vigente";
}

// CRM: ficha comercial, segmentos y lista para contactar (docs/modulos/crm.md, secciones 3 y 4;
// aprobada por Andrés el 2026-12-15). Una sola definición (ADR 0018): las pantallas, el Excel y
// la caja usan estas funciones. Puras: las consultas viven en el servicio.
import { diasCalendarioLima } from "../analisis/reportes";
import { aTexto, comparar, dividir, monto, restar, sumar, type Monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";

// ------------------------------------------------------------------------------ Tipos

export const SEGMENTOS_CRM = ["nuevo", "dormido", "en_riesgo", "frecuente", "ocasional"] as const;
export type SegmentoCrm = (typeof SEGMENTOS_CRM)[number];
/** Además de los cinco segmentos, una ficha activa sin ninguna compra (regla 12, tabla). */
export type SegmentoFicha = SegmentoCrm | "sin_compras";

export const RESULTADOS_CONTACTO = [
  "escrito",
  "respondio",
  "no_interesa",
  "numero_equivocado",
  "no_contactar",
] as const;
export type ResultadoContacto = (typeof RESULTADOS_CONTACTO)[number];

export const MAX_NOTA_CONTACTO = 300;

/** Plantillas del mensaje de WhatsApp por segmento (regla 23). `{nombre}` y `{tienda}`. */
export interface PlantillasCrm {
  en_riesgo: string;
  dormido: string;
  nuevo: string;
  /** Frecuente y ocasional. */
  general: string;
}

export interface ParametrosCrm {
  nuevoDias: number;
  dormidoMinCompras: number;
  dormidoDias: number;
  riesgoDesdeDias: number;
  riesgoMinCompras: number;
  frecuenteMinCompras: number;
  ventanaDias: number;
  contactoPausaDias: number;
  plantillas: PlantillasCrm;
}

export const PARAMETROS_CRM_POR_DEFECTO: ParametrosCrm = {
  nuevoDias: 60,
  dormidoMinCompras: 2,
  dormidoDias: 180,
  riesgoDesdeDias: 90,
  riesgoMinCompras: 3,
  frecuenteMinCompras: 3,
  ventanaDias: 365,
  contactoPausaDias: 30,
  plantillas: {
    en_riesgo:
      "Hola {nombre}, te saludamos de Aspire. Hace tiempo no te vemos por la tienda de {tienda} y tenemos novedades en lo que sueles llevar. ¿Te mandamos fotos?",
    dormido:
      "Hola {nombre}, te saludamos de Aspire. Te extrañamos: ¿quieres que te enviemos lo nuevo de la temporada?",
    nuevo:
      "Hola {nombre}, gracias por tu primera compra en Aspire. ¿Todo bien con tu pedido? Cualquier duda, escríbenos por aquí.",
    general:
      "Hola {nombre}, te saludamos de Aspire. Llegó mercadería nueva y pensamos en ti. ¿Te mandamos fotos?",
  },
};

/** Una venta del cliente tal como la lee el servicio (regla 1). Montos con IGV, en texto. */
export interface VentaCliente {
  ventaId: string;
  fecha: Date;
  canal: string;
  localId: string;
  total: string;
  /** Suma de sus notas de crédito. */
  devuelto: string;
  anulada: boolean;
}

/** Una compra válida (reglas 1 a 4), con su monto neto. */
export interface CompraCrm {
  ventaId: string;
  fecha: Date;
  canal: string;
  localId: string;
  neto: string;
}

// -------------------------------------------------------------------- Compras (1 a 4)

/** Reglas 1 a 4: sin anuladas ni devueltas por completo; ordenadas de la más antigua a la más reciente. */
export function comprasDelCliente(ventas: readonly VentaCliente[]): CompraCrm[] {
  const compras: CompraCrm[] = [];
  for (const v of ventas) {
    if (v.anulada) continue;
    const neto = restar(monto(v.total), monto(v.devuelto));
    if (comparar(neto, monto("0")) <= 0) continue;
    compras.push({
      ventaId: v.ventaId,
      fecha: v.fecha,
      canal: v.canal,
      localId: v.localId,
      neto: aTexto(neto),
    });
  }
  return compras.sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
}

// ------------------------------------------------------------- Indicadores (5 a 10)

export interface IndicadoresCliente {
  numeroCompras: number;
  totalComprado: string;
  ticketPromedio: string | null;
  primeraCompra: Date | null;
  ultimaCompra: Date | null;
  diasDesdeUltima: number | null;
  canalPrincipal: string | null;
  localPrincipal: string | null;
}

/** El valor con más compras; en empate, el de la compra más reciente (reglas 9 y 10). */
function principal(compras: readonly CompraCrm[], clave: (c: CompraCrm) => string): string | null {
  const cuenta = new Map<string, { n: number; ultima: number }>();
  for (const c of compras) {
    const k = clave(c);
    const actual = cuenta.get(k) ?? { n: 0, ultima: 0 };
    cuenta.set(k, { n: actual.n + 1, ultima: Math.max(actual.ultima, c.fecha.getTime()) });
  }
  let mejor: string | null = null;
  let mejorDato = { n: 0, ultima: 0 };
  for (const [k, d] of cuenta) {
    if (d.n > mejorDato.n || (d.n === mejorDato.n && d.ultima > mejorDato.ultima)) {
      mejor = k;
      mejorDato = d;
    }
  }
  return mejor;
}

export function indicadoresCliente(compras: readonly CompraCrm[], corte: Date): IndicadoresCliente {
  const total: Monto = compras.reduce((s, c) => sumar(s, monto(c.neto)), monto("0"));
  const primera = compras[0] ?? null;
  const ultima = compras.at(-1) ?? null;
  return {
    numeroCompras: compras.length,
    totalComprado: aTexto(total),
    ticketPromedio:
      compras.length === 0 ? null : aTexto(dividir(total, monto(String(compras.length)))),
    primeraCompra: primera?.fecha ?? null,
    ultimaCompra: ultima?.fecha ?? null,
    diasDesdeUltima: ultima === null ? null : diasCalendarioLima(ultima.fecha, corte),
    canalPrincipal: principal(compras, (c) => c.canal),
    localPrincipal: principal(compras, (c) => c.localId),
  };
}

// --------------------------------------------------------- Lo que suele comprar (11)

export const DIAS_HABITOS = 730;
const TOPE_HABITOS = 3;

export interface LineaHabito {
  fecha: Date;
  categoria: string | null;
  marca: string | null;
  talla: string | null;
  /** Vendidas menos devueltas. */
  unidadesNetas: number;
  esServicio: boolean;
}

export interface HabitosCliente {
  categorias: string[];
  marcas: string[];
  tallas: string[];
}

function top(lineas: readonly LineaHabito[], clave: (l: LineaHabito) => string | null): string[] {
  const suma = new Map<string, { u: number; ultima: number }>();
  for (const l of lineas) {
    const k = clave(l);
    if (k === null) continue;
    const a = suma.get(k) ?? { u: 0, ultima: 0 };
    suma.set(k, { u: a.u + l.unidadesNetas, ultima: Math.max(a.ultima, l.fecha.getTime()) });
  }
  return [...suma.entries()]
    .filter(([, d]) => d.u > 0)
    .sort(([, a], [, b]) => b.u - a.u || b.ultima - a.ultima)
    .slice(0, TOPE_HABITOS)
    .map(([k]) => k);
}

/** Regla 11: las 3 categorías, marcas y tallas con más unidades netas en 24 meses. */
export function loQueSueleComprar(lineas: readonly LineaHabito[], corte: Date): HabitosCliente {
  const vigentes = lineas.filter(
    (l) => !l.esServicio && diasCalendarioLima(l.fecha, corte) <= DIAS_HABITOS,
  );
  return {
    categorias: top(vigentes, (l) => l.categoria),
    marcas: top(vigentes, (l) => l.marca),
    tallas: top(vigentes, (l) => l.talla),
  };
}

// ---------------------------------------------------------------- Segmentos (12 a 18)

/**
 * Regla 12: el primer segmento que se cumple, en el orden nuevo, dormido, en riesgo, frecuente,
 * ocasional. `null` si la ficha está desactivada (regla 15).
 */
export function segmentoCliente(
  compras: readonly CompraCrm[],
  corte: Date,
  p: ParametrosCrm,
  activo: boolean,
): SegmentoFicha | null {
  if (!activo) return null;
  const primera = compras[0];
  const ultima = compras.at(-1);
  if (primera === undefined || ultima === undefined) return "sin_compras";
  const dias = (f: Date) => diasCalendarioLima(f, corte);
  const desdeUltima = dias(ultima.fecha);

  if (dias(primera.fecha) < p.nuevoDias) return "nuevo";
  if (compras.length >= p.dormidoMinCompras && desdeUltima > p.dormidoDias) return "dormido";
  if (desdeUltima >= p.riesgoDesdeDias && desdeUltima <= p.dormidoDias) {
    const seguidas = compras.filter(
      (c) => diasCalendarioLima(c.fecha, ultima.fecha) <= p.ventanaDias,
    ).length;
    if (seguidas >= p.riesgoMinCompras) return "en_riesgo";
  }
  const enVentana = compras.filter((c) => dias(c.fecha) <= p.ventanaDias).length;
  if (enVentana >= p.frecuenteMinCompras && desdeUltima < p.riesgoDesdeDias) return "frecuente";
  return "ocasional";
}

/** Regla 17: el juego vigente a la fecha de corte (el de `vigenteDesde` más reciente que no la pasa). */
export function parametrosVigentes(
  historial: readonly (ParametrosCrm & { vigenteDesde: Date })[],
  corte: Date,
): ParametrosCrm {
  let vigente: (ParametrosCrm & { vigenteDesde: Date }) | null = null;
  for (const h of historial) {
    if (h.vigenteDesde.getTime() > corte.getTime()) continue;
    if (vigente === null || h.vigenteDesde.getTime() > vigente.vigenteDesde.getTime()) vigente = h;
  }
  if (vigente === null) return PARAMETROS_CRM_POR_DEFECTO;
  return {
    nuevoDias: vigente.nuevoDias,
    dormidoMinCompras: vigente.dormidoMinCompras,
    dormidoDias: vigente.dormidoDias,
    riesgoDesdeDias: vigente.riesgoDesdeDias,
    riesgoMinCompras: vigente.riesgoMinCompras,
    frecuenteMinCompras: vigente.frecuenteMinCompras,
    ventanaDias: vigente.ventanaDias,
    contactoPausaDias: vigente.contactoPausaDias,
    plantillas: vigente.plantillas,
  };
}

function parametroInvalido(mensaje: string): never {
  throw new ErrorDeNegocio("CRM_PARAMETROS_INVALIDOS", mensaje);
}

/** Regla 18. */
export function validarParametrosCrm(p: ParametrosCrm): void {
  const enteros: [string, number][] = [
    ["Días de cliente nuevo", p.nuevoDias],
    ["Compras mínimas de dormido", p.dormidoMinCompras],
    ["Días de dormido", p.dormidoDias],
    ["Días desde los que está en riesgo", p.riesgoDesdeDias],
    ["Compras mínimas de en riesgo", p.riesgoMinCompras],
    ["Compras mínimas de frecuente", p.frecuenteMinCompras],
    ["Ventana de días", p.ventanaDias],
    ["Días de pausa entre contactos", p.contactoPausaDias],
  ];
  for (const [nombre, valor] of enteros) {
    if (!Number.isInteger(valor) || valor <= 0) {
      parametroInvalido(`${nombre}: debe ser un número entero mayor que cero.`);
    }
  }
  if (!(p.nuevoDias < p.riesgoDesdeDias && p.riesgoDesdeDias < p.dormidoDias)) {
    parametroInvalido("Los días deben ir en orden: nuevo < en riesgo < dormido.");
  }
  if (p.dormidoDias > p.ventanaDias) {
    parametroInvalido("Los días de dormido no pueden pasar la ventana.");
  }
  if (p.riesgoMinCompras < 2 || p.frecuenteMinCompras < 2) {
    parametroInvalido("En riesgo y frecuente piden al menos 2 compras.");
  }
  const textos: string[] = [
    p.plantillas.en_riesgo,
    p.plantillas.dormido,
    p.plantillas.nuevo,
    p.plantillas.general,
  ];
  for (const texto of textos) {
    if (texto.trim() === "" || texto.length > 1000) {
      parametroInvalido("Cada plantilla debe tener texto (máximo 1 000 caracteres).");
    }
  }
}

// ------------------------------------------------------- Lista para contactar (19 a 27)

/** Regla 22: número para wa.me, o `null` si no es un celular peruano. */
export function telefonoWhatsapp(telefono: string | null): string | null {
  if (telefono === null) return null;
  const digitos = telefono.replace(/[\s\-()+]/g, "");
  if (/^9\d{8}$/.test(digitos)) return `51${digitos}`;
  if (/^519\d{8}$/.test(digitos)) return digitos;
  return null;
}

/** «ROSA MARIA» → «Rosa». */
function primerNombre(nombre: string): string {
  const primero = nombre.trim().split(/\s+/)[0] ?? "";
  return primero.charAt(0).toLocaleUpperCase("es-PE") + primero.slice(1).toLocaleLowerCase("es-PE");
}

/** Regla 23: el texto de la plantilla del segmento. */
export function mensajeWhatsapp(
  plantillas: PlantillasCrm,
  segmento: SegmentoFicha,
  datos: { nombre: string; tienda: string },
): string {
  const plantilla =
    segmento === "en_riesgo" || segmento === "dormido" || segmento === "nuevo"
      ? plantillas[segmento]
      : plantillas.general;
  return plantilla
    .replaceAll("{nombre}", primerNombre(datos.nombre))
    .replaceAll("{tienda}", datos.tienda);
}

/** Regla 23. No se guarda ni se registra en logs: lleva el teléfono. */
export function enlaceWhatsapp(telefono: string | null, texto: string): string | null {
  const numero = telefonoWhatsapp(telefono);
  if (numero === null) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/** Regla 20: contactado hace menos de `pausaDias` días. */
export function enPausaDeContacto(
  ultimoContacto: Date | null,
  corte: Date,
  pausaDias: number,
): boolean {
  if (ultimoContacto === null) return false;
  return diasCalendarioLima(ultimoContacto, corte) < pausaDias;
}

const ORDEN_CONTACTO: Record<SegmentoFicha, number> = {
  en_riesgo: 0,
  dormido: 1,
  nuevo: 2,
  frecuente: 3,
  ocasional: 4,
  sin_compras: 5,
};

/** Regla 21: por segmento y, dentro de cada uno, por total comprado de mayor a menor. */
export function ordenarParaContactar<T extends { segmento: SegmentoFicha; totalComprado: string }>(
  filas: readonly T[],
): T[] {
  return [...filas].sort(
    (a, b) =>
      ORDEN_CONTACTO[a.segmento] - ORDEN_CONTACTO[b.segmento] ||
      comparar(monto(b.totalComprado), monto(a.totalComprado)),
  );
}

/** Regla 24: resultado válido y nota de hasta 300 caracteres (vacía = sin nota). */
export function validarResultadoContacto(datos: {
  resultado: ResultadoContacto;
  nota: string | null;
}): { resultado: ResultadoContacto; nota: string | null } {
  if (!RESULTADOS_CONTACTO.includes(datos.resultado)) {
    throw new ErrorDeNegocio("CRM_RESULTADO_INVALIDO", "Elige el resultado del contacto.");
  }
  const nota = datos.nota?.trim() ?? "";
  if (nota.length > MAX_NOTA_CONTACTO) {
    throw new ErrorDeNegocio(
      "CRM_NOTA_LARGA",
      `La nota no puede pasar de ${String(MAX_NOTA_CONTACTO)} caracteres.`,
    );
  }
  return { resultado: datos.resultado, nota: nota === "" ? null : nota };
}

// ------------------------------------------------------------------- Alcance (sección 5)

/**
 * CR-P1: la encargada ve a un cliente si su tienda principal es una de las suyas o si compró en
 * una de ellas en los últimos 365 días. `"todos"` no filtra.
 */
export function clienteEnAlcance(
  compras: readonly CompraCrm[],
  locales: "todos" | readonly string[],
  corte: Date,
): boolean {
  if (locales === "todos") return true;
  const principal = indicadoresCliente(compras, corte).localPrincipal;
  if (principal !== null && locales.includes(principal)) return true;
  return compras.some(
    (c) => locales.includes(c.localId) && diasCalendarioLima(c.fecha, corte) <= 365,
  );
}

/** Regla 16: RUC que empieza en 20 (persona jurídica). */
export function esEmpresa(tipoDocumento: string, numeroDocumento: string): boolean {
  return tipoDocumento === "6" && numeroDocumento.startsWith("20");
}

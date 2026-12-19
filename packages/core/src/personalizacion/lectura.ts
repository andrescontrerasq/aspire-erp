// Análisis → Personalización (docs/modulos/personalizacion.md, sección 9 y 10h): pedidos y
// margen real por mes, días en taller por taller, rehechos, atrasados y no recogidos con su
// dinero. Funciones puras: las consultas viven en `servicio-lectura.ts`.
import { diaEnLima } from "../acceso/vigencia";
import { diasCalendarioLima } from "../analisis/reportes";
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import {
  DIAS_PARA_ABANDONO,
  estaAtrasado,
  pideAvisoPorRecoger,
  saldoPedido,
  type EstadoPersonalizacion,
} from "./reglas";

const CERO = monto("0");
const CIEN = monto("100");

export interface PedidoParaLectura {
  id: string;
  numero: string;
  local: string;
  estado: EstadoPersonalizacion;
  creadoEn: Date;
  /** Día en Lima. */
  fechaPrometida: string;
  /** Con IGV. */
  total: string;
  /** Con IGV. */
  adelanto: string;
  taller: string | null;
  listoEn: Date | null;
  entregadoEn: Date | null;
  cerradoEn: Date | null;
  /** Sin IGV si el taller dio factura (el costo del margen, PZ-P6). */
  costoSublimado: string | null;
  /** La venta final (al entregar): venta sin IGV y sus costos. */
  ventaFinal: { base: string; costoPrendas: string; costoSublimado: string } | null;
  /** Base (sin IGV) de la venta del adelanto. */
  adelantoSinIgv: string;
  /** Costo de las prendas del stock que salieron por abandono (PZ-P7). */
  costoPrendasAbandonadas: string;
}

export interface EventoParaLectura {
  pedidoId: string;
  accion: string;
  fecha: Date;
  motivo: string | null;
}

export interface PeriodoLectura {
  desde: string;
  hasta: string;
  /** `inicio` incluido, `fin` excluido. */
  inicio: Date;
  fin: Date;
}

export interface CifrasPersonalizacion {
  registrados: number;
  entregados: number;
  cancelados: number;
  abandonados: number;
  /** De los entregados, sin IGV: prendas y servicio. */
  ventaNeta: string;
  costoPrendas: string;
  costoSublimado: string;
  margen: string;
  /** Nulo si no hubo venta. */
  margenPct: string | null;
  /** Abandonados: el adelanto (sin IGV) que se quedó como ingreso. */
  adelantoRetenido: string;
  /** Abandonados: el costo de las prendas del stock que salieron con ajuste. */
  prendasPerdidas: string;
}

export interface MesPersonalizacion extends CifrasPersonalizacion {
  /** `AAAA-MM`. */
  mes: string;
}

export interface TallerEnLectura {
  taller: string;
  /** Vueltas del taller (envío o rehacer → recibido) que terminaron en el periodo. */
  vueltas: number;
  /** Días de calendario en Lima, con un decimal; nulo sin vueltas. */
  diasPromedio: string | null;
  diasMaximo: number | null;
  /** Veces que se mandó a rehacer en el periodo. */
  rehechos: number;
  /** Pedidos en el taller ahora, y los días del que lleva más. */
  enTallerAhora: number;
  diasMasLargoAhora: number | null;
  /** Costo del sublimado (para el margen) de los pedidos que volvieron en el periodo. */
  costoSublimado: string;
}

export interface RehechoEnLectura {
  pedidoId: string;
  numero: string;
  local: string;
  taller: string;
  fecha: Date;
  motivo: string | null;
}

export interface PendienteEnLectura {
  pedidoId: string;
  numero: string;
  local: string;
  estado: EstadoPersonalizacion;
  /** Atrasados: días pasada la fecha prometida. Por recoger: días desde que quedó listo. */
  dias: number;
  fechaPrometida: string;
  /** Con IGV. */
  adelanto: string;
  /** Con IGV: lo que falta cobrar. */
  saldo: string;
  /** Por recoger: ya se puede marcar como no recogido (60 días). */
  puedeAbandonar: boolean;
}

export interface LecturaPersonalizacion {
  meses: MesPersonalizacion[];
  total: CifrasPersonalizacion;
  talleres: TallerEnLectura[];
  rehechos: RehechoEnLectura[];
  atrasados: PendienteEnLectura[];
  porRecoger: PendienteEnLectura[];
  /** Con IGV. */
  pendiente: {
    atrasados: { adelanto: string; saldo: string };
    porRecoger: { adelanto: string; saldo: string };
  };
}

interface Acumulado {
  registrados: number;
  entregados: number;
  cancelados: number;
  abandonados: number;
  venta: Monto;
  prendas: Monto;
  sublimado: Monto;
  retenido: Monto;
  perdidas: Monto;
}

const nuevo = (): Acumulado => ({
  registrados: 0,
  entregados: 0,
  cancelados: 0,
  abandonados: 0,
  venta: CERO,
  prendas: CERO,
  sublimado: CERO,
  retenido: CERO,
  perdidas: CERO,
});

function cifras(a: Acumulado): CifrasPersonalizacion {
  const margen = restar(a.venta, sumar(a.prendas, a.sublimado));
  return {
    registrados: a.registrados,
    entregados: a.entregados,
    cancelados: a.cancelados,
    abandonados: a.abandonados,
    ventaNeta: aTexto(a.venta),
    costoPrendas: aTexto(a.prendas),
    costoSublimado: aTexto(a.sublimado),
    margen: aTexto(margen),
    margenPct: esCero(a.venta) ? null : aTexto(multiplicar(dividir(margen, a.venta), CIEN), 1),
    adelantoRetenido: aTexto(a.retenido),
    prendasPerdidas: aTexto(a.perdidas),
  };
}

/** Los meses (`AAAA-MM`) que toca el periodo, en orden. */
export function mesesDelPeriodo(desde: string, hasta: string): string[] {
  const meses: string[] = [];
  let [anio, mes] = desde.slice(0, 7).split("-").map(Number) as [number, number];
  const fin = hasta.slice(0, 7);
  for (;;) {
    const m = `${String(anio)}-${String(mes).padStart(2, "0")}`;
    meses.push(m);
    if (m >= fin) break;
    mes += 1;
    if (mes === 13) [anio, mes] = [anio + 1, 1];
  }
  return meses;
}

const dentro = (f: Date | null, p: PeriodoLectura): f is Date =>
  f !== null && f >= p.inicio && f < p.fin;
const mesDe = (f: Date): string => diaEnLima(f).slice(0, 7);

/**
 * La lectura de personalización del periodo. Cada hecho cuenta en el mes (en Lima) en que pasó:
 * el registro, la entrega (con su venta y su margen), la cancelación y el abandono. Atrasados y
 * por recoger son una foto de hoy, sin importar el periodo.
 */
export function lecturaPersonalizacion(
  pedidos: readonly PedidoParaLectura[],
  eventos: readonly EventoParaLectura[],
  periodo: PeriodoLectura,
  ahora: Date,
): LecturaPersonalizacion {
  const porMes = new Map(mesesDelPeriodo(periodo.desde, periodo.hasta).map((m) => [m, nuevo()]));
  const total = nuevo();
  const en = (f: Date): Acumulado[] => {
    const a = porMes.get(mesDe(f));
    return a ? [a, total] : [total];
  };

  for (const p of pedidos) {
    if (dentro(p.creadoEn, periodo)) for (const a of en(p.creadoEn)) a.registrados += 1;
    if (p.estado === "entregado" && dentro(p.entregadoEn, periodo) && p.ventaFinal) {
      for (const a of en(p.entregadoEn)) {
        a.entregados += 1;
        a.venta = sumar(a.venta, monto(p.ventaFinal.base));
        a.prendas = sumar(a.prendas, monto(p.ventaFinal.costoPrendas));
        a.sublimado = sumar(a.sublimado, monto(p.ventaFinal.costoSublimado));
      }
    }
    if (p.estado === "cancelado" && dentro(p.cerradoEn, periodo)) {
      for (const a of en(p.cerradoEn)) a.cancelados += 1;
    }
    if (p.estado === "abandonado" && dentro(p.cerradoEn, periodo)) {
      for (const a of en(p.cerradoEn)) {
        a.abandonados += 1;
        a.retenido = sumar(a.retenido, monto(p.adelantoSinIgv));
        a.perdidas = sumar(a.perdidas, monto(p.costoPrendasAbandonadas));
      }
    }
  }

  return {
    meses: [...porMes].map(([mes, a]) => ({ mes, ...cifras(a) })),
    total: cifras(total),
    ...talleresYRehechos(pedidos, eventos, periodo, ahora),
    ...pendientes(pedidos, ahora),
  };
}

function talleresYRehechos(
  pedidos: readonly PedidoParaLectura[],
  eventos: readonly EventoParaLectura[],
  periodo: PeriodoLectura,
  ahora: Date,
): Pick<LecturaPersonalizacion, "talleres" | "rehechos"> {
  const porId = new Map(pedidos.map((p) => [p.id, p]));
  const talleres = new Map<
    string,
    {
      dias: number[];
      rehechos: number;
      ahora: number[];
      costo: Monto;
    }
  >();
  const del = (nombre: string) => {
    const t = talleres.get(nombre) ?? { dias: [], rehechos: 0, ahora: [], costo: CERO };
    talleres.set(nombre, t);
    return t;
  };
  const rehechos: RehechoEnLectura[] = [];

  // Los eventos de cada pedido en orden: una vuelta empieza al enviar o rehacer y termina al
  // recibir. El taller es el del pedido (el rehacer vuelve al mismo).
  const ordenados = [...eventos].sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  const abierta = new Map<string, Date>();
  for (const e of ordenados) {
    const p = porId.get(e.pedidoId);
    if (!p?.taller) continue;
    if (e.accion === "enviar" || e.accion === "rehacer") {
      abierta.set(p.id, e.fecha);
      if (e.accion === "rehacer" && dentro(e.fecha, periodo)) {
        del(p.taller).rehechos += 1;
        rehechos.push({
          pedidoId: p.id,
          numero: p.numero,
          local: p.local,
          taller: p.taller,
          fecha: e.fecha,
          motivo: e.motivo,
        });
      }
    } else if (e.accion === "recibir") {
      const desde = abierta.get(p.id);
      abierta.delete(p.id);
      if (desde && dentro(e.fecha, periodo)) {
        del(p.taller).dias.push(diasCalendarioLima(desde, e.fecha));
      }
    }
  }
  for (const [pedidoId, desde] of abierta) {
    const p = porId.get(pedidoId);
    if (p?.taller && p.estado === "en_taller")
      del(p.taller).ahora.push(diasCalendarioLima(desde, ahora));
  }
  for (const p of pedidos) {
    if (p.taller && p.costoSublimado !== null && dentro(p.listoEn, periodo)) {
      const t = del(p.taller);
      t.costo = sumar(t.costo, monto(p.costoSublimado));
    }
  }

  return {
    talleres: [...talleres]
      .map(([taller, t]) => ({
        taller,
        vueltas: t.dias.length,
        diasPromedio:
          t.dias.length === 0
            ? null
            : aTexto(
                dividir(
                  monto(String(t.dias.reduce((s, d) => s + d, 0))),
                  monto(String(t.dias.length)),
                ),
                1,
              ),
        diasMaximo: t.dias.length === 0 ? null : Math.max(...t.dias),
        rehechos: t.rehechos,
        enTallerAhora: t.ahora.length,
        diasMasLargoAhora: t.ahora.length === 0 ? null : Math.max(...t.ahora),
        costoSublimado: aTexto(t.costo),
      }))
      .sort((a, b) => b.vueltas - a.vueltas || a.taller.localeCompare(b.taller)),
    rehechos: rehechos.sort((a, b) => b.fecha.getTime() - a.fecha.getTime()),
  };
}

function pendientes(
  pedidos: readonly PedidoParaLectura[],
  ahora: Date,
): Pick<LecturaPersonalizacion, "atrasados" | "porRecoger" | "pendiente"> {
  const atrasados: PendienteEnLectura[] = [];
  const porRecoger: PendienteEnLectura[] = [];
  for (const p of pedidos) {
    const base = {
      pedidoId: p.id,
      numero: p.numero,
      local: p.local,
      estado: p.estado,
      fechaPrometida: p.fechaPrometida,
      adelanto: p.adelanto,
      saldo: saldoPedido(p.total, p.adelanto),
    };
    if (estaAtrasado(p.estado, p.fechaPrometida, ahora)) {
      const prometida = new Date(`${p.fechaPrometida}T12:00:00-05:00`);
      atrasados.push({
        ...base,
        dias: diasCalendarioLima(prometida, ahora),
        puedeAbandonar: false,
      });
    } else if (p.estado === "listo" && p.listoEn && pideAvisoPorRecoger(p.listoEn, ahora)) {
      const dias = diasCalendarioLima(p.listoEn, ahora);
      porRecoger.push({ ...base, dias, puedeAbandonar: dias >= DIAS_PARA_ABANDONO });
    }
  }
  const suma = (lista: readonly PendienteEnLectura[]) => ({
    adelanto: aTexto(lista.reduce((s, x) => sumar(s, monto(x.adelanto)), CERO)),
    saldo: aTexto(lista.reduce((s, x) => sumar(s, monto(x.saldo)), CERO)),
  });
  const porDias = (a: PendienteEnLectura, b: PendienteEnLectura) =>
    b.dias - a.dias || comparar(monto(b.saldo), monto(a.saldo));
  return {
    atrasados: atrasados.sort(porDias),
    porRecoger: porRecoger.sort(porDias),
    pendiente: { atrasados: suma(atrasados), porRecoger: suma(porRecoger) },
  };
}

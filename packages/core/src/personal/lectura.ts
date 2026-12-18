// Análisis → Personal (docs/modulos/trabajador.md, sección 8; entrega 10.2e): venta sin IGV por
// hora-persona por tienda, día de la semana y franja de una hora, y por persona. Funciones puras:
// las consultas viven en `servicio-analisis.ts`. Las personas presentes salen de las marcas
// (entrada → salida del mismo día, como el cálculo del día); un tramo sin salida no cuenta.
import { diaEnLima } from "../acceso/vigencia";
import { aTexto, dividir, monto, multiplicar, sumar, type Monto } from "../dinero";
import type { TipoMarca } from "./reglas";

export interface VentaParaLecturaPersonal {
  localId: string;
  fecha: Date;
  /** El usuario que atendió (nulo en la web). */
  vendedoraId: string | null;
  /** Sin IGV. */
  base: string;
}

export interface MarcaParaLecturaPersonal {
  trabajadorId: string;
  tipo: TipoMarca;
  hora: Date;
  localId: string;
}

export interface TrabajadorParaLecturaPersonal {
  id: string;
  nombres: string;
  usuarioId: string | null;
}

export interface FranjaPersonal {
  localId: string;
  /** 1 = lunes … 7 = domingo (Lima). */
  diaSemana: number;
  /** 0 a 23 (Lima): la franja va de `hora`:00 a `hora`:59. */
  hora: number;
  /** Sin IGV, 2 decimales. */
  venta: string;
  /** Horas-persona presentes, 2 decimales. */
  horasPersona: string;
  /** Venta ÷ horas-persona, 2 decimales; nulo si nadie marcó en esa franja. */
  ventaPorHoraPersona: string | null;
}

export interface PersonaEnLectura {
  trabajadorId: string;
  nombres: string;
  /** Minutos entre entrada y salida (sin descontar refrigerio: es presencia en la tienda). */
  minutosPresente: number;
  /** Sin IGV, de las ventas que atendió en el periodo. */
  ventaAtendida: string;
  /** Venta atendida ÷ horas presentes; nulo sin horas. */
  ventaPorHora: string | null;
}

export interface LecturaPersonal {
  franjas: FranjaPersonal[];
  personas: PersonaEnLectura[];
  /** Venta en franjas sin nadie marcado (falta marcar o marcó en otra tienda). */
  ventaSinPresencia: string;
  ventaTotal: string;
}

const HORA_MS = 3_600_000;
/** Lima es UTC−5 todo el año: las horas de Lima empiezan en horas enteras UTC. */
const OFFSET_LIMA_MS = 5 * HORA_MS;

function horaLima(instante: Date): number {
  return new Date(instante.getTime() - OFFSET_LIMA_MS).getUTCHours();
}

function diaSemanaLima(instante: Date): number {
  const d = new Date(instante.getTime() - OFFSET_LIMA_MS).getUTCDay();
  return d === 0 ? 7 : d;
}

const clave = (localId: string, diaSemana: number, hora: number) =>
  `${localId}|${diaSemana}|${hora}`;

/** Tramos entrada → salida de cada trabajador, por día de Lima (como `calcularDia`). */
export function tramosDeMarcas(
  marcas: readonly MarcaParaLecturaPersonal[],
): { trabajadorId: string; localId: string; desde: Date; hasta: Date }[] {
  const porDia = new Map<string, MarcaParaLecturaPersonal[]>();
  for (const m of marcas) {
    const k = `${m.trabajadorId}|${diaEnLima(m.hora)}`;
    const lista = porDia.get(k) ?? [];
    lista.push(m);
    porDia.set(k, lista);
  }
  const tramos: { trabajadorId: string; localId: string; desde: Date; hasta: Date }[] = [];
  for (const lista of porDia.values()) {
    lista.sort((a, b) => a.hora.getTime() - b.hora.getTime());
    let abierta: MarcaParaLecturaPersonal | null = null;
    for (const m of lista) {
      if (m.tipo === "entrada") abierta ??= m;
      else if (abierta) {
        tramos.push({
          trabajadorId: m.trabajadorId,
          localId: abierta.localId,
          desde: abierta.hora,
          hasta: m.hora,
        });
        abierta = null;
      }
    }
  }
  return tramos;
}

export function lecturaPersonal(datos: {
  ventas: readonly VentaParaLecturaPersonal[];
  marcas: readonly MarcaParaLecturaPersonal[];
  trabajadores: readonly TrabajadorParaLecturaPersonal[];
}): LecturaPersonal {
  const ventaPorFranja = new Map<string, Monto>();
  const segundosPorFranja = new Map<string, number>();
  const ventaPorUsuario = new Map<string, Monto>();

  for (const v of datos.ventas) {
    const k = clave(v.localId, diaSemanaLima(v.fecha), horaLima(v.fecha));
    ventaPorFranja.set(k, sumar(ventaPorFranja.get(k) ?? monto("0"), monto(v.base)));
    if (v.vendedoraId) {
      ventaPorUsuario.set(
        v.vendedoraId,
        sumar(ventaPorUsuario.get(v.vendedoraId) ?? monto("0"), monto(v.base)),
      );
    }
  }

  const segundosPorTrabajador = new Map<string, number>();
  for (const t of tramosDeMarcas(datos.marcas)) {
    const totalSeg = Math.floor((t.hasta.getTime() - t.desde.getTime()) / 1000);
    segundosPorTrabajador.set(
      t.trabajadorId,
      (segundosPorTrabajador.get(t.trabajadorId) ?? 0) + totalSeg,
    );
    // Se parte el tramo en las horas que toca.
    let desde = t.desde.getTime();
    const hasta = t.hasta.getTime();
    while (desde < hasta) {
      const finHora = (Math.floor(desde / HORA_MS) + 1) * HORA_MS;
      const corte = Math.min(finHora, hasta);
      const instante = new Date(desde);
      const k = clave(t.localId, diaSemanaLima(instante), horaLima(instante));
      segundosPorFranja.set(k, (segundosPorFranja.get(k) ?? 0) + (corte - desde) / 1000);
      desde = corte;
    }
  }

  const claves = new Set([...ventaPorFranja.keys(), ...segundosPorFranja.keys()]);
  let sinPresencia = monto("0");
  const franjas: FranjaPersonal[] = [...claves].map((k) => {
    const [localId = "", dia = "0", hora = "0"] = k.split("|");
    const venta = ventaPorFranja.get(k) ?? monto("0");
    const segundos = Math.round(segundosPorFranja.get(k) ?? 0);
    if (segundos === 0) sinPresencia = sumar(sinPresencia, venta);
    return {
      localId,
      diaSemana: Number(dia),
      hora: Number(hora),
      venta: aTexto(venta),
      horasPersona: aTexto(dividir(monto(String(segundos)), monto("3600"))),
      ventaPorHoraPersona:
        segundos === 0
          ? null
          : aTexto(dividir(multiplicar(venta, monto("3600")), monto(String(segundos)))),
    };
  });
  franjas.sort(
    (a, b) => a.localId.localeCompare(b.localId) || a.diaSemana - b.diaSemana || a.hora - b.hora,
  );

  const personas: PersonaEnLectura[] = datos.trabajadores
    .map((t) => {
      const segundos = segundosPorTrabajador.get(t.id) ?? 0;
      const venta = (t.usuarioId && ventaPorUsuario.get(t.usuarioId)) || monto("0");
      return {
        trabajadorId: t.id,
        nombres: t.nombres,
        minutosPresente: Math.floor(segundos / 60),
        ventaAtendida: aTexto(venta),
        ventaPorHora:
          segundos === 0
            ? null
            : aTexto(dividir(multiplicar(venta, monto("3600")), monto(String(segundos)))),
      };
    })
    .filter((p) => p.minutosPresente > 0 || p.ventaAtendida !== "0.00")
    .sort((a, b) => a.nombres.localeCompare(b.nombres));

  return {
    franjas,
    personas,
    ventaSinPresencia: aTexto(sinPresencia),
    ventaTotal: aTexto(sumar(...ventaPorFranja.values())),
  };
}

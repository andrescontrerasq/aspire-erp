// Cuadro de movimientos de banco y efectivo (docs/modulos/contabilidad.md §12.6, entrega 9.4b):
// lee lo que el ERP ya registró, le suma lo anotado a mano y guarda cuentas, asignaciones,
// movimientos manuales, sustentos y anulaciones. Las reglas están en `reglas.ts`.
import { obtenerDb } from "@aspire/db";
import {
  arqueo,
  caja,
  comprobante,
  cuentaDinero,
  devolucion,
  medioCuentaDinero,
  movimientoCaja,
  movimientoDinero,
  sustentoMovimientoErp,
  turnoCaja,
  venta,
  ventaPago,
} from "@aspire/db/schema";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { exigir, sumarDias } from "../analisis/consultas-comunes";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { aTexto, monto, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  anularMovimiento,
  cuadroDeCuenta,
  MEDIOS_CON_CUENTA,
  movimientosDelErp,
  ordenarPorFecha,
  saldoDeCuentaDinero,
  sustentarMovimiento,
  trasladoEntreCuentas,
  validarMovimientoManual,
  type AsignacionCuentas,
  type FuentesCuadro,
  type MedioConCuenta,
  type MovimientoCuadro,
  type SaldoInicial,
  type TipoCuentaDinero,
} from "./reglas";

const DIA = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const esquemaDia = z.string().regex(DIA, "Fecha no válida.");

/** Inicio del día en Lima (UTC−5, sin horario de verano). */
function inicioDia(dia: string): Date {
  return new Date(`${dia}T00:00:00-05:00`);
}
function finDia(dia: string): Date {
  return new Date(inicioDia(sumarDias(dia, 1)).getTime() - 1);
}

// ── Lectura ──────────────────────────────────────────────────────────────────

export interface CuentaDineroListada {
  id: string;
  tipo: TipoCuentaDinero;
  nombre: string;
  activa: boolean;
  saldoInicial: string | null;
  saldoInicialFecha: string | null;
  /** Medios asignados a esta cuenta. */
  medios: MedioConCuenta[];
}

async function leerCuentas(db: Ejecutor): Promise<{
  cuentas: CuentaDineroListada[];
  asignacion: AsignacionCuentas;
}> {
  const filas = await db.select().from(cuentaDinero).orderBy(asc(cuentaDinero.nombre));
  const medios = await db.select().from(medioCuentaDinero);
  const asignacion: AsignacionCuentas = { porMedio: {}, cajas: {}, bovedas: {} };
  for (const m of medios) asignacion.porMedio[m.medio] = m.cuentaId;
  for (const c of filas) {
    if (c.cajaId) asignacion.cajas[c.cajaId] = c.id;
    if (c.localId) asignacion.bovedas[c.localId] = c.id;
  }
  const cuentas = filas.map((c) => ({
    id: c.id,
    tipo: c.tipo,
    nombre: c.nombre,
    activa: c.activa,
    saldoInicial: c.saldoInicial,
    saldoInicialFecha: c.saldoInicialFecha,
    medios: medios.filter((m) => m.cuentaId === c.id).map((m) => m.medio),
  }));
  return { cuentas, asignacion };
}

function saldoInicialDe(c: CuentaDineroListada): SaldoInicial | null {
  return c.saldoInicial && c.saldoInicialFecha
    ? { monto: c.saldoInicial, fecha: inicioDia(c.saldoInicialFecha) }
    : null;
}

function numeroComprobante(serie: string | null, correlativo: number | null): string | null {
  return serie && correlativo !== null ? `${serie.trim()}-${correlativo}` : null;
}

/** Lo que el ERP registró entre dos instantes (regla 2). */
export async function leerFuentesCuadro(
  db: Ejecutor,
  desde: Date,
  hasta: Date,
): Promise<FuentesCuadro> {
  const notaCredito = alias(comprobante, "nota_credito");

  const cobros = await db
    .select({
      id: ventaPago.id,
      fecha: ventaPago.createdAt,
      medio: ventaPago.medioPago,
      monto: ventaPago.monto,
      numeroOperacion: ventaPago.numeroOperacion,
      cajaId: venta.cajaId,
      estado: venta.estado,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
    })
    .from(ventaPago)
    .innerJoin(venta, eq(venta.id, ventaPago.ventaId))
    .leftJoin(
      comprobante,
      and(eq(comprobante.ventaId, venta.id), inArray(comprobante.tipoDocumento, ["01", "03"])),
    )
    .where(
      and(
        isNull(ventaPago.reemplazadoEn),
        gte(ventaPago.createdAt, desde),
        lte(ventaPago.createdAt, hasta),
      ),
    );

  const reembolsos = await db
    .select({
      id: devolucion.id,
      fecha: devolucion.fecha,
      medio: devolucion.reembolsoMedioPago,
      monto: devolucion.reembolsoMonto,
      numeroOperacion: devolucion.reembolsoNumeroOperacion,
      cajaId: turnoCaja.cajaId,
      serie: notaCredito.serie,
      correlativo: notaCredito.correlativo,
    })
    .from(devolucion)
    .leftJoin(turnoCaja, eq(turnoCaja.id, devolucion.turnoCajaId))
    .leftJoin(
      notaCredito,
      and(eq(notaCredito.devolucionId, devolucion.id), eq(notaCredito.tipoDocumento, "07")),
    )
    .where(
      and(
        isNotNull(devolucion.reembolsoMedioPago),
        gte(devolucion.fecha, desde),
        lte(devolucion.fecha, hasta),
      ),
    );

  const movsCaja = await db
    .select({
      id: movimientoCaja.id,
      fecha: movimientoCaja.createdAt,
      cajaId: turnoCaja.cajaId,
      localId: caja.localId,
      tipo: movimientoCaja.tipo,
      monto: movimientoCaja.monto,
      motivo: movimientoCaja.motivo,
      aBoveda: movimientoCaja.aBoveda,
    })
    .from(movimientoCaja)
    .innerJoin(turnoCaja, eq(turnoCaja.id, movimientoCaja.turnoCajaId))
    .innerJoin(caja, eq(caja.id, turnoCaja.cajaId))
    .where(and(gte(movimientoCaja.createdAt, desde), lte(movimientoCaja.createdAt, hasta)));

  const arqueos = await db
    .select({
      turnoId: turnoCaja.id,
      fecha: turnoCaja.cerradoEn,
      cajaId: turnoCaja.cajaId,
      localId: caja.localId,
      fondoQueda: turnoCaja.fondoQueda,
      medio: arqueo.medioPago,
      contado: arqueo.montoContado,
      diferencia: arqueo.diferencia,
    })
    .from(arqueo)
    .innerJoin(turnoCaja, eq(turnoCaja.id, arqueo.turnoCajaId))
    .innerJoin(caja, eq(caja.id, turnoCaja.cajaId))
    .where(and(gte(turnoCaja.cerradoEn, desde), lte(turnoCaja.cerradoEn, hasta)));

  // Lo contado al abrir frente a lo que quedó en el cierre anterior de la misma caja (CB-22).
  const aperturas = await db.execute<{
    turno_id: string;
    abierto_en: Date | string;
    caja_id: string;
    diferencia: string;
  }>(sql`
    SELECT t.id AS turno_id, t.abierto_en, t.caja_id,
      (t.fondo_inicial - t.anterior)::text AS diferencia
    FROM (
      SELECT id, abierto_en, caja_id, fondo_inicial,
        lag(fondo_queda) OVER (PARTITION BY caja_id ORDER BY abierto_en, id) AS anterior
      FROM ${turnoCaja}
    ) t
    WHERE t.anterior IS NOT NULL AND t.fondo_inicial <> t.anterior
      AND t.abierto_en >= ${desde.toISOString()} AND t.abierto_en <= ${hasta.toISOString()}
  `);

  return {
    cobros: cobros.map((c) => ({
      id: c.id,
      fecha: c.fecha,
      medio: c.medio,
      monto: c.monto,
      numeroOperacion: c.numeroOperacion,
      cajaId: c.cajaId,
      ventaAnulada: c.estado === "anulada",
      comprobante: numeroComprobante(c.serie, c.correlativo),
    })),
    reembolsos: reembolsos.flatMap((r) =>
      r.medio && r.monto
        ? [
            {
              id: r.id,
              fecha: r.fecha,
              medio: r.medio,
              monto: r.monto,
              numeroOperacion: r.numeroOperacion,
              cajaId: r.cajaId,
              notaCredito: numeroComprobante(r.serie, r.correlativo),
            },
          ]
        : [],
    ),
    movimientosCaja: movsCaja,
    cierres: arqueos.flatMap((a) =>
      a.medio === "efectivo" && a.fecha && a.fondoQueda !== null
        ? [
            {
              turnoId: a.turnoId,
              fecha: a.fecha,
              cajaId: a.cajaId,
              localId: a.localId,
              retiroBoveda: aTexto(restar(monto(a.contado), monto(a.fondoQueda))),
            },
          ]
        : [],
    ),
    diferenciasArqueo: arqueos.flatMap((a) =>
      a.fecha
        ? [
            {
              turnoId: a.turnoId,
              fecha: a.fecha,
              cajaId: a.cajaId,
              medio: a.medio,
              diferencia: a.diferencia,
            },
          ]
        : [],
    ),
    aperturas: aperturas.map((a) => ({
      turnoId: a.turno_id,
      fecha: new Date(a.abierto_en),
      cajaId: a.caja_id,
      diferencia: a.diferencia,
    })),
  };
}

async function leerManuales(db: Ejecutor, desde: Date, hasta: Date): Promise<MovimientoCuadro[]> {
  const filas = await db
    .select()
    .from(movimientoDinero)
    .where(and(gte(movimientoDinero.fecha, desde), lte(movimientoDinero.fecha, hasta)));
  return filas.map((m) => ({
    origen: "manual",
    origenId: m.id,
    cuentaId: m.cuentaId,
    fecha: m.fecha,
    sentido: m.sentido,
    monto: m.monto,
    numeroOperacion: m.numeroOperacion,
    descripcion: m.anuladoEn
      ? `${m.descripcion} (anulado: ${m.motivoAnulacion ?? ""})`
      : m.descripcion,
    comprobante: m.comprobante,
    // Un traslado entre cuentas propias se sustenta solo (regla 6).
    sustento: m.comprobante || m.trasladoId ? "sustentado" : "por_sustentar",
    nota: m.nota,
    anulado: m.anuladoEn !== null,
  }));
}

/** Pone a los movimientos del ERP el comprobante que se les anotó después (regla 4). */
async function aplicarSustentos(
  db: Ejecutor,
  movs: MovimientoCuadro[],
): Promise<MovimientoCuadro[]> {
  const pendientes = movs.filter((m) => m.origen !== "manual" && m.sustento === "por_sustentar");
  if (pendientes.length === 0) return movs;
  const filas = await db
    .select()
    .from(sustentoMovimientoErp)
    .where(
      inArray(
        sustentoMovimientoErp.origenId,
        pendientes.map((m) => m.origenId),
      ),
    );
  const porClave = new Map(filas.map((f) => [`${f.origen}:${f.origenId}`, f]));
  return movs.map((m) => {
    const s = m.origen !== "manual" ? porClave.get(`${m.origen}:${m.origenId}`) : undefined;
    return s && m.sustento === "por_sustentar"
      ? { ...m, sustento: "sustentado", comprobante: s.comprobante, nota: s.nota }
      : m;
  });
}

export const esquemaFiltrosCuadro = z.object({
  /** `AAAA-MM-DD` en Lima. Sin fechas: el mes en curso hasta hoy. */
  desde: esquemaDia.nullable().catch(null),
  hasta: esquemaDia.nullable().catch(null),
  cuentaId: z.uuid().nullable().catch(null),
});
export type FiltrosCuadro = Partial<z.input<typeof esquemaFiltrosCuadro>>;

export interface FilaCuadro {
  movimiento: MovimientoCuadro;
  cuenta: string;
  saldo: string | null;
}

export interface ReporteCuadroDinero {
  desde: string;
  hasta: string;
  cuentas: (CuentaDineroListada & { saldo: string })[];
  /** La cuenta elegida (si hay) o todas. */
  cuentaId: string | null;
  filas: FilaCuadro[];
  /** Movimientos de medios sin cuenta asignada (CB-23). */
  sinCuenta: MovimientoCuadro[];
  porSustentar: number;
  /** Medios que aún no tienen cuenta. */
  mediosSinCuenta: MedioConCuenta[];
}

/** El cuadro: saldos de todas las cuentas al final del periodo y los renglones del periodo. */
export async function cuadroDinero(
  actor: Actor,
  filtros: FiltrosCuadro = {},
  ahora = new Date(),
): Promise<ReporteCuadroDinero> {
  exigir(actor, ["dinero.ver"], ahora);
  const f = esquemaFiltrosCuadro.parse(filtros);
  const hoy = diaEnLima(ahora);
  const hasta = f.hasta && f.hasta <= hoy ? f.hasta : hoy;
  const desde = f.desde && f.desde <= hasta ? f.desde : `${hasta.slice(0, 8)}01`;
  const db = obtenerDb();
  const { cuentas, asignacion } = await leerCuentas(db);

  // Para el saldo hace falta todo desde el saldo inicial más antiguo.
  const inicios = cuentas.flatMap((c) => (c.saldoInicialFecha ? [c.saldoInicialFecha] : []));
  const primerDia = [desde, ...inicios].sort()[0] ?? desde;
  const inicioLectura = inicios.length === cuentas.length ? inicioDia(primerDia) : new Date(0);
  const fin = finDia(hasta);
  const delErp = movimientosDelErp(await leerFuentesCuadro(db, inicioLectura, fin), asignacion);
  const todos = await aplicarSustentos(
    db,
    ordenarPorFecha([...delErp, ...(await leerManuales(db, inicioLectura, fin))]),
  );

  const nombre = new Map(cuentas.map((c) => [c.id, c.nombre]));
  const enPeriodo = (m: MovimientoCuadro) => m.fecha.getTime() >= inicioDia(desde).getTime();
  const cuentaId = f.cuentaId && nombre.has(f.cuentaId) ? f.cuentaId : null;

  let filas: FilaCuadro[];
  if (cuentaId) {
    const c = cuentas.find((x) => x.id === cuentaId);
    filas = cuadroDeCuenta(cuentaId, c ? saldoInicialDe(c) : null, todos, fin)
      .filter((x) => enPeriodo(x.movimiento))
      .map((x) => ({ ...x, cuenta: nombre.get(cuentaId) ?? "" }));
  } else {
    filas = todos
      .filter((m) => m.cuentaId !== null && enPeriodo(m))
      .map((m) => ({ movimiento: m, cuenta: nombre.get(m.cuentaId ?? "") ?? "", saldo: null }));
  }

  return {
    desde,
    hasta,
    cuentas: cuentas.map((c) => ({
      ...c,
      saldo: saldoDeCuentaDinero(c.id, saldoInicialDe(c), todos, fin),
    })),
    cuentaId,
    filas,
    sinCuenta: todos.filter((m) => m.cuentaId === null && enPeriodo(m)),
    porSustentar: filas.filter(
      (x) => !x.movimiento.anulado && x.movimiento.sustento === "por_sustentar",
    ).length,
    mediosSinCuenta: MEDIOS_CON_CUENTA.filter((m) => !asignacion.porMedio[m]),
  };
}

const NOMBRE_ORIGEN: Record<MovimientoCuadro["origen"], string> = {
  venta: "Venta",
  devolucion: "Devolución",
  caja: "Caja",
  arqueo: "Arqueo",
  apertura: "Apertura",
  cierre: "Cierre",
  manual: "Manual",
};

/** El cuadro en Excel, con las columnas de la sección 11 (CB-P5). */
export function hojasCuadroDinero(r: ReporteCuadroDinero): HojaReporte[] {
  const s = (v: string): CeldaReporte => ({ soles: v });
  return [
    {
      nombre: "Movimientos",
      filas: [
        [`Cuadro de banco y efectivo del ${r.desde} al ${r.hasta}`],
        [
          "Fecha",
          "Cuenta",
          "Origen",
          "N.º de operación",
          "Descripción",
          "Ingreso",
          "Salida",
          "Saldo",
          "Comprobante",
          "Sustento",
          "Nota",
        ],
        ...r.filas.map(({ movimiento: m, cuenta, saldo }): CeldaReporte[] => [
          diaEnLima(m.fecha),
          cuenta,
          NOMBRE_ORIGEN[m.origen],
          m.numeroOperacion ?? "",
          m.descripcion,
          m.sentido === "ingreso" && !m.anulado ? s(m.monto) : null,
          m.sentido === "salida" && !m.anulado ? s(m.monto) : null,
          saldo === null ? null : s(saldo),
          m.comprobante ?? "",
          m.anulado ? "anulado" : m.sustento === "sustentado" ? "sustentado" : "por sustentar",
          m.nota ?? "",
        ]),
      ],
    },
    {
      nombre: "Saldos",
      filas: [
        [`Saldos al ${r.hasta}`],
        ["Cuenta", "Tipo", "Saldo"],
        ...r.cuentas.map((c): CeldaReporte[] => [c.nombre, NOMBRE_TIPO_CUENTA[c.tipo], s(c.saldo)]),
      ],
    },
  ];
}

export const NOMBRE_TIPO_CUENTA: Record<TipoCuentaDinero, string> = {
  banco: "Banco",
  billetera: "Billetera",
  caja: "Caja",
  boveda: "Bóveda",
  por_liquidar: "Por liquidar",
};

// ── Escritura ────────────────────────────────────────────────────────────────

const esquemaTexto = (max: number) => z.string().trim().max(max);
const esquemaOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const esquemaCuentaNueva = z.object({
  tipo: z.enum(["banco", "billetera", "por_liquidar"]),
  nombre: esquemaTexto(80).min(1, "Escribe el nombre de la cuenta."),
});

/** Cuenta bancaria, billetera o «por liquidar» (regla 1). Caja y bóveda se crean solas (CB-P2). */
export async function crearCuentaDinero(
  actor: Actor,
  datos: z.input<typeof esquemaCuentaNueva>,
  ip: string | null,
): Promise<{ id: string }> {
  autorizar(actor, "dinero.cuentas");
  const d = esquemaCuentaNueva.parse(datos);
  return obtenerDb().transaction(async (tx) => {
    const [repetida] = await tx
      .select({ id: cuentaDinero.id })
      .from(cuentaDinero)
      .where(eq(cuentaDinero.nombre, d.nombre));
    if (repetida) throw new ErrorDeNegocio("NOMBRE_REPETIDO", "Ya hay una cuenta con ese nombre.");
    const [fila] = await tx
      .insert(cuentaDinero)
      .values({ ...d, createdBy: actor.id, updatedBy: actor.id })
      .returning({ id: cuentaDinero.id });
    if (!fila) throw new Error("No se pudo crear la cuenta.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "cuenta_dinero",
      entidadId: fila.id,
      despues: d,
      ip,
    });
    return fila;
  });
}

const esquemaCuentaEditada = z
  .object({
    id: z.uuid(),
    nombre: esquemaTexto(80).min(1, "Escribe el nombre de la cuenta."),
    activa: z.boolean(),
    saldoInicial: z
      .string()
      .trim()
      .regex(/^-?\d+(\.\d{1,2})?$/, "Saldo no válido.")
      .nullish()
      .or(z.literal("").transform(() => null)),
    saldoInicialFecha: esquemaDia.nullish().or(z.literal("").transform(() => null)),
  })
  .refine((d) => (d.saldoInicial == null) === (d.saldoInicialFecha == null), {
    message: "El saldo inicial va con su fecha.",
    path: ["saldoInicialFecha"],
  });

/** Nombre, saldo inicial (regla 7) y si está activa. El tipo y su caja o tienda no cambian. */
export async function editarCuentaDinero(
  actor: Actor,
  datos: z.input<typeof esquemaCuentaEditada>,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "dinero.cuentas");
  const d = esquemaCuentaEditada.parse(datos);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(cuentaDinero)
      .where(eq(cuentaDinero.id, d.id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("NO_ENCONTRADA", "La cuenta no existe.");
    const [repetida] = await tx
      .select({ id: cuentaDinero.id })
      .from(cuentaDinero)
      .where(eq(cuentaDinero.nombre, d.nombre));
    if (repetida && repetida.id !== d.id) {
      throw new ErrorDeNegocio("NOMBRE_REPETIDO", "Ya hay una cuenta con ese nombre.");
    }
    const despues = {
      nombre: d.nombre,
      activa: d.activa,
      saldoInicial: d.saldoInicial == null ? null : aTexto(monto(d.saldoInicial)),
      saldoInicialFecha: d.saldoInicialFecha ?? null,
    };
    await tx
      .update(cuentaDinero)
      .set({ ...despues, updatedAt: new Date(), updatedBy: actor.id })
      .where(eq(cuentaDinero.id, d.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cuenta_dinero",
      entidadId: d.id,
      antes: {
        nombre: antes.nombre,
        activa: antes.activa,
        saldoInicial: antes.saldoInicial,
        saldoInicialFecha: antes.saldoInicialFecha,
      },
      despues,
      ip,
    });
  });
}

const esquemaAsignacion = z.object({ medio: z.enum(MEDIOS_CON_CUENTA), cuentaId: z.uuid() });

/** A qué cuenta va un medio de cobro (CB-P1). */
export async function asignarMedioACuenta(
  actor: Actor,
  datos: z.input<typeof esquemaAsignacion>,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "dinero.cuentas");
  const d = esquemaAsignacion.parse(datos);
  await obtenerDb().transaction(async (tx) => {
    const [cuenta] = await tx
      .select({ tipo: cuentaDinero.tipo, activa: cuentaDinero.activa })
      .from(cuentaDinero)
      .where(eq(cuentaDinero.id, d.cuentaId));
    if (!cuenta?.activa || cuenta.tipo === "caja" || cuenta.tipo === "boveda") {
      throw new ErrorDeNegocio(
        "CUENTA_NO_VALIDA",
        "Elige una cuenta activa de banco, billetera o por liquidar.",
      );
    }
    const [antes] = await tx
      .select({ cuentaId: medioCuentaDinero.cuentaId })
      .from(medioCuentaDinero)
      .where(eq(medioCuentaDinero.medio, d.medio));
    await tx
      .insert(medioCuentaDinero)
      .values({ medio: d.medio, cuentaId: d.cuentaId, updatedBy: actor.id })
      .onConflictDoUpdate({
        target: medioCuentaDinero.medio,
        set: { cuentaId: d.cuentaId, updatedAt: new Date(), updatedBy: actor.id },
      });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "medio_cuenta_dinero",
      entidadId: null,
      antes: antes ? { medio: d.medio, cuentaId: antes.cuentaId } : null,
      despues: d,
      ip,
    });
  });
}

async function exigirCuentaActiva(tx: Ejecutor, cuentaId: string): Promise<void> {
  const [c] = await tx
    .select({ activa: cuentaDinero.activa })
    .from(cuentaDinero)
    .where(eq(cuentaDinero.id, cuentaId));
  if (!c?.activa) throw new ErrorDeNegocio("CUENTA_NO_VALIDA", "Elige una cuenta activa.");
}

function exigirFechaPasada(dia: string, ahora: Date): void {
  if (dia > diaEnLima(ahora)) {
    throw new ErrorDeNegocio("FECHA_FUTURA", "La fecha no puede ser posterior a hoy.");
  }
}

/** La fecha del día elegido, a mediodía en Lima, para que no cambie de día al mostrarla. */
function fechaDelDia(dia: string): Date {
  return new Date(`${dia}T12:00:00-05:00`);
}

const esquemaManual = z.object({
  cuentaId: z.uuid(),
  fecha: esquemaDia,
  sentido: z.enum(["ingreso", "salida"]),
  monto: z.string(),
  numeroOperacion: esquemaOpcional(60),
  descripcion: esquemaTexto(200),
  comprobante: esquemaOpcional(60),
  nota: esquemaOpcional(300),
});

/** Movimiento anotado a mano (regla 3); sin comprobante queda por sustentar (regla 4). */
export async function registrarMovimientoDinero(
  actor: Actor,
  datos: z.input<typeof esquemaManual>,
  ip: string | null,
  ahora = new Date(),
): Promise<{ id: string }> {
  autorizar(actor, "dinero.registrar", { ahora });
  const d = esquemaManual.parse(datos);
  exigirFechaPasada(d.fecha, ahora);
  const mov = validarMovimientoManual({ ...d, fecha: fechaDelDia(d.fecha) });
  return obtenerDb().transaction(async (tx) => {
    await exigirCuentaActiva(tx, d.cuentaId);
    const [fila] = await tx
      .insert(movimientoDinero)
      .values({
        cuentaId: d.cuentaId,
        fecha: mov.fecha,
        sentido: mov.sentido,
        monto: mov.monto,
        numeroOperacion: mov.numeroOperacion,
        descripcion: mov.descripcion,
        comprobante: mov.comprobante,
        nota: mov.nota,
        createdBy: actor.id,
      })
      .returning({ id: movimientoDinero.id });
    if (!fila) throw new Error("No se pudo registrar el movimiento.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "movimiento_dinero",
      entidadId: fila.id,
      despues: { ...d },
      ip,
    });
    return fila;
  });
}

const esquemaTraslado = z.object({
  desdeCuentaId: z.uuid(),
  haciaCuentaId: z.uuid(),
  fecha: esquemaDia,
  monto: z.string(),
  numeroOperacion: esquemaOpcional(60),
  descripcion: esquemaTexto(200),
});

/** Movimiento entre cuentas propias (regla 6, CB-12): dos filas con el mismo `traslado_id`. */
export async function registrarTrasladoDinero(
  actor: Actor,
  datos: z.input<typeof esquemaTraslado>,
  ip: string | null,
  ahora = new Date(),
): Promise<{ trasladoId: string }> {
  autorizar(actor, "dinero.registrar", { ahora });
  const d = esquemaTraslado.parse(datos);
  exigirFechaPasada(d.fecha, ahora);
  const [sale, entra] = trasladoEntreCuentas({ ...d, fecha: fechaDelDia(d.fecha) });
  const trasladoId = crypto.randomUUID();
  return obtenerDb().transaction(async (tx) => {
    await exigirCuentaActiva(tx, d.desdeCuentaId);
    await exigirCuentaActiva(tx, d.haciaCuentaId);
    for (const m of [sale, entra]) {
      await tx.insert(movimientoDinero).values({
        cuentaId: m.cuentaId ?? "",
        fecha: m.fecha,
        sentido: m.sentido,
        monto: m.monto,
        numeroOperacion: m.numeroOperacion,
        descripcion: m.descripcion,
        trasladoId,
        createdBy: actor.id,
      });
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "movimiento_dinero",
      entidadId: trasladoId,
      despues: { traslado: true, ...d },
      ip,
    });
    return { trasladoId };
  });
}

const esquemaSustento = z.object({
  origen: z.enum(["manual", "venta", "devolucion", "caja", "arqueo", "apertura"]),
  origenId: z.uuid(),
  comprobante: esquemaTexto(60),
  nota: esquemaOpcional(300),
});

/** Ponerle el comprobante a uno por sustentar (regla 4, CB-13). Queda quién y cuándo. */
export async function sustentarMovimientoDinero(
  actor: Actor,
  datos: z.input<typeof esquemaSustento>,
  ip: string | null,
  ahora = new Date(),
): Promise<void> {
  autorizar(actor, "dinero.registrar", { ahora });
  const d = esquemaSustento.parse(datos);
  await obtenerDb().transaction(async (tx) => {
    if (d.origen === "manual") {
      const [m] = await tx
        .select()
        .from(movimientoDinero)
        .where(eq(movimientoDinero.id, d.origenId))
        .for("update");
      if (!m) throw new ErrorDeNegocio("NO_ENCONTRADO", "El movimiento no existe.");
      const cambio = sustentarMovimiento(
        {
          anulado: m.anuladoEn !== null,
          sustento: m.comprobante || m.trasladoId ? "sustentado" : "por_sustentar",
        },
        { comprobante: d.comprobante, nota: d.nota },
      );
      await tx
        .update(movimientoDinero)
        .set({
          comprobante: cambio.comprobante,
          nota: cambio.nota,
          sustentadoEn: ahora,
          sustentadoPor: actor.id,
        })
        .where(eq(movimientoDinero.id, m.id));
    } else {
      const [ya] = await tx
        .select({ id: sustentoMovimientoErp.id })
        .from(sustentoMovimientoErp)
        .where(
          and(
            eq(sustentoMovimientoErp.origen, d.origen),
            eq(sustentoMovimientoErp.origenId, d.origenId),
          ),
        );
      const cambio = sustentarMovimiento(
        { anulado: false, sustento: ya ? "sustentado" : "por_sustentar" },
        { comprobante: d.comprobante, nota: d.nota },
      );
      await tx.insert(sustentoMovimientoErp).values({
        origen: d.origen,
        origenId: d.origenId,
        comprobante: cambio.comprobante,
        nota: cambio.nota,
        createdBy: actor.id,
      });
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: d.origen === "manual" ? "movimiento_dinero" : "sustento_movimiento_erp",
      entidadId: d.origenId,
      despues: { origen: d.origen, comprobante: d.comprobante, nota: d.nota },
      ip,
    });
  });
}

const esquemaAnulacion = z.object({ id: z.uuid(), motivo: esquemaTexto(300) });

/**
 * Anular un movimiento manual (regla 5, CB-14). Un traslado se anula entero: sus dos filas.
 */
export async function anularMovimientoDinero(
  actor: Actor,
  datos: z.input<typeof esquemaAnulacion>,
  ip: string | null,
  ahora = new Date(),
): Promise<void> {
  autorizar(actor, "dinero.registrar", { ahora });
  const d = esquemaAnulacion.parse(datos);
  await obtenerDb().transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(movimientoDinero)
      .where(eq(movimientoDinero.id, d.id))
      .for("update");
    if (!m) throw new ErrorDeNegocio("NO_ENCONTRADO", "El movimiento no existe.");
    const { motivo } = anularMovimiento(
      { origen: "manual", anulado: m.anuladoEn !== null },
      d.motivo,
    );
    const filtro = m.trasladoId
      ? and(eq(movimientoDinero.trasladoId, m.trasladoId), isNull(movimientoDinero.anuladoEn))
      : eq(movimientoDinero.id, m.id);
    await tx
      .update(movimientoDinero)
      .set({ anuladoEn: ahora, anuladoPor: actor.id, motivoAnulacion: motivo })
      .where(filtro);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "movimiento_dinero",
      entidadId: m.id,
      antes: { monto: m.monto, sentido: m.sentido, descripcion: m.descripcion },
      despues: { motivo },
      ip,
    });
  });
}

/** Para el aviso del encabezado: medios de cobro que aún no tienen cuenta (CB-23). */
export async function mediosSinCuenta(actor: Actor): Promise<MedioConCuenta[]> {
  exigir(actor, ["dinero.cuentas"], new Date());
  const filas = await obtenerDb()
    .select({ medio: medioCuentaDinero.medio })
    .from(medioCuentaDinero);
  const con = new Set(filas.map((f) => f.medio));
  return MEDIOS_CON_CUENTA.filter((m) => !con.has(m));
}

import { describe, expect, it } from "vitest";
import { autorizar, ErrorNoAutorizado, type Actor, type Rol } from "../acceso/permisos";
import { ErrorDeNegocio } from "../errores";
import {
  anulacionPuntos,
  canjeEnLineas,
  costoDelPrograma,
  debeAvisarVencimiento,
  disponibleDesde,
  exigirCorreoParaCanje,
  lineaConCanje,
  pasivoDePuntos,
  PARAMETROS_PUNTOS_POR_DEFECTO,
  parametrosPuntosVigentes,
  puntosAlRetirarse,
  puntosCanjeADevolver,
  puntosARevertir,
  puntosDeProductos,
  puntosGanados,
  repartirCanje,
  saldoPuntos,
  topeCanje,
  validarAjustePuntos,
  validarCanje,
  validarInscripcion,
  validarParametrosPuntos,
  vencimientoPuntos,
  venceCodigoEn,
  verificarCodigoCanje,
  type MovimientoPuntos,
  type ParametrosPuntosVigencia,
} from ".";

// docs/modulos/puntos.md, sección 6 (aprobada por Andrés el 2026-12-15). Valores por defecto.
const P = PARAMETROS_PUNTOS_POR_DEFECTO;
const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;

/** Fecha y hora de Lima (UTC−5) como instante. */
function lima(fecha: string, hora = "12:00:00"): Date {
  return new Date(`${fecha}T${hora}-05:00`);
}

function codigoDe(error: unknown): string | undefined {
  return error instanceof ErrorDeNegocio ? error.codigo : undefined;
}

function rechaza(fn: () => unknown, codigo: string) {
  let capturado: unknown;
  try {
    fn();
  } catch (error) {
    capturado = error;
  }
  expect(codigoDe(capturado), String(capturado)).toBe(codigo);
}

const INSCRITO = { inscritoEn: lima("2026-01-01"), retiradoEn: null };

describe("Ganar puntos (reglas 5 a 9)", () => {
  it("PT-01: boleta con DNI inscrito, productos S/ 159.90 → gana 159", () => {
    const venta = { tipoComprobante: "03", fecha: lima("2026-12-01"), lineasProducto: ["159.90"] };
    expect(puntosGanados(venta, INSCRITO, P)).toBe(159);
  });

  it("PT-02: web, productos S/ 100.00 con cupón 10 % (S/ 90.00) y envío S/ 15.00 → gana 90", () => {
    // El envío es una línea de servicio: no llega a `lineasProducto`.
    const venta = { tipoComprobante: "03", fecha: lima("2026-12-01"), lineasProducto: ["90.00"] };
    expect(puntosGanados(venta, INSCRITO, P)).toBe(90);
  });

  it("PT-03: productos S/ 34.83 → gana 34", () => {
    expect(puntosDeProductos(["34.83"], P)).toBe(34);
    expect(puntosDeProductos(["20.00", "14.83"], P)).toBe(34);
  });

  it("PT-04: pagar con nota de crédito suma igual: productos S/ 99.90 → gana 99", () => {
    // El medio de pago no entra al cálculo (P6).
    const venta = { tipoComprobante: "03", fecha: lima("2026-12-01"), lineasProducto: ["99.90"] };
    expect(puntosGanados(venta, INSCRITO, P)).toBe(99);
  });

  it("PT-05: factura con RUC → no gana", () => {
    const venta = { tipoComprobante: "01", fecha: lima("2026-12-01"), lineasProducto: ["159.90"] };
    expect(puntosGanados(venta, INSCRITO, P)).toBe(0);
  });

  it("PT-06: boleta a un no inscrito o a VARIOS → no gana", () => {
    const venta = { tipoComprobante: "03", fecha: lima("2026-12-01"), lineasProducto: ["159.90"] };
    expect(puntosGanados(venta, null, P)).toBe(0);
  });

  it("PT-07: inscrito hoy; la compra de ayer no gana", () => {
    const cuenta = { inscritoEn: lima("2026-12-15", "10:00:00"), retiradoEn: null };
    const ayer = { tipoComprobante: "03", fecha: lima("2026-12-14"), lineasProducto: ["50.00"] };
    const hoy = {
      tipoComprobante: "03",
      fecha: lima("2026-12-15", "11:00:00"),
      lineasProducto: ["50.00"],
    };
    expect(puntosGanados(ayer, cuenta, P)).toBe(0);
    expect(puntosGanados(hoy, cuenta, P)).toBe(50);
  });

  it("una cuenta retirada no gana (PP-2)", () => {
    const cuenta = { inscritoEn: lima("2026-01-01"), retiradoEn: lima("2026-11-01") };
    const venta = { tipoComprobante: "03", fecha: lima("2026-12-01"), lineasProducto: ["50.00"] };
    expect(puntosGanados(venta, cuenta, P)).toBe(0);
  });

  it("PT-08: chat confirmado el 2026-12-01 10:00 → disponible desde el 2026-12-08 10:00", () => {
    const confirmado = lima("2026-12-01", "10:00:00");
    const desde = disponibleDesde(confirmado, P);
    expect(desde).toEqual(lima("2026-12-08", "10:00:00"));
    const movs: MovimientoPuntos[] = [{ puntos: 120, disponibleDesde: desde }];
    expect(saldoPuntos(movs, lima("2026-12-08", "09:59:59")).disponible).toBe(0);
    expect(saldoPuntos(movs, lima("2026-12-08", "10:00:00")).disponible).toBe(120);
  });
});

describe("Canjear (reglas 11 a 18)", () => {
  it("PT-09: saldo 250, productos S/ 100.00, canjea 250 → S/ 5.00, total S/ 95.00, gana 95", () => {
    const canje = validarCanje({ puntos: 250, disponible: 250, productos: ["100.00"] }, P);
    expect(canje.monto).toBe("5.00");
    const [parte] = repartirCanje(["100.00"], canje.monto);
    expect(parte).toBe("5.00");
    const linea = lineaConCanje("100.00", parte ?? "0", "10");
    expect(linea.total).toBe("95.00");
    expect(puntosDeProductos([linea.total], P)).toBe(95);
  });

  it("PT-10: canjea 95 → rechazado por el mínimo de 100", () => {
    rechaza(
      () => validarCanje({ puntos: 95, disponible: 500, productos: ["100.00"] }, P),
      "PUNTOS_MINIMO",
    );
  });

  it("PT-11: canjea 102 → rechazado: múltiplo de 5", () => {
    rechaza(
      () => validarCanje({ puntos: 102, disponible: 500, productos: ["100.00"] }, P),
      "PUNTOS_MULTIPLO",
    );
  });

  it("PT-12: productos S/ 50.00, canjea 750 (S/ 15.00, el 30 % exacto) → aceptado", () => {
    expect(validarCanje({ puntos: 750, disponible: 1000, productos: ["50.00"] }, P).monto).toBe(
      "15.00",
    );
  });

  it("PT-13: productos S/ 50.00, canjea 755 (S/ 15.10) → rechazado: pasa el 30 %", () => {
    rechaza(
      () => validarCanje({ puntos: 755, disponible: 1000, productos: ["50.00"] }, P),
      "PUNTOS_TOPE",
    );
  });

  it("PT-14: productos S/ 33.30 → tope S/ 9.90 = 495 puntos; 500 rechazado", () => {
    expect(topeCanje(["33.30"], P)).toEqual({ monto: "9.90", puntos: 495 });
    expect(validarCanje({ puntos: 495, disponible: 1000, productos: ["33.30"] }, P).monto).toBe(
      "9.90",
    );
    rechaza(
      () => validarCanje({ puntos: 500, disponible: 1000, productos: ["33.30"] }, P),
      "PUNTOS_TOPE",
    );
  });

  it("PT-15: productos S/ 200.00 con cupón 20 % (S/ 160.00) → tope S/ 48.00 = 2 400 puntos", () => {
    // Se pasan los totales después del cupón.
    expect(topeCanje(["160.00"], P)).toEqual({ monto: "48.00", puntos: 2400 });
  });

  it("PT-16: productos S/ 100.00 y envío S/ 10.00 → tope S/ 30.00 (sin el envío)", () => {
    expect(topeCanje(["100.00"], P)).toEqual({ monto: "30.00", puntos: 1500 });
  });

  it("PT-17: saldo 1 000 con 300 aún no disponibles; canjea 800 → rechazado, disponible 700", () => {
    const ahora = lima("2026-12-15");
    const movs: MovimientoPuntos[] = [
      { puntos: 700, disponibleDesde: lima("2026-12-01") },
      { puntos: 300, disponibleDesde: lima("2026-12-20") },
    ];
    const s = saldoPuntos(movs, ahora);
    expect(s).toEqual({ saldo: 1000, porLiberar: 300, reservado: 0, disponible: 700 });
    rechaza(
      () => validarCanje({ puntos: 800, disponible: s.disponible, productos: ["1000.00"] }, P),
      "PUNTOS_SALDO_INSUFICIENTE",
    );
  });

  it("PT-18: una línea de S/ 100.00 y canje de S/ 5.00 → total 95.00, base 80.51, IGV 14.49", () => {
    expect(lineaConCanje("100.00", "5.00", "10")).toEqual({
      total: "95.00",
      baseImponible: "80.51",
      igv: "14.49",
    });
  });

  it("PT-19: líneas S/ 70.00 y S/ 29.90, canje S/ 5.00 → S/ 3.50 y S/ 1.50 (décimo al mayor resto)", () => {
    expect(repartirCanje(["70.00", "29.90"], "5.00")).toEqual(["3.50", "1.50"]);
  });

  it("PT-18 y PT-19 sobre las líneas: reparte el canje y recalcula base, IGV y valor unitario", () => {
    expect(
      canjeEnLineas(
        [
          { total: "70.00", cantidad: 2, afectacionIgv: "10" },
          { total: "29.90", cantidad: 1, afectacionIgv: "10" },
        ],
        "5.00",
      ),
    ).toEqual([
      {
        descuentoPuntos: "3.50",
        total: "66.50",
        baseImponible: "56.36",
        igv: "10.14",
        valorUnitario: "28.177966",
      },
      {
        descuentoPuntos: "1.50",
        total: "28.40",
        baseImponible: "24.07",
        igv: "4.33",
        valorUnitario: "24.067797",
      },
    ]);
  });

  it("el reparto suma exacto, en décimos, aunque los totales no sean múltiplos de S/ 0.10 (web)", () => {
    const partes = repartirCanje(["34.83", "12.47", "5.05"], "4.70");
    expect(partes.every((p) => /\.\d0$/.test(p))).toBe(true);
    const suma = partes.reduce((s, p) => s + Math.round(Number(p) * 100), 0);
    expect(suma).toBe(470);
  });

  it("PT-21: saldo 500 con 400 reservados; canje de 200 en caja → rechazado, disponible 100", () => {
    const movs: MovimientoPuntos[] = [{ puntos: 500, disponibleDesde: lima("2026-12-01") }];
    const s = saldoPuntos(movs, lima("2026-12-15"), 400);
    expect(s.disponible).toBe(100);
    rechaza(
      () => validarCanje({ puntos: 200, disponible: s.disponible, productos: ["100.00"] }, P),
      "PUNTOS_SALDO_INSUFICIENTE",
    );
  });

  it("PT-23: código incorrecto 5 veces, de hace 11 minutos o ya usado → rechazado", () => {
    const creado = lima("2026-12-15", "10:00:00");
    const pedido = { estado: "pedido" as const, intentos: 0, venceCodigoEn: venceCodigoEn(creado) };
    expect(pedido.venceCodigoEn).toEqual(lima("2026-12-15", "10:10:00"));
    const alRato = lima("2026-12-15", "10:05:00");

    // Correcto, a tiempo: pasa.
    expect(() => verificarCodigoCanje(pedido, true, alRato)).not.toThrow();
    // Incorrecto: cuenta un intento.
    rechaza(() => verificarCodigoCanje(pedido, false, alRato), "PUNTOS_CODIGO_INCORRECTO");
    // Tras 5 fallos, ni el correcto sirve.
    rechaza(
      () => verificarCodigoCanje({ ...pedido, intentos: 5 }, true, alRato),
      "PUNTOS_CODIGO_BLOQUEADO",
    );
    // De hace 11 minutos.
    rechaza(
      () => verificarCodigoCanje(pedido, true, lima("2026-12-15", "10:11:00")),
      "PUNTOS_CODIGO_VENCIDO",
    );
    // Ya usado.
    rechaza(
      () => verificarCodigoCanje({ ...pedido, estado: "reservado" }, true, alRato),
      "PUNTOS_CODIGO_USADO",
    );
  });

  it("PT-24: sin correo verificable no se puede pedir el código", () => {
    rechaza(() => exigirCorreoParaCanje(null), "PUNTOS_SIN_CORREO");
    expect(() => exigirCorreoParaCanje("ana@example.com")).not.toThrow();
  });
});

describe("Devolver y anular (reglas 19 a 22)", () => {
  it("PT-25: venta de S/ 159.90 (159 puntos); devuelve S/ 59.90 → revierte 59", () => {
    expect(puntosARevertir("159.90", "100.00", P)).toBe(59);
  });

  it("PT-26: tres prendas de S/ 33.30 (99 puntos), devueltas una por una → 33, 33 y 33", () => {
    expect(puntosARevertir("99.90", "66.60", P)).toBe(33);
    expect(puntosARevertir("66.60", "33.30", P)).toBe(33);
    expect(puntosARevertir("33.30", "0.00", P)).toBe(33);
  });

  it("PT-27: líneas S/ 60 y S/ 40 con canje de 250 (S/ 3 y S/ 2); devuelve la de S/ 38.00", () => {
    const canje = validarCanje({ puntos: 250, disponible: 250, productos: ["60.00", "40.00"] }, P);
    const partes = repartirCanje(["60.00", "40.00"], canje.monto);
    expect(partes).toEqual(["3.00", "2.00"]);
    const lineas = ["60.00", "40.00"].map((t, i) => lineaConCanje(t, partes[i] ?? "0", "10"));
    expect(lineas.map((l) => l.total)).toEqual(["57.00", "38.00"]);
    expect(
      puntosDeProductos(
        lineas.map((l) => l.total),
        P,
      ),
    ).toBe(95);

    // Devuelve la segunda línea completa: S/ 38.00 en dinero (su total), 100 puntos usados y 38 ganados.
    expect(
      puntosCanjeADevolver({
        puntosCanje: 250,
        montoCanje: canje.monto,
        parteLinea: "2.00",
        cantidadLinea: 1,
        cantidadYaDevuelta: 0,
        cantidadDevuelta: 1,
      }),
    ).toBe(100);
    expect(puntosARevertir("95.00", "57.00", P)).toBe(38);
  });

  it("devolución parcial de una línea con canje: nunca devuelve más puntos de los usados", () => {
    // Línea de 3 unidades con S/ 1.00 de canje (50 puntos): 16, 17 y 17.
    const base = { puntosCanje: 250, montoCanje: "5.00", parteLinea: "1.00", cantidadLinea: 3 };
    const una = puntosCanjeADevolver({ ...base, cantidadYaDevuelta: 0, cantidadDevuelta: 1 });
    const dos = puntosCanjeADevolver({ ...base, cantidadYaDevuelta: 1, cantidadDevuelta: 1 });
    const tres = puntosCanjeADevolver({ ...base, cantidadYaDevuelta: 2, cantidadDevuelta: 1 });
    expect([una, dos, tres]).toEqual([16, 17, 17]);
    expect(una + dos + tres).toBe(50);
  });

  it("PT-28: ganó 200, los canjeó y devuelve la compra que los dio → −200; +100 a los 7 días de comprar S/ 300", () => {
    const ganado = { puntos: 200, disponibleDesde: lima("2026-11-08") };
    const canjeado = { puntos: -200, disponibleDesde: lima("2026-11-10") };
    const revertido = { puntos: -200, disponibleDesde: lima("2026-11-12") };
    const movs: MovimientoPuntos[] = [ganado, canjeado, revertido];
    const s = saldoPuntos(movs, lima("2026-11-12"));
    expect(s.saldo).toBe(-200);
    expect(s.disponible).toBe(-200);
    rechaza(
      () => validarCanje({ puntos: 100, disponible: s.disponible, productos: ["500.00"] }, P),
      "PUNTOS_SALDO_INSUFICIENTE",
    );

    const compra = lima("2026-11-13");
    const gana = puntosDeProductos(["300.00"], P);
    movs.push({ puntos: gana, disponibleDesde: disponibleDesde(compra, P) });
    expect(saldoPuntos(movs, lima("2026-11-19")).disponible).toBe(-200);
    expect(saldoPuntos(movs, lima("2026-11-20")).disponible).toBe(100);
  });

  it("revertir lo ganado antes de que se libere no lo descuenta dos veces del disponible (PT-27)", () => {
    // Usó 250 (de un ajuste), ganó 95 que se liberan el 22; el 16 devuelve una línea: regresan 100
    // usados y se revierten 38 ganados, con la misma fecha de los ganados.
    const movs: MovimientoPuntos[] = [
      { puntos: 250, disponibleDesde: lima("2026-12-01") },
      { puntos: -250, disponibleDesde: lima("2026-12-15") },
      { puntos: 95, disponibleDesde: lima("2026-12-22") },
      { puntos: 100, disponibleDesde: lima("2026-12-16") },
      { puntos: -38, disponibleDesde: lima("2026-12-22") },
    ];
    expect(saldoPuntos(movs, lima("2026-12-16"))).toEqual({
      saldo: 157,
      porLiberar: 57,
      reservado: 0,
      disponible: 100,
    });
    expect(saldoPuntos(movs, lima("2026-12-22")).disponible).toBe(157);
  });

  it("PT-29: venta anulada que ganó 95 y usó 250 → revierte 95 y devuelve 250", () => {
    expect(
      anulacionPuntos([
        { tipo: "gana", puntos: 95 },
        { tipo: "canjea", puntos: -250 },
      ]),
    ).toEqual({ revertir: -95, devolverCanje: 250 });
  });

  it("anular tras una devolución parcial solo quita lo que queda", () => {
    expect(
      anulacionPuntos([
        { tipo: "gana", puntos: 95 },
        { tipo: "canjea", puntos: -250 },
        { tipo: "revierte", puntos: -38 },
        { tipo: "devuelve_canje", puntos: 100 },
      ]),
    ).toEqual({ revertir: -57, devolverCanje: 150 });
  });
});

describe("Vencer (reglas 23 a 25)", () => {
  const ultima = lima("2025-12-14", "16:00:00");

  it("PT-30: última compra 2025-12-14, saldo 800; tarea del 2026-12-14 (365 días) → no vence", () => {
    expect(
      vencimientoPuntos(
        { ultimaCompra: ultima, saldo: 800, hoy: lima("2026-12-14", "03:00:00") },
        P,
      ),
    ).toBeNull();
  });

  it("PT-31: la misma cuenta, tarea del 2026-12-15 (366 días) → vencen 800", () => {
    const v = vencimientoPuntos(
      { ultimaCompra: ultima, saldo: 800, hoy: lima("2026-12-15", "03:00:00") },
      P,
    );
    expect(v).toEqual({ puntos: -800, fecha: lima("2026-12-15", "00:00:00") });
  });

  it("PT-32: saldo −50 y 400 días sin comprar → no vence nada", () => {
    expect(
      vencimientoPuntos(
        { ultimaCompra: ultima, saldo: -50, hoy: new Date(ultima.getTime() + 400 * DIA_MS) },
        P,
      ),
    ).toBeNull();
  });

  it("PT-33: día 335 sin comprar, con correo → un aviso; el día 336 no se repite", () => {
    const dia335 = lima("2026-11-14", "03:00:00");
    const base = { ultimaCompra: ultima, saldo: 800, tieneCorreo: true };
    expect(debeAvisarVencimiento({ ...base, hoy: dia335, avisoEnviadoEn: null }, P)).toBe(true);
    expect(
      debeAvisarVencimiento(
        { ...base, hoy: lima("2026-11-13", "03:00:00"), avisoEnviadoEn: null },
        P,
      ),
    ).toBe(false);
    expect(
      debeAvisarVencimiento(
        { ...base, hoy: lima("2026-11-15", "03:00:00"), avisoEnviadoEn: dia335 },
        P,
      ),
    ).toBe(false);
    // Sin correo o sin saldo positivo, no hay aviso.
    expect(
      debeAvisarVencimiento({ ...base, tieneCorreo: false, hoy: dia335, avisoEnviadoEn: null }, P),
    ).toBe(false);
    expect(debeAvisarVencimiento({ ...base, saldo: 0, hoy: dia335, avisoEnviadoEn: null }, P)).toBe(
      false,
    );
    // Una compra nueva reinicia el plazo: un aviso viejo no cuenta para la compra nueva.
    const nueva = lima("2026-11-20");
    expect(
      debeAvisarVencimiento(
        {
          ...base,
          ultimaCompra: nueva,
          hoy: new Date(nueva.getTime() + 335 * DIA_MS),
          avisoEnviadoEn: dia335,
        },
        P,
      ),
    ).toBe(true);
  });

  it("PT-34: la tarea no corrió el 2026-12-15 y corre el 16 → vence con fecha 2026-12-15", () => {
    const v = vencimientoPuntos(
      { ultimaCompra: ultima, saldo: 800, hoy: lima("2026-12-16", "03:00:00") },
      P,
    );
    expect(v?.fecha).toEqual(lima("2026-12-15", "00:00:00"));
  });

  // Reglas 25-A y 25-B (aprobadas por Andrés el 2026-12-25). Rosa: 400 días sin comprar al regalo.
  const rosa = {
    ultimaCompra: lima("2027-01-26"),
    ultimoRegalo: lima("2028-03-01", "18:00:00"),
    saldo: 200,
  };
  const tarea = (fecha: string) => lima(fecha, "02:00:00");

  it("PT-50: regalo a quien lleva 400 días sin comprar → no vence esa noche", () => {
    expect(vencimientoPuntos({ ...rosa, hoy: tarea("2028-03-02") }, P)).toBeNull();
    // Sin el regalo, ya habría vencido.
    expect(
      vencimientoPuntos({ ...rosa, ultimoRegalo: null, hoy: tarea("2028-03-02") }, P)?.puntos,
    ).toBe(-200);
  });

  it("PT-51: el día 30 desde el regalo no vence; el día 31 vence todo el saldo", () => {
    expect(vencimientoPuntos({ ...rosa, hoy: lima("2028-03-31", "23:59:59") }, P)).toBeNull();
    expect(vencimientoPuntos({ ...rosa, saldo: 950, hoy: tarea("2028-04-01") }, P)).toEqual({
      puntos: -950,
      fecha: lima("2028-04-01", "00:00:00"),
    });
  });

  it("PT-52: el regalo no acorta un plazo normal que termina después", () => {
    const datos = { ultimaCompra: ultima, ultimoRegalo: lima("2026-06-01"), saldo: 800 };
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2026-12-14") }, P)).toBeNull();
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2026-12-15") }, P)?.fecha).toEqual(
      lima("2026-12-15", "00:00:00"),
    );
  });

  it("PT-53: la tarea corre tarde → vence con la fecha del plazo del regalo", () => {
    expect(vencimientoPuntos({ ...rosa, hoy: tarea("2028-04-03") }, P)?.fecha).toEqual(
      lima("2028-04-01", "00:00:00"),
    );
  });

  it("PT-54: con otro regalo cuenta el más reciente", () => {
    const datos = { ...rosa, ultimoRegalo: lima("2028-03-20") };
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2028-04-19") }, P)).toBeNull();
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2028-04-20") }, P)?.fecha).toEqual(
      lima("2028-04-20", "00:00:00"),
    );
  });

  it("PT-55: a quien ya pasó los 365 días se le avisa una vez por regalo", () => {
    const base = { ...rosa, tieneCorreo: true };
    const primera = tarea("2028-03-02");
    expect(debeAvisarVencimiento({ ...base, hoy: primera, avisoEnviadoEn: null }, P)).toBe(true);
    expect(
      debeAvisarVencimiento({ ...base, hoy: tarea("2028-03-03"), avisoEnviadoEn: primera }, P),
    ).toBe(false);
    // Un aviso anterior al regalo no cuenta; sin correo o ya vencido, no se avisa.
    const viejo = lima("2027-12-27");
    expect(debeAvisarVencimiento({ ...base, hoy: primera, avisoEnviadoEn: viejo }, P)).toBe(true);
    expect(
      debeAvisarVencimiento({ ...base, tieneCorreo: false, hoy: primera, avisoEnviadoEn: null }, P),
    ).toBe(false);
    expect(
      debeAvisarVencimiento({ ...base, hoy: tarea("2028-04-01"), avisoEnviadoEn: null }, P),
    ).toBe(false);
    expect(
      debeAvisarVencimiento({ ...base, ultimoRegalo: null, hoy: primera, avisoEnviadoEn: null }, P),
    ).toBe(false);
  });

  it("PT-56: avisado el día 335 y con regalo el día 340 → otro aviso recién el día 366", () => {
    const datos = {
      ultimaCompra: ultima,
      ultimoRegalo: lima("2026-11-19"),
      saldo: 800,
      tieneCorreo: true,
      avisoEnviadoEn: lima("2026-11-14", "02:00:00"),
    };
    expect(debeAvisarVencimiento({ ...datos, hoy: tarea("2026-11-20") }, P)).toBe(false);
    expect(debeAvisarVencimiento({ ...datos, hoy: tarea("2026-12-14") }, P)).toBe(false);
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2026-12-15") }, P)).toBeNull();
    expect(debeAvisarVencimiento({ ...datos, hoy: tarea("2026-12-15") }, P)).toBe(true);
    expect(vencimientoPuntos({ ...datos, hoy: tarea("2026-12-20") }, P)?.fecha).toEqual(
      lima("2026-12-20", "00:00:00"),
    );
  });
});

describe("Parámetros, ajustes, retiro e inscripción (reglas 1 a 3, 26 y 27)", () => {
  it("PT-35: el valor del punto cambia a S/ 0.03 el 2026-12-10; el canje del 2026-12-12 lo usa", () => {
    const historial: ParametrosPuntosVigencia[] = [
      { ...P, vigenteDesde: lima("2026-01-01"), vigenteHasta: lima("2026-12-10", "00:00:00") },
      {
        ...P,
        valorPunto: "0.03",
        multiploCanje: 10,
        vigenteDesde: lima("2026-12-10", "00:00:00"),
        vigenteHasta: null,
      },
    ];
    const p = parametrosPuntosVigentes(historial, lima("2026-12-12"));
    expect(p.valorPunto).toBe("0.03");
    expect(validarCanje({ puntos: 100, disponible: 500, productos: ["100.00"] }, p).monto).toBe(
      "3.00",
    );
    expect(parametrosPuntosVigentes(historial, lima("2026-12-09")).valorPunto).toBe("0.02");
    expect(parametrosPuntosVigentes([], lima("2026-12-09"))).toEqual(P);
  });

  it("PT-36: ajuste de +500 por admin con motivo / sin motivo / por una encargada", () => {
    expect(validarAjustePuntos({ puntos: 500, motivo: "  Reclamo atendido  " })).toEqual({
      puntos: 500,
      motivo: "Reclamo atendido",
    });
    rechaza(() => validarAjustePuntos({ puntos: 500, motivo: "   " }), "PUNTOS_AJUSTE_MOTIVO");
    rechaza(() => validarAjustePuntos({ puntos: 0, motivo: "x" }), "PUNTOS_AJUSTE_INVALIDO");
    rechaza(() => validarAjustePuntos({ puntos: 1.5, motivo: "x" }), "PUNTOS_AJUSTE_INVALIDO");
    expect(() => autorizar(actor("admin"), "puntos.ajustar")).not.toThrow();
    expect(() => autorizar(actor("encargada"), "puntos.ajustar", { localId: "tda1" })).toThrow(
      ErrorNoAutorizado,
    );
  });

  it("PT-37: inscribir con pasaporte (o RUC) → rechazado; DNI y carné de extranjería sí", () => {
    rechaza(
      () => validarInscripcion({ tipoDocumento: "7", aceptaTerminos: true }),
      "PUNTOS_DOCUMENTO",
    );
    rechaza(
      () => validarInscripcion({ tipoDocumento: "6", aceptaTerminos: true }),
      "PUNTOS_DOCUMENTO",
    );
    expect(() => validarInscripcion({ tipoDocumento: "1", aceptaTerminos: true })).not.toThrow();
    expect(() => validarInscripcion({ tipoDocumento: "4", aceptaTerminos: true })).not.toThrow();
  });

  it("PT-38: inscribir sin marcar los términos → rechazado", () => {
    rechaza(
      () => validarInscripcion({ tipoDocumento: "1", aceptaTerminos: false }),
      "PUNTOS_TERMINOS",
    );
  });

  it("PP-2: al retirarse se pierde el saldo positivo; un saldo negativo queda", () => {
    expect(puntosAlRetirarse(800)).toBe(-800);
    expect(puntosAlRetirarse(-50)).toBe(0);
    expect(puntosAlRetirarse(0)).toBe(0);
  });

  it("los parámetros por defecto son válidos y los absurdos se rechazan", () => {
    expect(() => validarParametrosPuntos(P)).not.toThrow();
    rechaza(
      () => validarParametrosPuntos({ ...P, topePorcentaje: 0 }),
      "PUNTOS_PARAMETROS_INVALIDOS",
    );
    rechaza(
      () => validarParametrosPuntos({ ...P, valorPunto: "-0.02" }),
      "PUNTOS_PARAMETROS_INVALIDOS",
    );
    rechaza(
      () => validarParametrosPuntos({ ...P, minimoCanje: 102 }),
      "PUNTOS_PARAMETROS_INVALIDOS",
    );
    // El valor del múltiplo debe ser un múltiplo de S/ 0.10 (5 × S/ 0.03 = S/ 0.15 no lo es).
    rechaza(
      () => validarParametrosPuntos({ ...P, valorPunto: "0.03" }),
      "PUNTOS_PARAMETROS_INVALIDOS",
    );
    expect(() =>
      validarParametrosPuntos({ ...P, valorPunto: "0.03", multiploCanje: 10 }),
    ).not.toThrow();
  });
});

describe("Indicadores (sección 7)", () => {
  it("pasivo = saldo positivo vivo × valor del punto; costo = suma de lo canjeado", () => {
    expect(pasivoDePuntos(12_345, P)).toBe("246.90");
    expect(costoDelPrograma(["5.00", "9.90", "48.00"])).toBe("62.90");
  });
});

function actor(rol: Rol): Actor {
  return { id: "u-1", rol, locales: ["tda1"], activo: true, vigenteHasta: null };
}

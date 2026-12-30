// Seguimiento y campañas del CRM (docs/modulos/crm.md, sección 13; aprobada el 2026-12-16): las
// reglas puras de los casos CS. Los de base de datos (CS-03, CS-07, CS-08, CS-24, CS-25) van en la
// integración de la 8.3c.
import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import type { CompraCrm } from "./reglas";
import {
  cerradaATiempo,
  clientesEnCampanasCruzadas,
  comprasEnVentanas,
  costoRegalo,
  debeCorrerRecordatorio,
  elegirAsignada,
  resultadoCampana,
  separarControl,
  tareasQueDescarta,
  validarCerrarTarea,
  validarMotivoTarea,
  validarPuntosRegalo,
  validarRecordatorio,
  validarVentanaMedicion,
  venceElTarea,
  ventanasDeRecordatorio,
  type CandidataTarea,
} from "./seguimiento";

const codigo = (f: () => unknown) => {
  try {
    f();
  } catch (error) {
    if (error instanceof ErrorDeNegocio) return error.codigo;
    throw error;
  }
  return null;
};

const lima = (dia: string, hora = "12:00") => new Date(`${dia}T${hora}:00-05:00`);

describe("tareas (S1 a S7)", () => {
  it("CS-02: un motivo de 4 caracteres se rechaza; de 5 a 200 vale", () => {
    expect(codigo(() => validarMotivoTarea("Hola"))).toBe("MOTIVO_TAREA_INVALIDO");
    expect(validarMotivoTarea("  Avisar talla 42  ")).toBe("Avisar talla 42");
    expect(codigo(() => validarMotivoTarea("x".repeat(201)))).toBe("MOTIVO_TAREA_INVALIDO");
    expect(validarMotivoTarea("x".repeat(200))).toHaveLength(200);
  });

  it("CS-05: una tarea hecha o descartada no se cierra otra vez", () => {
    expect(codigo(() => validarCerrarTarea("hecha"))).toBe("TAREA_CERRADA");
    expect(codigo(() => validarCerrarTarea("descartada"))).toBe("TAREA_CERRADA");
    expect(codigo(() => validarCerrarTarea("pendiente"))).toBeNull();
  });

  it("CS-06: cerrada al día siguiente del límite cuenta como tarde; el mismo día, a tiempo", () => {
    expect(cerradaATiempo("2026-12-15", lima("2026-12-16", "09:00"))).toBe(false);
    expect(cerradaATiempo("2026-12-15", lima("2026-12-15", "23:59"))).toBe(true);
  });

  it("CS-04: «Pidió no recibir mensajes» descarta las de campaña y recordatorio, no las manuales", () => {
    const tareas = [
      { id: "a", origen: "campana" as const, estado: "pendiente" as const },
      { id: "b", origen: "manual" as const, estado: "pendiente" as const },
      { id: "c", origen: "recordatorio" as const, estado: "pendiente" as const },
      { id: "d", origen: "campana" as const, estado: "hecha" as const },
    ];
    expect(tareasQueDescarta("no_contactar", tareas)).toEqual(["a", "c"]);
    expect(tareasQueDescarta("numero_equivocado", tareas)).toEqual(["a", "c"]);
    expect(tareasQueDescarta("respondio", tareas)).toEqual([]);
  });
});

describe("a quién va la tarea (S8)", () => {
  const SM = "local-sm";
  const SU = "local-su";
  const persona = (
    id: string,
    rol: CandidataTarea["rol"],
    locales: string[],
    pendientes: number,
  ): CandidataTarea => ({ id, nombre: id, rol, locales, pendientes });

  it("CS-10: en su tienda principal, la que tiene menos pendientes", () => {
    const r = elegirAsignada({
      canalPrincipal: "tienda",
      localPrincipal: SM,
      roles: ["vendedora", "encargada"],
      candidatas: [
        persona("Vero", "vendedora", [SM], 3),
        persona("Ana", "vendedora", [SM], 1),
        persona("Sara", "vendedora", [SU], 0),
      ],
    });
    expect(r).toBe("Ana");
  });

  it("empate de pendientes: orden alfabético", () => {
    const r = elegirAsignada({
      canalPrincipal: "tienda",
      localPrincipal: SM,
      roles: ["vendedora"],
      candidatas: [persona("Vero", "vendedora", [SM], 1), persona("Ana", "vendedora", [SM], 1)],
    });
    expect(r).toBe("Ana");
  });

  it("FB-03: canal principal Facebook: también la recibe ventas_online", () => {
    const r = elegirAsignada({
      canalPrincipal: "facebook",
      localPrincipal: SM,
      roles: ["vendedora"],
      candidatas: [persona("Ana", "vendedora", [SM], 0), persona("Lu", "ventas_online", [], 9)],
    });
    expect(r).toBe("Lu");
  });

  it("CS-11: canal principal WhatsApp: la recibe ventas_online", () => {
    const r = elegirAsignada({
      canalPrincipal: "whatsapp",
      localPrincipal: SM,
      roles: ["vendedora"],
      candidatas: [persona("Ana", "vendedora", [SM], 0), persona("Lu", "ventas_online", [], 9)],
    });
    expect(r).toBe("Lu");
  });

  it("CS-12: nadie activo de los roles elegidos en su tienda: sin asignar", () => {
    const r = elegirAsignada({
      canalPrincipal: "tienda",
      localPrincipal: SM,
      roles: ["vendedora"],
      candidatas: [persona("Sara", "vendedora", [SU], 0), persona("Eli", "encargada", [SM], 0)],
    });
    expect(r).toBeNull();
  });
});

describe("recordatorios de temporada (S10 a S13)", () => {
  const vueltaAlCole = {
    mesDesde: 2,
    mesHasta: 3,
    avisoDia: 20,
    avisoMes: 1,
    diasParaHacer: 14,
  };

  it("CS-13: aviso 2027-01-20 con 14 días: fecha límite 2027-02-03", () => {
    expect(venceElTarea("2027-01-20", 14)).toBe("2027-02-03");
  });

  it("CS-13 a CS-15: cuentan febrero y marzo de 2025 y 2026, no los de 2024", () => {
    const ventanas = ventanasDeRecordatorio(vueltaAlCole, 2027);
    expect(ventanas).toEqual([
      { desde: "2026-02-01", hasta: "2026-03-31" },
      { desde: "2025-02-01", hasta: "2025-03-31" },
    ]);
    const compra = (dia: string, neto: number) => ({ fecha: lima(dia), unidadesNetas: neto });
    expect(comprasEnVentanas([compra("2026-03-05", 2)], ventanas)).toBe(true);
    expect(comprasEnVentanas([compra("2025-02-10", 1)], ventanas)).toBe(true);
    expect(comprasEnVentanas([compra("2024-03-01", 1)], ventanas)).toBe(false);
  });

  it("CS-16: lo comprado y devuelto completo (unidades netas 0) no cuenta", () => {
    const ventanas = ventanasDeRecordatorio(vueltaAlCole, 2027);
    expect(comprasEnVentanas([{ fecha: lima("2026-03-05"), unidadesNetas: 0 }], ventanas)).toBe(
      false,
    );
  });

  it("una temporada que cruza el año (diciembre a febrero) toma las dos últimas ya cerradas", () => {
    const verano = { ...vueltaAlCole, mesDesde: 12, mesHasta: 2, avisoDia: 1, avisoMes: 11 };
    expect(ventanasDeRecordatorio(verano, 2027)).toEqual([
      { desde: "2026-12-01", hasta: "2027-02-28" },
      { desde: "2025-12-01", hasta: "2026-02-28" },
    ]);
  });

  it("si el aviso cae después de la temporada, la de ese mismo año ya cuenta", () => {
    const tardio = { ...vueltaAlCole, avisoDia: 15, avisoMes: 5 };
    expect(ventanasDeRecordatorio(tardio, 2027)).toEqual([
      { desde: "2027-02-01", hasta: "2027-03-31" },
      { desde: "2026-02-01", hasta: "2026-03-31" },
    ]);
  });

  it("CS-17: el 21/01 corre si el 20 no corrió; el 22 ya no repite; antes del 20, no", () => {
    expect(debeCorrerRecordatorio(vueltaAlCole, "2027-01-19", [])).toBeNull();
    expect(debeCorrerRecordatorio(vueltaAlCole, "2027-01-21", [2026])).toEqual({
      anio: 2027,
      aviso: "2027-01-20",
    });
    expect(debeCorrerRecordatorio(vueltaAlCole, "2027-01-22", [2026, 2027])).toBeNull();
  });

  it("S12: un recordatorio creado después de su aviso corre recién el año siguiente", () => {
    expect(
      debeCorrerRecordatorio(vueltaAlCole, "2027-03-01", [], { creadoEl: "2027-02-10" }),
    ).toBeNull();
    expect(
      debeCorrerRecordatorio(vueltaAlCole, "2028-01-20", [], { creadoEl: "2027-02-10" }),
    ).toEqual({ anio: 2028, aviso: "2028-01-20" });
  });

  it("un 29 de febrero en un año no bisiesto avisa el 28", () => {
    const bisiesto = { ...vueltaAlCole, avisoDia: 29, avisoMes: 2 };
    expect(debeCorrerRecordatorio(bisiesto, "2027-02-28", [])).toEqual({
      anio: 2027,
      aviso: "2027-02-28",
    });
  });

  it("valida meses, día del aviso y días para hacerlo", () => {
    expect(codigo(() => validarRecordatorio({ ...vueltaAlCole, mesDesde: 13 }))).toBe(
      "RECORDATORIO_INVALIDO",
    );
    expect(codigo(() => validarRecordatorio({ ...vueltaAlCole, avisoDia: 31, avisoMes: 4 }))).toBe(
      "RECORDATORIO_INVALIDO",
    );
    expect(codigo(() => validarRecordatorio({ ...vueltaAlCole, diasParaHacer: 0 }))).toBe(
      "RECORDATORIO_INVALIDO",
    );
    expect(codigo(() => validarRecordatorio(vueltaAlCole))).toBeNull();
  });
});

describe("campañas y regalo (S14 a S22)", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${String(i).padStart(3, "0")}`);
  // Un «azar» fijo para la prueba: siempre el primero que queda.
  const primero = () => 0;

  it("CS-20: con 120 clientes, 12 al control y 108 al objetivo, sin repetir ni perder a nadie", () => {
    const r = separarControl(ids(120), { porcentaje: 10, minimo: 50, azar: Math.random });
    expect(r.control).toHaveLength(12);
    expect(r.objetivo).toHaveLength(108);
    expect(new Set([...r.control, ...r.objetivo]).size).toBe(120);
  });

  it("CS-21: con 49 no hay control", () => {
    const r = separarControl(ids(49), { porcentaje: 10, minimo: 50, azar: primero });
    expect(r.control).toHaveLength(0);
    expect(r.objetivo).toHaveLength(49);
  });

  it("con 55, el 10 % redondea hacia abajo: 5", () => {
    expect(separarControl(ids(55), { porcentaje: 10, minimo: 50, azar: primero }).control).toEqual([
      "c000",
      "c001",
      "c002",
      "c003",
      "c004",
    ]);
  });

  it("CS-22: costo del regalo; borrador con 45 inscritos y lanzamiento con 40", () => {
    expect(costoRegalo({ puntos: 200, valorPunto: "0.02", clientes: 45 })).toBe("180.00");
    expect(costoRegalo({ puntos: 200, valorPunto: "0.02", clientes: 40 })).toBe("160.00");
  });

  it("CS-23: 501 puntos con tope 500 se rechaza; 1 y 500 valen; 0 no", () => {
    expect(codigo(() => validarPuntosRegalo(501, 500))).toBe("REGALO_INVALIDO");
    expect(codigo(() => validarPuntosRegalo(0, 500))).toBe("REGALO_INVALIDO");
    expect(codigo(() => validarPuntosRegalo(1.5, 500))).toBe("REGALO_INVALIDO");
    expect(codigo(() => validarPuntosRegalo(500, 500))).toBeNull();
    expect(codigo(() => validarPuntosRegalo(1, 500))).toBeNull();
  });

  it("SG-P4: la ventana de medición va de 7 a 90 días", () => {
    expect(codigo(() => validarVentanaMedicion(6))).toBe("VENTANA_INVALIDA");
    expect(codigo(() => validarVentanaMedicion(91))).toBe("VENTANA_INVALIDA");
    expect(codigo(() => validarVentanaMedicion(30))).toBeNull();
  });

  it("CS-26: quien está en una campaña cuya medición se cruza queda fuera de la nueva", () => {
    const lanzadas = [
      {
        clientes: ["rosa", "luis"],
        lanzadaEl: "2026-12-16",
        ventanaDias: 30, // mide hasta el 2027-01-15
      },
      { clientes: ["ana"], lanzadaEl: "2026-10-01", ventanaDias: 30 },
    ];
    expect(
      clientesEnCampanasCruzadas(lanzadas, { lanzadaEl: "2027-01-10", ventanaDias: 30 }),
    ).toEqual(new Set(["rosa", "luis"]));
    expect(
      clientesEnCampanasCruzadas(lanzadas, { lanzadaEl: "2027-01-16", ventanaDias: 30 }),
    ).toEqual(new Set());
  });
});

describe("medición (S23 y S24)", () => {
  const compra = (dia: string, neto = "100.00"): CompraCrm => ({
    ventaId: `v-${dia}`,
    fecha: lima(dia),
    canal: "tienda",
    localId: "sm",
    neto,
  });
  const base = { lanzadaEl: "2026-12-16", ventanaDias: 30 };

  it("CS-27: 27 de 108 y 2 de 12: 25.0 %, 16.7 % y +8.3 puntos", () => {
    const objetivo = Array.from({ length: 108 }, (_, i) => ({
      clienteId: `o${i}`,
      compras: i < 27 ? [compra("2026-12-20")] : [],
    }));
    const control = Array.from({ length: 12 }, (_, i) => ({
      clienteId: `k${i}`,
      compras: i < 2 ? [compra("2026-12-20")] : [],
    }));
    const r = resultadoCampana({ ...base, objetivo, control });
    expect(r.objetivo).toMatchObject({ clientes: 108, volvieron: 27, tasa: "25.0" });
    expect(r.control).toMatchObject({ clientes: 12, volvieron: 2, tasa: "16.7" });
    expect(r.diferencia).toBe("8.3");
    expect(r.objetivo.venta).toBe("2700.00");
    expect(r.objetivo.ventaPorCliente).toBe("25.00");
  });

  it("CS-28: el último día de la ventana cuenta; el siguiente no; antes del lanzamiento tampoco", () => {
    const uno = (dia: string) =>
      resultadoCampana({
        ...base,
        objetivo: [{ clienteId: "a", compras: [compra(dia)] }],
        control: [],
      }).objetivo.volvieron;
    // 2026-12-16 + 30 días = 2027-01-15.
    expect(uno("2027-01-15")).toBe(1);
    expect(uno("2027-01-16")).toBe(0);
    expect(uno("2026-12-15")).toBe(0);
    expect(uno("2026-12-16")).toBe(1);
  });

  it("CS-29: las compras que llegan ya son las de la regla 1: una devuelta completa no está", () => {
    // `comprasDelCliente` ya la quitó: el cliente llega sin compras.
    const r = resultadoCampana({
      ...base,
      objetivo: [{ clienteId: "a", compras: [] }],
      control: [],
    });
    expect(r.objetivo.volvieron).toBe(0);
  });

  it("sin control no hay comparación", () => {
    const r = resultadoCampana({
      ...base,
      objetivo: [{ clienteId: "a", compras: [compra("2026-12-20")] }],
      control: [],
    });
    expect(r.control.tasa).toBeNull();
    expect(r.diferencia).toBeNull();
  });
});

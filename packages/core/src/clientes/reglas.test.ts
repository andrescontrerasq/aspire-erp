import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  darConsentimientoFechaNacimiento,
  darConsentimientoMarketing,
  detectarDuplicados,
  diferenciasContacto,
  esquemaClienteRapido,
  exigirDocumentoEditable,
  guardarFechaNacimiento,
  normalizarNombre,
  normalizarTelefono,
  retirarConsentimientoFechaNacimiento,
  retirarConsentimientoMarketing,
  validarListaAsignable,
  type ClienteParaDuplicados,
  type EstadoConsentimientos,
} from ".";

// docs/modulos/clientes.md, sección 10, entrega 1 (casos aprobados por Andrés el 2026-12-09).
const RUC = "20601234565";
const AHORA = new Date("2026-12-09T15:00:00Z"); // 10:00 en Lima

function mensajes(datos: unknown): string[] {
  const r = esquemaClienteRapido.safeParse(datos);
  return r.success ? [] : r.error.issues.map((i) => i.message);
}

function codigoDe(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ErrorDeNegocio ? e.codigo : "OTRO";
  }
}

const SIN_CONSENTIMIENTOS: EstadoConsentimientos = {
  aceptaMarketing: false,
  consentimientoEn: null,
  fechaNacimiento: null,
  consienteFechaNacimiento: false,
  consentimientoFechaNacimientoEn: null,
};

describe("documento y formatos (casos 1 a 6)", () => {
  const base = { tipoDocumento: "1", numeroDocumento: "12345678", nombre: "Rosa Pérez" };

  it("1. DNI de 8 dígitos", () => {
    expect(mensajes(base)).toEqual([]);
    expect(mensajes({ ...base, numeroDocumento: "1234567" })).not.toEqual([]);
    expect(mensajes({ ...base, numeroDocumento: "123456789" })).not.toEqual([]);
    expect(mensajes({ ...base, numeroDocumento: "1234567A" })).not.toEqual([]);
  });

  it("2. RUC con dígito verificador y dirección fiscal obligatoria", () => {
    const ruc = { tipoDocumento: "6", numeroDocumento: RUC, nombre: "Club SAC" };
    expect(mensajes({ ...ruc, direccion: "Av. Lima 123" })).toEqual([]);
    expect(
      mensajes({ ...ruc, numeroDocumento: "20601234566", direccion: "Av. Lima 123" }),
    ).not.toEqual([]);
    expect(mensajes(ruc).join(" ")).toMatch(/dirección fiscal/);
  });

  it("3. carné y pasaporte: de 4 a 12 letras o números, sin espacios", () => {
    expect(mensajes({ ...base, tipoDocumento: "7", numeroDocumento: "ab12" })).toEqual([]);
    expect(mensajes({ ...base, tipoDocumento: "7", numeroDocumento: "ab1" })).not.toEqual([]);
    expect(mensajes({ ...base, tipoDocumento: "4", numeroDocumento: "A".repeat(13) })).not.toEqual(
      [],
    );
    expect(mensajes({ ...base, tipoDocumento: "4", numeroDocumento: "AB 12" })).not.toEqual([]);
  });

  it("4. el número se guarda recortado y en mayúsculas", () => {
    const r = esquemaClienteRapido.parse({
      ...base,
      tipoDocumento: "7",
      numeroDocumento: " ab12cd ",
    });
    expect(r.numeroDocumento).toBe("AB12CD");
  });

  it("5. nombre de 2 a 200 caracteres con los espacios juntados", () => {
    expect(mensajes({ ...base, nombre: "R" })).not.toEqual([]);
    expect(esquemaClienteRapido.parse({ ...base, nombre: "  Rosa   Pérez " }).nombre).toBe(
      "Rosa Pérez",
    );
  });

  it("6. teléfono y correo opcionales con su formato", () => {
    expect(mensajes({ ...base, telefono: "987 654 321" })).toEqual([]);
    expect(mensajes({ ...base, telefono: "+51 987654321" })).toEqual([]);
    expect(mensajes({ ...base, telefono: "98a" })).not.toEqual([]);
    expect(mensajes({ ...base, email: "a@b" })).not.toEqual([]);
    expect(mensajes({ ...base, email: "a@b.pe" })).toEqual([]);
    const vacio = esquemaClienteRapido.parse({ ...base, email: "  ", telefono: "" });
    expect(vacio.email).toBeNull();
    expect(vacio.telefono).toBeNull();
  });
});

describe("normalización (casos 7 y 8)", () => {
  it("7. teléfono: solo dígitos y sin el 51 de un número de 11 dígitos", () => {
    expect(normalizarTelefono("+51 987-654-321")).toBe("987654321");
    expect(normalizarTelefono("51987654321")).toBe("987654321");
    expect(normalizarTelefono("987654321")).toBe("987654321");
    expect(normalizarTelefono("5198765432")).toBe("5198765432");
  });

  it("8. nombre: sin tildes, en minúsculas y con los espacios juntados", () => {
    expect(normalizarNombre("José  Núñez")).toBe("jose nunez");
    expect(normalizarNombre("JOSE NUNEZ")).toBe(normalizarNombre("jose  núñez"));
  });
});

describe("consentimiento de marketing (casos 9, 10 y 15)", () => {
  it("9. activar guarda la fecha del consentimiento", () => {
    const r = darConsentimientoMarketing(SIN_CONSENTIMIENTOS, AHORA);
    expect(r.aceptaMarketing).toBe(true);
    expect(r.consentimientoEn).toEqual(AHORA);
  });

  it("9. activarlo otra vez conserva la fecha original", () => {
    const antes = darConsentimientoMarketing(SIN_CONSENTIMIENTOS, AHORA);
    const despues = darConsentimientoMarketing(antes, new Date("2027-01-01T00:00:00Z"));
    expect(despues.consentimientoEn).toEqual(AHORA);
  });

  it("10. retirar vuelve a falso y borra la fecha", () => {
    const r = retirarConsentimientoMarketing(
      darConsentimientoMarketing(SIN_CONSENTIMIENTOS, AHORA),
    );
    expect(r.aceptaMarketing).toBe(false);
    expect(r.consentimientoEn).toBeNull();
  });

  it("15. retirar marketing no toca la fecha de nacimiento", () => {
    let e = darConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS, AHORA);
    e = guardarFechaNacimiento(e, "1990-05-17", AHORA);
    e = darConsentimientoMarketing(e, AHORA);
    const r = retirarConsentimientoMarketing(e);
    expect(r.fechaNacimiento).toBe("1990-05-17");
    expect(r.consienteFechaNacimiento).toBe(true);
  });
});

describe("fecha de nacimiento y su consentimiento (casos 11 a 15)", () => {
  it("11. con su consentimiento se guarda", () => {
    const e = darConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS, AHORA);
    expect(e.consentimientoFechaNacimientoEn).toEqual(AHORA);
    const r = guardarFechaNacimiento(e, "1990-05-17", AHORA);
    expect(r.fechaNacimiento).toBe("1990-05-17");
  });

  it("11. sin consentimiento no se guarda", () => {
    expect(codigoDe(() => guardarFechaNacimiento(SIN_CONSENTIMIENTOS, "1990-05-17", AHORA))).toBe(
      "CONSENTIMIENTO_REQUERIDO",
    );
  });

  it("12. retirar el consentimiento borra la fecha y la fecha del consentimiento", () => {
    let e = darConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS, AHORA);
    e = guardarFechaNacimiento(e, "1990-05-17", AHORA);
    const r = retirarConsentimientoFechaNacimiento(e);
    expect(r.fechaNacimiento).toBeNull();
    expect(r.consienteFechaNacimiento).toBe(false);
    expect(r.consentimientoFechaNacimientoEn).toBeNull();
  });

  it("13. retirar lo que no estaba dado no cambia nada ni es error", () => {
    expect(retirarConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS)).toEqual(SIN_CONSENTIMIENTOS);
    expect(retirarConsentimientoMarketing(SIN_CONSENTIMIENTOS)).toEqual(SIN_CONSENTIMIENTOS);
  });

  it("14. la fecha no puede ser futura, anterior a 1900 ni inexistente (límites)", () => {
    const e = darConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS, AHORA);
    // Hoy en Lima es 2026-12-09.
    expect(codigoDe(() => guardarFechaNacimiento(e, "2026-12-10", AHORA))).toBe("FECHA_INVALIDA");
    expect(codigoDe(() => guardarFechaNacimiento(e, "1899-12-31", AHORA))).toBe("FECHA_INVALIDA");
    expect(codigoDe(() => guardarFechaNacimiento(e, "2020-02-30", AHORA))).toBe("FECHA_INVALIDA");
    expect(codigoDe(() => guardarFechaNacimiento(e, "17/05/1990", AHORA))).toBe("FECHA_INVALIDA");
    expect(guardarFechaNacimiento(e, "1900-01-01", AHORA).fechaNacimiento).toBe("1900-01-01");
    expect(guardarFechaNacimiento(e, "2026-12-09", AHORA).fechaNacimiento).toBe("2026-12-09");
  });

  it("14. «hoy» es el día de Lima, no el de UTC", () => {
    const e = darConsentimientoFechaNacimiento(SIN_CONSENTIMIENTOS, AHORA);
    // 2026-12-10 02:00 UTC todavía es 2026-12-09 21:00 en Lima.
    const tarde = new Date("2026-12-10T02:00:00Z");
    expect(guardarFechaNacimiento(e, "2026-12-09", tarde).fechaNacimiento).toBe("2026-12-09");
    expect(codigoDe(() => guardarFechaNacimiento(e, "2026-12-10", tarde))).toBe("FECHA_INVALIDA");
  });

  it("15. retirar el consentimiento de la fecha no toca el de marketing", () => {
    let e = darConsentimientoMarketing(SIN_CONSENTIMIENTOS, AHORA);
    e = darConsentimientoFechaNacimiento(e, AHORA);
    const r = retirarConsentimientoFechaNacimiento(e);
    expect(r.aceptaMarketing).toBe(true);
    expect(r.consentimientoEn).toEqual(AHORA);
  });
});

describe("duplicados (casos 16 a 20)", () => {
  const rosa: ClienteParaDuplicados = {
    id: "c1",
    tipoDocumento: "1",
    numeroDocumento: "12345678",
    nombre: "Rosa Pérez",
    telefono: "987 654 321",
    activo: true,
  };
  const nueva = {
    tipoDocumento: "6",
    numeroDocumento: "10123456789",
    nombre: "Otra Persona",
    telefono: null,
  } as const;

  it("16. mismo teléfono normalizado en otra ficha con otro documento: aviso", () => {
    const r = detectarDuplicados(
      { ...nueva, numeroDocumento: "20601234565", telefono: "+51987654321" },
      [rosa],
    );
    expect(r.avisos).toEqual([{ tipo: "TELEFONO_REPETIDO", clienteId: "c1" }]);
  });

  it("16. en la misma ficha (al editarla) no hay aviso", () => {
    const r = detectarDuplicados(
      {
        id: "c1",
        tipoDocumento: "1",
        numeroDocumento: "12345678",
        nombre: "Rosa Pérez",
        telefono: "987654321",
      },
      [rosa],
    );
    expect(r.avisos).toEqual([]);
    expect(r.documentoExistente).toBeNull();
  });

  it("17. DNI y RUC de persona natural con ese DNI: aviso en los dos sentidos", () => {
    const ruc: ClienteParaDuplicados = {
      ...rosa,
      id: "c2",
      tipoDocumento: "6",
      numeroDocumento: "10123456789",
      telefono: null,
    };
    const comoDni = detectarDuplicados(
      { tipoDocumento: "1", numeroDocumento: "12345678", nombre: "Otro Nombre", telefono: null },
      [ruc],
    );
    expect(comoDni.avisos).toEqual([{ tipo: "DNI_Y_RUC_PERSONA", clienteId: "c2" }]);
    const comoRuc = detectarDuplicados(
      { tipoDocumento: "6", numeroDocumento: "10123456789", nombre: "Otro Nombre", telefono: null },
      [rosa],
    );
    expect(comoRuc.avisos).toEqual([{ tipo: "DNI_Y_RUC_PERSONA", clienteId: "c1" }]);
  });

  it("17. un RUC que empieza con 20 no avisa", () => {
    const r = detectarDuplicados(
      { tipoDocumento: "6", numeroDocumento: "20123456789", nombre: "Empresa SAC", telefono: null },
      [rosa],
    );
    expect(r.avisos).toEqual([]);
  });

  it("18. mismo nombre normalizado con otro documento: aviso; nombres distintos, nada", () => {
    const igual = detectarDuplicados(
      { tipoDocumento: "1", numeroDocumento: "87654321", nombre: "ROSA  PEREZ", telefono: null },
      [rosa],
    );
    expect(igual.avisos).toEqual([{ tipo: "NOMBRE_REPETIDO", clienteId: "c1" }]);
    const distinto = detectarDuplicados(
      {
        tipoDocumento: "1",
        numeroDocumento: "87654321",
        nombre: "Rosa Pérez Díaz",
        telefono: null,
      },
      [rosa],
    );
    expect(distinto.avisos).toEqual([]);
  });

  it("19. una ficha desactivada cuenta para los avisos y para «documento ya existe»", () => {
    const inactiva = { ...rosa, activo: false };
    const aviso = detectarDuplicados(
      { ...nueva, numeroDocumento: "20601234565", telefono: "987654321" },
      [inactiva],
    );
    expect(aviso.avisos).toHaveLength(1);
    const mismoDocumento = detectarDuplicados(
      { tipoDocumento: "1", numeroDocumento: "12345678", nombre: "Rosa", telefono: null },
      [inactiva],
    );
    expect(mismoDocumento.documentoExistente).toEqual({ id: "c1", activo: false });
  });

  it("19. el mismo número con otro tipo de documento no es la misma ficha", () => {
    const r = detectarDuplicados(
      { tipoDocumento: "7", numeroDocumento: "12345678", nombre: "Alguien", telefono: null },
      [rosa],
    );
    expect(r.documentoExistente).toBeNull();
  });

  it("20. sin teléfono nunca avisa por teléfono", () => {
    const sinTelefono = { ...rosa, telefono: null };
    const r = detectarDuplicados(
      { tipoDocumento: "1", numeroDocumento: "87654321", nombre: "Alguien Más", telefono: null },
      [sinTelefono],
    );
    expect(r.avisos).toEqual([]);
    const vacio = detectarDuplicados(
      { tipoDocumento: "1", numeroDocumento: "87654321", nombre: "Alguien Más", telefono: "  " },
      [{ ...rosa, telefono: "" }],
    );
    expect(vacio.avisos).toEqual([]);
  });

  it("VARIOS nunca genera avisos", () => {
    const varios = {
      ...rosa,
      id: "v",
      tipoDocumento: "0",
      numeroDocumento: "00000000",
      nombre: "Rosa Pérez",
    } as const;
    const r = detectarDuplicados(
      {
        tipoDocumento: "1",
        numeroDocumento: "87654321",
        nombre: "Rosa Pérez",
        telefono: "987654321",
      },
      [varios],
    );
    expect(r.avisos).toEqual([]);
  });
});

describe("lista asignable (caso 21)", () => {
  it("lista de cliente y activa: permitida", () => {
    expect(() => validarListaAsignable({ tipo: "cliente", activo: true })).not.toThrow();
  });

  it("quitar la lista (null): permitido", () => {
    expect(() => validarListaAsignable(null)).not.toThrow();
  });

  it("la lista base no se asigna", () => {
    expect(codigoDe(() => validarListaAsignable({ tipo: "base", activo: true }))).toBe(
      "LISTA_NO_ASIGNABLE",
    );
  });

  it("una lista inactiva no se asigna", () => {
    expect(codigoDe(() => validarListaAsignable({ tipo: "cliente", activo: false }))).toBe(
      "LISTA_NO_ASIGNABLE",
    );
  });
});

describe("cambios de contacto (casos 22 a 24)", () => {
  const antes = { telefono: "987654321", email: "rosa@correo.pe", direccion: "Av. Lima 123" };

  it("22. cambiar el teléfono genera una entrada con anterior y nuevo", () => {
    expect(diferenciasContacto(antes, { ...antes, telefono: "999111222" })).toEqual([
      { campo: "telefono", valorAnterior: "987654321", valorNuevo: "999111222" },
    ]);
  });

  it("22. dejarlo igual no genera nada", () => {
    expect(diferenciasContacto(antes, { ...antes })).toEqual([]);
  });

  it("23. de vacío a valor y de valor a vacío son cambios", () => {
    expect(diferenciasContacto({ ...antes, email: null }, antes)).toEqual([
      { campo: "email", valorAnterior: null, valorNuevo: "rosa@correo.pe" },
    ]);
    expect(diferenciasContacto(antes, { ...antes, direccion: null })).toEqual([
      { campo: "direccion", valorAnterior: "Av. Lima 123", valorNuevo: null },
    ]);
  });

  it("24. tres campos a la vez generan tres entradas, en orden", () => {
    const r = diferenciasContacto(antes, { telefono: "1", email: "a@b.pe", direccion: "Calle 1" });
    expect(r.map((c) => c.campo)).toEqual(["telefono", "email", "direccion"]);
  });
});

describe("documento editable (caso 25)", () => {
  it("sin ventas ni pedidos se puede editar", () => {
    expect(() =>
      exigirDocumentoEditable({ tieneVentas: false, tienePedidos: false }),
    ).not.toThrow();
  });

  it("con una venta o un pedido no", () => {
    expect(
      codigoDe(() => exigirDocumentoEditable({ tieneVentas: true, tienePedidos: false })),
    ).toBe("DOCUMENTO_NO_EDITABLE");
    expect(
      codigoDe(() => exigirDocumentoEditable({ tieneVentas: false, tienePedidos: true })),
    ).toBe("DOCUMENTO_NO_EDITABLE");
  });
});

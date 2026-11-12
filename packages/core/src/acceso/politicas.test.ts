import { describe, expect, it } from "vitest";
import {
  LIMITES_ACCESO,
  correoInterno,
  crearLimitador,
  esCorreoInterno,
  esquemaClave,
  esquemaPin,
  esquemaUsuario,
  estaBloqueado,
  estadoSesion,
  identificarCredencial,
  registrarFallo,
  type EstadoIntentos,
} from ".";

const AHORA = new Date("2026-11-11T15:00:00Z");
const minutos = (n: number) => n * 60_000;
const despues = (ms: number) => new Date(AHORA.getTime() + ms);

describe("identificarCredencial", () => {
  it("con @ es un correo; sin @ es un usuario", () => {
    expect(identificarCredencial("mrojas")).toEqual({ tipo: "usuario", valor: "mrojas" });
    expect(identificarCredencial("m.rojas@gmail.com")).toEqual({
      tipo: "email",
      valor: "m.rojas@gmail.com",
    });
  });

  it("ignora espacios y mayúsculas", () => {
    expect(identificarCredencial("  MRojas ")).toEqual({ tipo: "usuario", valor: "mrojas" });
    expect(identificarCredencial(" M.Rojas@Gmail.com ")).toEqual({
      tipo: "email",
      valor: "m.rojas@gmail.com",
    });
  });
});

describe("correo interno para quien no tiene correo", () => {
  it("se arma con el usuario y un dominio que no existe", () => {
    expect(correoInterno("mrojas")).toBe("mrojas@sin-correo.aspire.invalid");
    expect(esCorreoInterno("mrojas@sin-correo.aspire.invalid")).toBe(true);
    expect(esCorreoInterno("mrojas@gmail.com")).toBe(false);
  });

  it("no sirve para entrar: identificarCredencial lo trata como correo, y el login lo rechaza", () => {
    expect(identificarCredencial("mrojas@sin-correo.aspire.invalid").tipo).toBe("email");
  });
});

describe("esquemas de entrada", () => {
  it("usuario: 3 a 30 caracteres en minúscula, números, punto o guion bajo", () => {
    expect(esquemaUsuario.safeParse("m.rojas_2").success).toBe(true);
    expect(esquemaUsuario.safeParse("mr").success).toBe(false);
    expect(esquemaUsuario.safeParse("m rojas").success).toBe(false);
    expect(esquemaUsuario.safeParse("MRojas").success).toBe(false);
    expect(esquemaUsuario.safeParse("a".repeat(31)).success).toBe(false);
  });

  it("contraseña: al menos 10 caracteres", () => {
    expect(esquemaClave.safeParse("123456789").success).toBe(false);
    expect(esquemaClave.safeParse("1234567890").success).toBe(true);
  });

  it("PIN: exactamente 6 dígitos", () => {
    expect(esquemaPin.safeParse("123456").success).toBe(true);
    expect(esquemaPin.safeParse("12345").success).toBe(false);
    expect(esquemaPin.safeParse("1234567").success).toBe(false);
    expect(esquemaPin.safeParse("12345a").success).toBe(false);
  });
});

describe("bloqueo por intentos fallidos", () => {
  const limpio: EstadoIntentos = { intentosFallidos: 0, bloqueadoHasta: null };

  it("los primeros 4 fallos solo cuentan", () => {
    let estado = limpio;
    for (let i = 1; i <= 4; i++) {
      const r = registrarFallo(estado, AHORA);
      expect(r).toEqual({ intentosFallidos: i, bloqueadoHasta: null, seBloqueo: false });
      estado = r;
    }
  });

  it("el 5.º fallo bloquea 15 minutos", () => {
    const r = registrarFallo({ intentosFallidos: 4, bloqueadoHasta: null }, AHORA);
    expect(r).toEqual({
      intentosFallidos: 5,
      bloqueadoHasta: despues(minutos(15)),
      seBloqueo: true,
    });
  });

  it("bloqueado hasta un instante antes de los 15 minutos; libre al cumplirse", () => {
    const estado = { intentosFallidos: 5, bloqueadoHasta: despues(minutos(15)) };
    expect(estaBloqueado(estado, despues(minutos(15) - 1))).toBe(true);
    expect(estaBloqueado(estado, despues(minutos(15)))).toBe(false);
    expect(estaBloqueado(limpio, AHORA)).toBe(false);
  });

  it("tras un bloqueo vencido, el siguiente fallo empieza a contar desde 1", () => {
    const vencido = { intentosFallidos: 5, bloqueadoHasta: AHORA };
    expect(registrarFallo(vencido, despues(minutos(1)))).toEqual({
      intentosFallidos: 1,
      bloqueadoHasta: null,
      seBloqueo: false,
    });
  });

  it("los límites son los de la spec", () => {
    expect(LIMITES_ACCESO.intentosMaximos).toBe(5);
    expect(LIMITES_ACCESO.bloqueoMs).toBe(minutos(15));
  });
});

describe("crearLimitador (fallos por IP)", () => {
  it("bloquea al llegar al máximo de fallos en la ventana", () => {
    const limitador = crearLimitador({ maximo: 3, ventanaMs: minutos(15) });
    for (let i = 0; i < 2; i++) limitador.registrarFallo("1.2.3.4", AHORA);
    expect(limitador.bloqueado("1.2.3.4", AHORA)).toBe(false);
    limitador.registrarFallo("1.2.3.4", AHORA);
    expect(limitador.bloqueado("1.2.3.4", AHORA)).toBe(true);
  });

  it("consultar no cuenta como fallo (los ingresos correctos no suman)", () => {
    const limitador = crearLimitador({ maximo: 1, ventanaMs: minutos(15) });
    for (let i = 0; i < 10; i++) expect(limitador.bloqueado("1.2.3.4", AHORA)).toBe(false);
  });

  it("cada IP cuenta por separado", () => {
    const limitador = crearLimitador({ maximo: 1, ventanaMs: minutos(15) });
    limitador.registrarFallo("1.1.1.1", AHORA);
    expect(limitador.bloqueado("1.1.1.1", AHORA)).toBe(true);
    expect(limitador.bloqueado("2.2.2.2", AHORA)).toBe(false);
  });

  it("los fallos salen de la ventana a los 15 minutos", () => {
    const limitador = crearLimitador({ maximo: 1, ventanaMs: minutos(15) });
    limitador.registrarFallo("1.1.1.1", AHORA);
    expect(limitador.bloqueado("1.1.1.1", despues(minutos(15) - 1))).toBe(true);
    expect(limitador.bloqueado("1.1.1.1", despues(minutos(15)))).toBe(false);
  });

  it("el límite por IP es más alto que el de usuario: una tienda comparte la IP", () => {
    expect(LIMITES_ACCESO.fallosMaximosPorIp).toBe(20);
    expect(LIMITES_ACCESO.fallosMaximosPorIp).toBeGreaterThan(LIMITES_ACCESO.intentosMaximos);
  });
});

describe("estadoSesion", () => {
  const base = { creadaEn: AHORA, ultimaActividadEn: AHORA };

  it("caja (pos): inactiva a los 15 minutos sin uso", () => {
    const s = { ...base, contexto: "pos" as const };
    expect(estadoSesion(s, despues(minutos(15) - 1))).toBe("vigente");
    expect(estadoSesion(s, despues(minutos(15)))).toBe("inactiva");
  });

  it("oficina (erp): inactiva a las 2 horas sin uso", () => {
    const s = { ...base, contexto: "erp" as const };
    expect(estadoSesion(s, despues(minutos(120) - 1))).toBe("vigente");
    expect(estadoSesion(s, despues(minutos(120)))).toBe("inactiva");
  });

  it("vence a las 12 horas aunque se use todo el tiempo", () => {
    const s = {
      contexto: "erp" as const,
      creadaEn: AHORA,
      ultimaActividadEn: despues(minutos(12 * 60) - minutos(1)),
    };
    expect(estadoSesion(s, despues(minutos(12 * 60) - 1))).toBe("vigente");
    expect(estadoSesion(s, despues(minutos(12 * 60)))).toBe("vencida");
  });
});

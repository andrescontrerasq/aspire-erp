import { describe, expect, it, vi } from "vitest";
import { LIMITES_ACCESO, crearIntentosSinCuenta, revisarIngreso, type UsuarioParaIngreso } from ".";

const AHORA = new Date("2026-12-30T15:00:00Z");
const despues = (ms: number) => new Date(AHORA.getTime() + ms);
const activa: UsuarioParaIngreso = {
  id: "u1",
  username: "mrojas",
  activo: true,
  vigenteHasta: null,
  intentosFallidos: 0,
  bloqueadoHasta: null,
  debeCambiarClave: false,
};

function preparar() {
  const hashDeRelleno = vi.fn(() => Promise.resolve());
  const sinCuenta = crearIntentosSinCuenta();
  const intentar = (usuario: UsuarioParaIngreso | null, ahora = AHORA, identificador = "mrojas") =>
    revisarIngreso({ usuario, identificador, clave: "x", ahora, sinCuenta, hashDeRelleno });
  return { hashDeRelleno, intentar };
}

describe("revisarIngreso: no delata qué cuentas existen", () => {
  it("una cuenta que puede entrar pasa sin relleno: el tiempo lo gasta la comprobación real", async () => {
    const { hashDeRelleno, intentar } = preparar();
    expect(await intentar(activa)).toEqual({ puede: true, usuario: activa });
    expect(hashDeRelleno).not.toHaveBeenCalled();
  });

  it.each([
    ["no existe", null, "credenciales"],
    ["inactiva", { ...activa, activo: false }, "inactivo"],
    ["vencida", { ...activa, vigenteHasta: "2026-12-01" }, "vencido"],
  ] as const)(
    "cuenta %s: un hash por intento y bloqueo al quinto fallo, por 15 minutos",
    async (_caso, usuario, motivo) => {
      const { hashDeRelleno, intentar } = preparar();
      for (let i = 1; i < LIMITES_ACCESO.intentosMaximos; i++) {
        expect(await intentar(usuario)).toEqual({ puede: false, motivo, bloqueado: false });
        expect(hashDeRelleno).toHaveBeenCalledTimes(i);
      }
      expect(await intentar(usuario)).toEqual({ puede: false, motivo, bloqueado: true });

      const bloqueada = { puede: false, motivo: "bloqueado", bloqueado: true };
      expect(await intentar(usuario, despues(LIMITES_ACCESO.bloqueoMs - 1))).toEqual(bloqueada);
      expect(await intentar(usuario, despues(LIMITES_ACCESO.bloqueoMs))).toEqual({
        puede: false,
        motivo,
        bloqueado: false,
      });
    },
  );

  it("bloqueada, exista o no: responde sin gastar el hash", async () => {
    const { hashDeRelleno, intentar } = preparar();
    const bloqueada = { ...activa, intentosFallidos: 5, bloqueadoHasta: despues(1000) };
    const esperado = { puede: false, motivo: "bloqueado", bloqueado: true };
    expect(await intentar(bloqueada)).toEqual(esperado);
    expect(hashDeRelleno).not.toHaveBeenCalled();

    for (let i = 0; i < 5; i++) await intentar(null);
    hashDeRelleno.mockClear();
    expect(await intentar(null)).toEqual(esperado);
    expect(hashDeRelleno).not.toHaveBeenCalled();
  });

  it("cada identificador cuenta aparte", async () => {
    const { intentar } = preparar();
    for (let i = 0; i < 5; i++) await intentar(null, AHORA, "uno");
    expect(await intentar(null, AHORA, "otro")).toMatchObject({ bloqueado: false });
  });

  it("cinco intentos a la vez también bloquean", async () => {
    const { intentar } = preparar();
    const juntos = await Promise.all(Array.from({ length: 5 }, () => intentar(null)));
    expect(juntos.filter((r) => !r.puede && r.bloqueado)).toHaveLength(1);
    expect(await intentar(null)).toMatchObject({ motivo: "bloqueado" });
  });
});

describe("crearIntentosSinCuenta", () => {
  it("no crece sin límite: olvida el que lleva más tiempo sin fallar", () => {
    const intentos = crearIntentosSinCuenta(2);
    for (let i = 0; i < 5; i++) intentos.registrarFallo("a", AHORA);
    intentos.registrarFallo("b", AHORA);
    expect(intentos.bloqueado("a", AHORA)).toBe(true);
    intentos.registrarFallo("c", AHORA);
    expect(intentos.bloqueado("a", AHORA)).toBe(false);
  });
});

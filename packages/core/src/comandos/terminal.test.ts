import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { preguntarOculto } from "./terminal";

/** Terminal falsa: registra el modo crudo y todo lo que se escribe en pantalla. */
function terminalFalsa(isTTY = true) {
  const eventos = new EventEmitter();
  const pantalla: string[] = [];
  const modos: boolean[] = [];
  const entrada = {
    isTTY,
    setRawMode: (activo: boolean) => modos.push(activo),
    setEncoding: () => undefined,
    resume: () => undefined,
    pause: () => undefined,
    on: (e: "data", f: (d: string | Buffer) => void) => eventos.on(e, f),
    off: (e: "data", f: (d: string | Buffer) => void) => eventos.off(e, f),
  };
  const salida = { write: (t: string) => pantalla.push(t) };
  const teclear = (texto: string) => eventos.emit("data", texto);
  return { entrada, salida, pantalla, modos, teclear };
}

describe("preguntarOculto", () => {
  it("devuelve lo tecleado y nunca lo escribe en pantalla", async () => {
    const t = terminalFalsa();
    const respuesta = preguntarOculto("Contraseña: ", t);
    t.teclear("Secreta-12");
    t.teclear("345\r");
    await expect(respuesta).resolves.toBe("Secreta-12345");
    expect(t.pantalla.join("")).toBe("Contraseña: \n");
    expect(t.pantalla.join("")).not.toContain("Secreta");
  });

  it("activa el modo crudo y lo desactiva al terminar", async () => {
    const t = terminalFalsa();
    const respuesta = preguntarOculto("Clave: ", t);
    t.teclear("x\r");
    await respuesta;
    expect(t.modos).toEqual([true, false]);
  });

  it("la tecla de borrar quita el último carácter; los espacios se conservan", async () => {
    const t = terminalFalsa();
    const respuesta = preguntarOculto("Clave: ", t);
    t.teclear(" abcd\u007f\u007fz \r");
    await expect(respuesta).resolves.toBe(" abz ");
  });

  it("Ctrl+C cancela sin mostrar nada", async () => {
    const t = terminalFalsa();
    const respuesta = preguntarOculto("Clave: ", t);
    t.teclear("secreto\u0003");
    await expect(respuesta).rejects.toThrow("Cancelado.");
    expect(t.pantalla.join("")).not.toContain("secreto");
    expect(t.modos).toEqual([true, false]);
  });

  it("sin una terminal real se niega a pedir la contraseña", async () => {
    const t = terminalFalsa(false);
    await expect(preguntarOculto("Clave: ", t)).rejects.toThrow("terminal interactiva");
    expect(t.pantalla).toEqual([]);
  });
});

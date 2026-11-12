// Preguntas en la terminal para los comandos (crear-admin). Sin dependencias.
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";

/** Pregunta visible: lo que se escribe se ve en pantalla. */
export async function preguntar(texto: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
  try {
    return (await rl.question(texto)).trim();
  } finally {
    rl.close();
  }
}

/** Lo mínimo de una terminal que usa `preguntarOculto` (permite probarla). */
export interface EntradaTerminal {
  isTTY?: boolean;
  setRawMode(activo: boolean): unknown;
  setEncoding(codificacion: BufferEncoding): unknown;
  resume(): unknown;
  pause(): unknown;
  on(evento: "data", oyente: (datos: string | Buffer) => void): unknown;
  off(evento: "data", oyente: (datos: string | Buffer) => void): unknown;
}

export interface SalidaTerminal {
  write(texto: string): unknown;
}

/**
 * Pregunta oculta (contraseñas): la terminal no repite ninguna tecla, porque se lee en
 * modo crudo. No se recorta: un espacio también es parte de la contraseña.
 * Sin una terminal real (por ejemplo, con la entrada redirigida) se niega a leer, para
 * que nunca se pueda escribir una contraseña donde se vea o quede guardada.
 */
export async function preguntarOculto(
  texto: string,
  { entrada = stdin, salida = stdout }: { entrada?: EntradaTerminal; salida?: SalidaTerminal } = {},
): Promise<string> {
  if (!entrada.isTTY) {
    throw new Error("La contraseña solo se pide en una terminal interactiva.");
  }
  salida.write(texto);
  entrada.setRawMode(true);
  entrada.setEncoding("utf8");
  entrada.resume();

  return new Promise<string>((resolve, reject) => {
    let valor = "";
    const terminar = () => {
      entrada.off("data", alTeclear);
      entrada.setRawMode(false);
      entrada.pause();
      salida.write("\n");
    };
    function alTeclear(datos: string | Buffer) {
      for (const c of String(datos)) {
        if (c === "\r" || c === "\n") {
          terminar();
          resolve(valor);
          return;
        }
        if (c === "\u0003" || c === "\u0004") {
          // Ctrl+C o Ctrl+D: cancelar sin mostrar nada.
          terminar();
          reject(new Error("Cancelado."));
          return;
        }
        if (c === "\u007f" || c === "\b") {
          valor = [...valor].slice(0, -1).join("");
          continue;
        }
        if (c >= " ") valor += c;
      }
    }
    entrada.on("data", alTeclear);
  });
}

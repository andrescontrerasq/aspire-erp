import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crearProveedorArchivo } from "./archivo";

let carpeta = "";
afterEach(async () => {
  if (carpeta) await rm(carpeta, { recursive: true, force: true });
});

describe("adaptador de archivo", () => {
  it("escribe el .html y el .txt con fecha, tipo e id", async () => {
    carpeta = await mkdtemp(join(tmpdir(), "correos-"));
    const p = crearProveedorArchivo({ carpeta, ahora: () => new Date("2026-12-14T15:00:00Z") });
    const r = await p.enviar({
      id: "abc-123",
      tipo: "pedido_confirmado",
      para: "ana@example.com",
      asunto: "Hola",
      html: "<p>cuerpo</p>",
      texto: "cuerpo",
    });
    const nombres = (await readdir(carpeta)).sort();
    expect(nombres).toEqual([
      "2026-12-14-pedido_confirmado-abc-123.html",
      "2026-12-14-pedido_confirmado-abc-123.txt",
    ]);
    expect(await readFile(join(carpeta, nombres[0]!), "utf8")).toBe("<p>cuerpo</p>");
    expect(r.proveedorId).toBe("archivo:2026-12-14-pedido_confirmado-abc-123");
  });

  it("no deja escapar el nombre del archivo de la carpeta", async () => {
    carpeta = await mkdtemp(join(tmpdir(), "correos-"));
    const p = crearProveedorArchivo({ carpeta });
    await p.enviar({
      id: "../../x",
      tipo: "a/b",
      para: "a@b.c",
      asunto: "s",
      html: "h",
      texto: "t",
    });
    const nombres = await readdir(carpeta);
    expect(nombres).toHaveLength(2);
    expect(nombres.every((n) => !n.includes("/") && !n.includes(".."))).toBe(true);
  });
});

import { ErrorDeNegocio } from "@aspire/core";
import { describe, expect, it } from "vitest";
import { generarPlantilla } from "./excel";
import {
  MAX_BYTES_DESCOMPRIMIDOS,
  MAX_ENTRADAS_ZIP,
  verificarTamanoZip,
  type EntradaZip,
} from "./zip";

/** Un zip mínimo con solo el directorio central: es lo único que mira la guarda. */
function zipSintetico(entradas: readonly EntradaZip[], opciones: { total?: number } = {}) {
  const partes: Uint8Array[] = [];
  let tamanoDirectorio = 0;
  for (const [i, e] of entradas.entries()) {
    const nombre = new TextEncoder().encode(`xl/parte${String(i)}.xml`);
    const cabecera = new DataView(new ArrayBuffer(46));
    cabecera.setUint32(0, 0x02014b50, true);
    cabecera.setUint32(20, e.comprimido, true);
    cabecera.setUint32(24, e.descomprimido, true);
    cabecera.setUint16(28, nombre.length, true);
    partes.push(new Uint8Array(cabecera.buffer), nombre);
    tamanoDirectorio += 46 + nombre.length;
  }
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, opciones.total ?? entradas.length, true);
  fin.setUint16(10, opciones.total ?? entradas.length, true);
  fin.setUint32(12, tamanoDirectorio, true);
  fin.setUint32(16, 0, true);
  partes.push(new Uint8Array(fin.buffer));
  const bytes = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let desde = 0;
  for (const p of partes) {
    bytes.set(p, desde);
    desde += p.length;
  }
  return bytes.buffer;
}

function codigoDelError(contenido: ArrayBuffer): string | undefined {
  try {
    verificarTamanoZip(contenido);
    return undefined;
  } catch (error) {
    return error instanceof ErrorDeNegocio ? error.codigo : String(error);
  }
}

describe("verificarTamanoZip", () => {
  it("deja pasar la plantilla real de Aspire", async () => {
    const plantilla = await generarPlantilla({
      categorias: [],
      marcas: [],
      grupos: [],
      colores: [],
    });
    const contenido = plantilla.buffer.slice(
      plantilla.byteOffset,
      plantilla.byteOffset + plantilla.byteLength,
    ) as ArrayBuffer;
    expect(codigoDelError(contenido)).toBeUndefined();
  });

  it("deja pasar un archivo normal: pocas partes y poco descomprimido", () => {
    const contenido = zipSintetico([
      { comprimido: 4_000, descomprimido: 40_000 },
      { comprimido: 150_000, descomprimido: 1_500_000 },
    ]);
    expect(codigoDelError(contenido)).toBeUndefined();
  });

  it("rechaza un archivo que descomprime a más del tope total", () => {
    const contenido = zipSintetico([
      { comprimido: 500_000, descomprimido: Math.floor(MAX_BYTES_DESCOMPRIMIDOS / 2) + 1 },
      { comprimido: 500_000, descomprimido: Math.floor(MAX_BYTES_DESCOMPRIMIDOS / 2) + 1 },
    ]);
    expect(codigoDelError(contenido)).toBe("EXCEL_DESCOMPRESION");
  });

  it("rechaza una sola parte con una razón de compresión absurda (bomba de zip)", () => {
    const contenido = zipSintetico([{ comprimido: 10_000, descomprimido: 10_000_000 }]);
    expect(codigoDelError(contenido)).toBe("EXCEL_DESCOMPRESION");
  });

  it("no confunde una parte pequeña muy repetitiva con una bomba", () => {
    const contenido = zipSintetico([{ comprimido: 60, descomprimido: 20_000 }]);
    expect(codigoDelError(contenido)).toBeUndefined();
  });

  it("rechaza un archivo con demasiadas partes", () => {
    const entradas = Array.from({ length: MAX_ENTRADAS_ZIP + 1 }, () => ({
      comprimido: 10,
      descomprimido: 10,
    }));
    expect(codigoDelError(zipSintetico(entradas))).toBe("EXCEL_DESCOMPRESION");
  });

  it("rechaza el directorio que miente sobre cuántas partes tiene", () => {
    const contenido = zipSintetico([{ comprimido: 10, descomprimido: 10 }], { total: 60_000 });
    expect(codigoDelError(contenido)).toBe("EXCEL_INVALIDO");
  });

  it("rechaza lo que no es un zip y lo vacío", () => {
    expect(codigoDelError(new TextEncoder().encode("esto no es un zip").buffer)).toBe(
      "EXCEL_INVALIDO",
    );
    expect(codigoDelError(new ArrayBuffer(0))).toBe("EXCEL_INVALIDO");
  });

  it("rechaza un zip cuyo directorio central se sale del archivo", () => {
    const bytes = new Uint8Array(zipSintetico([{ comprimido: 10, descomprimido: 10 }]));
    const fin = new DataView(bytes.buffer, bytes.length - 22);
    fin.setUint32(12, 1_000_000, true);
    expect(codigoDelError(bytes.buffer)).toBe("EXCEL_INVALIDO");
  });
});

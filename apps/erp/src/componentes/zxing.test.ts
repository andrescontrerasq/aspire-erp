import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ZXING_WASM_SHA256 } from "barcode-detector/ponyfill";
import { describe, expect, it } from "vitest";

// ADR 0011: el lector WebAssembly lo sirve el ERP (public/zxing/), no un CDN. Si se actualiza
// barcode-detector y el archivo copiado no corresponde a su versión, esta prueba falla.
// La lectura de códigos con la cámara se prueba a mano en un Android y un iPhone: en Node la
// librería no puede decodificar imágenes (usa APIs del navegador).
describe("lector WebAssembly servido por el ERP", () => {
  it("es exactamente el que publica la versión instalada de la librería", () => {
    const archivo = path.resolve(import.meta.dirname, "../../public/zxing/zxing_reader.wasm");
    const hash = createHash("sha256").update(readFileSync(archivo)).digest("hex");
    expect(hash).toBe(ZXING_WASM_SHA256);
  });
});

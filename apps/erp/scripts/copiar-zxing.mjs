// Copia el lector de códigos de barras en WebAssembly (zxing-wasm, dependencia de
// barcode-detector) a public/zxing/, para que lo sirva el propio ERP y nunca un CDN (ADR 0011).
// Corre al instalar y antes de `dev` y `build`. Es idempotente.
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

const raiz = path.resolve(import.meta.dirname, "..");
// pnpm deja zxing-wasm junto a barcode-detector (no se puede importar directo desde la app).
const libreria = realpathSync(path.join(raiz, "node_modules", "barcode-detector"));
const origen = path.join(libreria, "..", "zxing-wasm", "dist", "reader", "zxing_reader.wasm");
const destino = path.join(raiz, "public", "zxing", "zxing_reader.wasm");

if (!existsSync(origen)) {
  throw new Error(`No se encontró el lector WebAssembly en ${origen}. ¿Corriste pnpm install?`);
}
mkdirSync(path.dirname(destino), { recursive: true });
copyFileSync(origen, destino);

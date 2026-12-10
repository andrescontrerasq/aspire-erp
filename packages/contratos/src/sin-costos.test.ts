import { describe, expect, it } from "vitest";
import { z } from "zod";
import { esquemasDeSalida } from ".";

// Sección 7 de docs/modulos/tienda.md: ningún evento ni respuesta de la API
// contiene costo, margen, valor unitario de compra, proveedor ni stock por almacén.
// `cabe_en_un_almacen` (sí/no, sección 5.2) sí sale; el id del almacén y las existencias no.
const PROHIBIDAS = /costo|margen|valor_unitario|proveedor|existencia|stock|almacen_id|almacenes/i;

function clavesDe(nodo: unknown, ruta = ""): string[] {
  if (Array.isArray(nodo)) return nodo.flatMap((n, i) => clavesDe(n, `${ruta}[${i}]`));
  if (nodo && typeof nodo === "object") {
    return Object.entries(nodo).flatMap(([k, v]) => {
      // `properties` es un diccionario de nombres de campo: sus claves SON campos.
      const propias =
        k === "properties" && v && typeof v === "object" ? Object.keys(v as object) : [];
      return [...propias.map((p) => `${ruta}.${p}`), ...clavesDe(v, `${ruta}.${k}`)];
    });
  }
  return [];
}

describe("sin costos ni márgenes (sección 7)", () => {
  const entradas = Object.entries(esquemasDeSalida);

  it("hay esquemas de salida registrados (no vale una lista vacía)", () => {
    expect(entradas.length).toBeGreaterThanOrEqual(10);
  });

  it("incluye cada evento y cada respuesta de la API", () => {
    expect(Object.keys(esquemasDeSalida)).toEqual(
      expect.arrayContaining([
        "evento",
        "respuestaDisponibilidad",
        "respuestaPedidoCreado",
        "errorApi",
        "respuestaCancelacion",
        "paginaInstantanea",
        "respuestaReconciliacion",
      ]),
    );
  });

  it.each(entradas)(
    "%s no tiene ninguna clave de costo, margen, proveedor ni stock",
    (_n, esquema) => {
      const json = z.toJSONSchema(esquema, { io: "output", unrepresentable: "any" });
      const sospechosas = clavesDe(json).filter((c) => PROHIBIDAS.test(c.split(".").pop() ?? ""));
      expect(sospechosas).toEqual([]);
    },
  );

  it("la prueba detecta una clave prohibida (control de la propia prueba)", () => {
    const malo = z.toJSONSchema(z.object({ costo_promedio: z.string() }), { io: "output" });
    expect(clavesDe(malo).some((c) => PROHIBIDAS.test(c))).toBe(true);
  });

  it.each(entradas)("%s es estricto: rechaza un campo de más", (_n, esquema) => {
    const json = z.toJSONSchema(esquema, { io: "output", unrepresentable: "any" });
    const abiertos: string[] = [];
    (function recorrer(n: unknown, ruta: string) {
      if (Array.isArray(n)) return n.forEach((x, i) => recorrer(x, `${ruta}[${i}]`));
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (o.properties && o.additionalProperties !== false) abiertos.push(ruta || "(raíz)");
      for (const [k, v] of Object.entries(o)) recorrer(v, `${ruta}.${k}`);
    })(json, "");
    expect(abiertos).toEqual([]);
  });
});

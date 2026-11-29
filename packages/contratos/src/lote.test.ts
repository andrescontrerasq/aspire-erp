import { describe, expect, it } from "vitest";
import { esquemasDeSalida, respuestaEventos, solicitudEventos } from ".";
import { datosMarca, datosPrecio, sobre, UUID_A, UUID_B, UUID_C } from "./fixtures";

// Envío por lotes de eventos al `POST /api/eventos` de la tienda (docs/modulos/tienda.md,
// sección 4.5: «hasta 100 por envío»). La respuesta dice qué pasó con cada evento.

const evento = (n = 0) => ({
  ...sobre("precio", datosPrecio),
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
});

describe("solicitudEventos (lo que el ERP envía)", () => {
  it("acepta de 1 a 100 eventos", () => {
    expect(solicitudEventos.safeParse({ eventos: [evento(1)] }).success).toBe(true);
    const cien = Array.from({ length: 100 }, (_, i) => evento(i + 1));
    expect(solicitudEventos.safeParse({ eventos: cien }).success).toBe(true);
  });

  it("rechaza 0 eventos y 101 eventos", () => {
    expect(solicitudEventos.safeParse({ eventos: [] }).success).toBe(false);
    const muchos = Array.from({ length: 101 }, (_, i) => evento(i + 1));
    expect(solicitudEventos.safeParse({ eventos: muchos }).success).toBe(false);
  });

  it("mezcla tipos distintos en un mismo lote", () => {
    const lote = {
      eventos: [evento(1), { ...sobre("marca", datosMarca), id: UUID_C, entidad_id: UUID_A }],
    };
    expect(solicitudEventos.safeParse(lote).success).toBe(true);
  });

  it("rechaza el lote entero si un evento no pasa el esquema", () => {
    const malo = { ...evento(2), datos: { precio: 59.9 } };
    expect(solicitudEventos.safeParse({ eventos: [evento(1), malo] }).success).toBe(false);
  });

  it("rechaza dos eventos con el mismo id en un lote", () => {
    expect(solicitudEventos.safeParse({ eventos: [evento(1), evento(1)] }).success).toBe(false);
  });

  it("rechaza un campo de más", () => {
    expect(solicitudEventos.safeParse({ eventos: [evento(1)], extra: 1 }).success).toBe(false);
  });
});

describe("respuestaEventos (lo que contesta la tienda)", () => {
  const ok = {
    resultados: [
      { id: UUID_A, resultado: "aplicado" },
      { id: UUID_B, resultado: "duplicado" },
      { id: UUID_C, resultado: "ignorado" },
    ],
  };

  it("acepta un resultado por evento: aplicado, duplicado o ignorado", () => {
    expect(respuestaEventos.safeParse(ok).success).toBe(true);
  });

  it("un evento rechazado lleva su motivo corto", () => {
    const rechazado = {
      resultados: [{ id: UUID_A, resultado: "rechazado", motivo: "El precio no pasó el esquema" }],
    };
    expect(respuestaEventos.safeParse(rechazado).success).toBe(true);
  });

  it("el motivo no pasa de 200 caracteres", () => {
    const largo = { resultados: [{ id: UUID_A, resultado: "rechazado", motivo: "x".repeat(201) }] };
    expect(respuestaEventos.safeParse(largo).success).toBe(false);
  });

  it("rechaza un resultado que no existe, un id que no es UUID y una lista vacía", () => {
    expect(
      respuestaEventos.safeParse({ resultados: [{ id: UUID_A, resultado: "quizas" }] }).success,
    ).toBe(false);
    expect(
      respuestaEventos.safeParse({ resultados: [{ id: "abc", resultado: "aplicado" }] }).success,
    ).toBe(false);
    expect(respuestaEventos.safeParse({ resultados: [] }).success).toBe(false);
  });

  it("rechaza un campo de más", () => {
    expect(respuestaEventos.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const conExtra = { resultados: [{ id: UUID_A, resultado: "aplicado", version: "5" }] };
    expect(respuestaEventos.safeParse(conExtra).success).toBe(false);
  });
});

describe("registro de lo que sale del ERP", () => {
  it("la solicitud de lote está en `esquemasDeSalida`: la prueba de «sin costos» la recorre", () => {
    expect(Object.keys(esquemasDeSalida)).toContain("solicitudEventos");
  });
});

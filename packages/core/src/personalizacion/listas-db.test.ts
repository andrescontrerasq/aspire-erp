// La lista de estados de la tabla (@aspire/db) debe coincidir con la de core.
import { ESTADOS_PERSONALIZACION as ESTADOS_DB } from "@aspire/db/schema";
import { describe, expect, it } from "vitest";
import { ESTADOS_PERSONALIZACION } from "./reglas";

describe("listas de personalización en la base y en core", () => {
  it("los estados son los mismos", () => {
    expect([...ESTADOS_DB]).toEqual([...ESTADOS_PERSONALIZACION]);
  });
});

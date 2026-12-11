// La lista cerrada de tipos de zona de envío (@aspire/db) debe coincidir con la de core.
import { TIPOS_ZONA_ENVIO as TIPOS_DB } from "@aspire/db/schema";
import { describe, expect, it } from "vitest";
import { TIPOS_ZONA_ENVIO } from ".";

describe("tipos de zona de envío en la base y en core", () => {
  it("son los mismos", () => {
    expect([...TIPOS_DB]).toEqual([...TIPOS_ZONA_ENVIO]);
  });
});

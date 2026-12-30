// Las listas cerradas de las tablas del cuadro (@aspire/db) deben coincidir con las de core.
import { MEDIOS_CON_CUENTA as MEDIOS_DB, TIPOS_CUENTA_DINERO as TIPOS_DB } from "@aspire/db/schema";
import { describe, expect, it } from "vitest";
import { MEDIOS_CON_CUENTA, TIPOS_CUENTA_DINERO } from "./reglas";

describe("listas del cuadro de dinero en la base y en core", () => {
  it("tipos de cuenta y medios con cuenta son los mismos", () => {
    expect([...TIPOS_DB]).toEqual([...TIPOS_CUENTA_DINERO]);
    expect([...MEDIOS_DB]).toEqual([...MEDIOS_CON_CUENTA]);
  });
});

// Las listas de las tablas (@aspire/db) deben coincidir con las de core.
import { VINCULOS_TRABAJADOR as VINCULOS_DB } from "@aspire/db/schema";
import { describe, expect, it } from "vitest";
import { VINCULOS_TRABAJADOR } from "./reglas";

describe("listas de personal en la base y en core", () => {
  it("los vínculos son los mismos", () => {
    expect([...VINCULOS_DB]).toEqual([...VINCULOS_TRABAJADOR]);
  });
});

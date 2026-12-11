// Las listas cerradas de las tablas de cupones (@aspire/db) deben coincidir con las de core.
import {
  ALCANCES_CUPON as ALCANCES_DB,
  CANALES_CUPON as CANALES_DB,
  ESTADOS_CUPON as ESTADOS_DB,
  ESTADOS_USO_CUPON as ESTADOS_USO_DB,
  TIPOS_CUPON as TIPOS_DB,
} from "@aspire/db/schema";
import { describe, expect, it } from "vitest";
import { ALCANCES_CUPON, CANALES_CUPON, ESTADOS_CUPON, ESTADOS_USO_CUPON, TIPOS_CUPON } from ".";

describe("listas de cupones en la base y en core", () => {
  it("tipos, alcances, canales y estados son los mismos", () => {
    expect([...TIPOS_DB]).toEqual([...TIPOS_CUPON]);
    expect([...ALCANCES_DB]).toEqual([...ALCANCES_CUPON]);
    expect([...CANALES_DB]).toEqual([...CANALES_CUPON]);
    expect([...ESTADOS_DB]).toEqual([...ESTADOS_CUPON]);
    expect([...ESTADOS_USO_DB]).toEqual([...ESTADOS_USO_CUPON]);
  });
});

// Las listas cerradas del pedido web, del pago por la pasarela y de la cola de correo
// (@aspire/db, migraciones 0039 y 0040) deben coincidir con las de core y de @aspire/correo.
import type { TipoCorreo } from "@aspire/correo";
import type { Proveedor } from "@aspire/pasarela";
import {
  ESTADOS_CORREO as ESTADOS_CORREO_DB,
  ESTADOS_PAGO_PASARELA as ESTADOS_PAGO_DB,
  ESTADOS_PEDIDO_WEB as ESTADOS_PEDIDO_DB,
  MOTIVOS_CANCELACION_WEB as MOTIVOS_DB,
  PROVEEDORES_PASARELA as PROVEEDORES_DB,
  RESOLUCIONES_COBRO as RESOLUCIONES_DB,
  RESULTADOS_PAGO_PASARELA as RESULTADOS_DB,
  TIPOS_CORREO as TIPOS_CORREO_DB,
  TIPOS_PAGO_PASARELA as TIPOS_PAGO_DB,
} from "@aspire/db/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { RESOLUCIONES_COBRO } from "./cobro-a-revisar";
import { ESTADOS_CORREO, TIPOS_CORREO } from "./correo";
import {
  ESTADOS_PAGO_PASARELA,
  PROVEEDORES_PASARELA,
  RESULTADOS_PAGO_PASARELA,
  TIPOS_PAGO_PASARELA,
} from "./pago-web";
import { ESTADOS_PEDIDO_WEB, MOTIVOS_CANCELACION_WEB } from "./pedido-web";

describe("listas del pedido web, del pago y del correo en la base y en core", () => {
  it("estados y motivos del pedido web", () => {
    expect([...ESTADOS_PEDIDO_DB]).toEqual([...ESTADOS_PEDIDO_WEB]);
    expect([...MOTIVOS_DB]).toEqual([...MOTIVOS_CANCELACION_WEB]);
  });

  it("proveedores, tipos, estados y resultados de pago_pasarela", () => {
    expect([...PROVEEDORES_DB]).toEqual([...PROVEEDORES_PASARELA]);
    expect([...TIPOS_PAGO_DB]).toEqual([...TIPOS_PAGO_PASARELA]);
    expect([...ESTADOS_PAGO_DB]).toEqual([...ESTADOS_PAGO_PASARELA]);
    expect([...RESULTADOS_DB]).toEqual([...RESULTADOS_PAGO_PASARELA]);
    expect([...RESOLUCIONES_DB]).toEqual([...RESOLUCIONES_COBRO]);
    expectTypeOf<(typeof PROVEEDORES_PASARELA)[number]>().toEqualTypeOf<Proveedor>();
  });

  it("tipos y estados del correo; los tipos son los de las plantillas", () => {
    expect([...TIPOS_CORREO_DB]).toEqual([...TIPOS_CORREO]);
    expect([...ESTADOS_CORREO_DB]).toEqual([...ESTADOS_CORREO]);
    expectTypeOf<(typeof TIPOS_CORREO)[number]>().toEqualTypeOf<TipoCorreo>();
  });
});

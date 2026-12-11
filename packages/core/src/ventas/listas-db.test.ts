// Las listas cerradas de las tablas del POS (@aspire/db) deben coincidir con las de core:
// si una cambia sin la otra, la base rechazaría valores válidos o aceptaría inválidos.
import type {
  ESTADOS_APROBACION,
  MOTIVOS_DEVOLUCION,
  MOTIVOS_NOTA_CREDITO,
  ORIGENES_PRECIO,
  TIPOS_COMPROBANTE_VENTA,
  TIPOS_DOCUMENTO_IDENTIDAD,
} from "@aspire/db/schema";
import {
  MEDIOS_ARQUEO as MEDIOS_ARQUEO_DB,
  MEDIOS_PAGO as MEDIOS_PAGO_DB,
  MOTIVOS_DESCUENTO as MOTIVOS_DESCUENTO_DB,
} from "@aspire/db/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { MEDIOS_ARQUEO } from "../caja";
import type { OrigenPrecio } from "../catalogo";
import {
  MEDIOS_PAGO,
  MOTIVOS_DESCUENTO,
  type EstadoSolicitud,
  type MotivoDevolucion,
  type MotivoNotaCredito,
  type TipoComprobanteVenta,
  type TipoDocumentoIdentidad,
} from ".";

describe("listas del POS en la base y en core", () => {
  it("medios de pago, medios del arqueo y motivos de descuento son los mismos", () => {
    expect([...MEDIOS_PAGO_DB]).toEqual([...MEDIOS_PAGO]);
    expect([...MEDIOS_ARQUEO_DB]).toEqual([...MEDIOS_ARQUEO]);
    // La base admite además `cupon`, que la vendedora no elige de la lista (cupones.md, sección 6).
    expect([...MOTIVOS_DESCUENTO_DB]).toEqual([...MOTIVOS_DESCUENTO, "cupon"]);
  });

  it("los tipos de core cubren exactamente los valores de la base", () => {
    expectTypeOf<(typeof ORIGENES_PRECIO)[number]>().toEqualTypeOf<OrigenPrecio>();
    expectTypeOf<(typeof ESTADOS_APROBACION)[number]>().toEqualTypeOf<EstadoSolicitud>();
    expectTypeOf<(typeof MOTIVOS_DEVOLUCION)[number]>().toEqualTypeOf<MotivoDevolucion>();
    expectTypeOf<(typeof MOTIVOS_NOTA_CREDITO)[number]>().toEqualTypeOf<MotivoNotaCredito>();
    expectTypeOf<(typeof TIPOS_COMPROBANTE_VENTA)[number]>().toEqualTypeOf<TipoComprobanteVenta>();
    expectTypeOf<
      (typeof TIPOS_DOCUMENTO_IDENTIDAD)[number]
    >().toEqualTypeOf<TipoDocumentoIdentidad>();
  });
});

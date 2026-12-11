// Tarifario de envío contra el PostgreSQL local (docs/modulos/envios.md, casos de integración
// EN-24 y EN-26, y lo que la sección 6 pide a la migración 0038). Requiere `pnpm db:migrate`,
// `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { outbox, registroAuditoria, tarifaEnvio, zonaEnvioDestino } from "@aspire/db/schema";
import { and, desc, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  agregarDestinosEnvio,
  cambiarTarifaEnvio,
  cambiarZonaEnvio,
  cotizarEnvioActual,
  crearZonaEnvio,
  moverDestinoEnvio,
  quitarDestinoEnvio,
  sugerirEnvioChat,
  verTarifario,
} from ".";
import type { ActorConDatos } from "../acceso/servicio";
import { ErrorDeNegocio } from "../errores";
import { actorDemo } from "../pruebas/integracion";

const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex");

// Destinos que el tarifario de demo no usa: cada corrida los suelta antes de empezar.
const PUCUSANA = "150124";
const SANTA_MARIA = "150138";
const LORETO = "16";

let admin: ActorConDatos;

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return e.codigo;
    const causa = (e as { cause?: { code?: string } }).cause;
    if (causa?.code) return causa.code;
    throw e;
  }
  throw new Error("Se esperaba un rechazo");
}

async function zonaLima(tarifa = "10.00") {
  return crearZonaEnvio(admin, {
    nombre: `IT Lima ${sufijo()}`,
    tipo: "lima_callao",
    tarifa,
    envioGratisDesde: "199.00",
    diasMin: 1,
    diasMax: 2,
  });
}

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  for (const c of [PUCUSANA, SANTA_MARIA, LORETO]) await quitarDestinoEnvio(admin, c);
});

describe("crear, cotizar y publicar", () => {
  it("una zona nueva cotiza con su tarifa y publica el evento tarifa_envio", async () => {
    const { id } = await zonaLima();
    await agregarDestinosEnvio(admin, id, [PUCUSANA]);

    const c = await cotizarEnvioActual({
      entrega: "despacho",
      ubigeo: PUCUSANA,
      totalProductos: "59.90",
    });
    expect(c).toMatchObject({ costo: "10.00", motivo: "tarifa", zona: { id } });
    const gratis = await cotizarEnvioActual({
      entrega: "despacho",
      ubigeo: PUCUSANA,
      totalProductos: "199.00",
    });
    expect(gratis).toMatchObject({ costo: "0.00", motivo: "monto" });

    const [evento] = await db()
      .select()
      .from(outbox)
      .where(and(eq(outbox.tipo, "tarifa_envio"), eq(outbox.entidadId, id)))
      .orderBy(desc(outbox.version))
      .limit(1);
    expect(evento?.datos).toMatchObject({
      tipo: "lima_callao",
      destinos: [PUCUSANA],
      tarifa: "10.00",
      envio_gratis_desde: "199.00",
      plazo_dias_min: 1,
      plazo_dias_max: 2,
      activo: true,
    });
  });

  it("un destino sin zona y una zona desactivada no tienen cobertura", async () => {
    expect(
      await codigoDe(
        cotizarEnvioActual({ entrega: "despacho", ubigeo: SANTA_MARIA, totalProductos: "59.90" }),
      ),
    ).toBe("ENVIO_SIN_COBERTURA");

    const prov = await crearZonaEnvio(admin, {
      nombre: `IT Selva ${sufijo()}`,
      tipo: "provincias",
      tarifa: "30.00",
      envioGratisDesde: null,
      diasMin: 5,
      diasMax: 7,
    });
    await agregarDestinosEnvio(admin, prov.id, [LORETO]);
    const ubigeoLoreto = "160101";
    expect(
      (
        await cotizarEnvioActual({
          entrega: "despacho",
          ubigeo: ubigeoLoreto,
          totalProductos: "59.90",
        })
      ).costo,
    ).toBe("30.00");

    await cambiarZonaEnvio(admin, prov.id, { activa: false });
    expect(
      await codigoDe(
        cotizarEnvioActual({ entrega: "despacho", ubigeo: ubigeoLoreto, totalProductos: "59.90" }),
      ),
    ).toBe("ENVIO_SIN_COBERTURA");
    const [evento] = await db()
      .select()
      .from(outbox)
      .where(and(eq(outbox.tipo, "tarifa_envio"), eq(outbox.entidadId, prov.id)))
      .orderBy(desc(outbox.version))
      .limit(1);
    expect(evento?.datos).toMatchObject({ activo: false, tarifa: null, plazo_dias_min: null });
    await quitarDestinoEnvio(admin, LORETO);
  });

  it("EN-31 el nombre de zona no se repite, sin distinguir mayúsculas", async () => {
    const nombre = `IT Repetida ${sufijo()}`;
    await crearZonaEnvio(admin, {
      nombre,
      tipo: "provincias",
      tarifa: "20.00",
      envioGratisDesde: null,
      diasMin: 2,
      diasMax: 4,
    });
    expect(
      await codigoDe(
        crearZonaEnvio(admin, {
          nombre: nombre.toUpperCase(),
          tipo: "provincias",
          tarifa: "20.00",
          envioGratisDesde: null,
          diasMin: 2,
          diasMax: 4,
        }),
      ),
    ).toBe("ENVIO_ZONA_REPETIDA");
  });
});

describe("EN-24 cambiar la tarifa", () => {
  it("cierra la vigente, crea otra desde ahora y deja la anterior intacta", async () => {
    const { id } = await zonaLima("10.00");
    const [anterior] = await db()
      .select()
      .from(tarifaEnvio)
      .where(and(eq(tarifaEnvio.zonaId, id), isNull(tarifaEnvio.vigenteHasta)));
    const ahora = new Date();
    const nueva = await cambiarTarifaEnvio(
      admin,
      id,
      { tarifa: "12.00", envioGratisDesde: null, diasMin: 1, diasMax: 3 },
      ahora,
    );

    const filas = await db().select().from(tarifaEnvio).where(eq(tarifaEnvio.zonaId, id));
    expect(filas).toHaveLength(2);
    const cerrada = filas.find((f) => f.id === anterior?.id);
    expect(cerrada).toMatchObject({
      tarifa: "10.00",
      envioGratisDesde: "199.00",
      vigenteHasta: ahora,
    });
    expect(filas.find((f) => f.id === nueva.id)).toMatchObject({
      tarifa: "12.00",
      vigenteDesde: ahora,
      vigenteHasta: null,
    });

    const [auditoria] = await db()
      .select()
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "tarifa_envio"),
          eq(registroAuditoria.entidadId, nueva.id),
        ),
      );
    expect(auditoria).toMatchObject({ accion: "modificar", antes: { tarifa: "10.00" } });
  });

  it("la base no deja editar una tarifa ni tener dos vigentes", async () => {
    const { id } = await zonaLima();
    const [vigente] = await db()
      .select()
      .from(tarifaEnvio)
      .where(and(eq(tarifaEnvio.zonaId, id), isNull(tarifaEnvio.vigenteHasta)));
    if (!vigente) throw new Error("Falta la tarifa vigente");

    // aspire_app no tiene UPDATE sobre el monto (42501); el trigger también lo rechaza.
    expect(
      await codigoDe(
        db().update(tarifaEnvio).set({ tarifa: "1.00" }).where(eq(tarifaEnvio.id, vigente.id)),
      ),
    ).toBe("42501");
    expect(
      await codigoDe(
        db()
          .insert(tarifaEnvio)
          .values({ zonaId: id, tarifa: "9.00", diasMin: 1, diasMax: 2, createdBy: admin.id }),
      ),
    ).toBe("23505");
    expect(await codigoDe(db().delete(tarifaEnvio).where(eq(tarifaEnvio.id, vigente.id)))).toBe(
      "42501",
    );
  });
});

describe("destinos", () => {
  it("EN-25 y EN-26: un destino en otra zona se rechaza; moverlo lo deja solo en la nueva", async () => {
    const a = await zonaLima();
    const b = await zonaLima("15.00");
    await agregarDestinosEnvio(admin, a.id, [SANTA_MARIA]);

    expect(await codigoDe(agregarDestinosEnvio(admin, b.id, [SANTA_MARIA]))).toBe(
      "ENVIO_DESTINO_EN_OTRA_ZONA",
    );

    await moverDestinoEnvio(admin, SANTA_MARIA, b.id);
    const filas = await db()
      .select()
      .from(zonaEnvioDestino)
      .where(eq(zonaEnvioDestino.codigo, SANTA_MARIA));
    expect(filas).toHaveLength(1);
    expect(filas[0]?.zonaId).toBe(b.id);
    expect(
      (
        await cotizarEnvioActual({
          entrega: "despacho",
          ubigeo: SANTA_MARIA,
          totalProductos: "59.90",
        })
      ).costo,
    ).toBe("15.00");

    const [auditoria] = await db()
      .select()
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidad, "zona_envio"), eq(registroAuditoria.entidadId, b.id)),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(auditoria).toMatchObject({
      antes: { destino: SANTA_MARIA, zonaId: a.id },
      despues: { destino: SANTA_MARIA, zonaId: b.id },
    });
    await quitarDestinoEnvio(admin, SANTA_MARIA);
  });

  it("EN-27 un departamento no entra en una zona de Lima", async () => {
    const a = await zonaLima();
    expect(await codigoDe(agregarDestinosEnvio(admin, a.id, ["04"]))).toBe("ENVIO_DESTINO_TIPO");
  });
});

describe("permisos (envios.md, sección 5)", () => {
  it("solo el admin gestiona; quien arma pedidos ve el tarifario; el contador no", async () => {
    const gerente = await actorDemo("demo.gerente");
    const online = await actorDemo("demo.ventas_online");
    const contador = await actorDemo("demo.contador");
    expect(
      await codigoDe(
        crearZonaEnvio(gerente, {
          nombre: `IT ${sufijo()}`,
          tipo: "provincias",
          tarifa: "1.00",
          envioGratisDesde: null,
          diasMin: 1,
          diasMax: 1,
        }),
      ),
    ).toBe("NO_AUTORIZADO");
    expect((await verTarifario(online)).length).toBeGreaterThan(0);
    expect(await codigoDe(verTarifario(contador))).toBe("NO_AUTORIZADO");
  });

  it("E2 el pedido por chat precarga la tarifa del distrito escrito a mano", async () => {
    const online = await actorDemo("demo.ventas_online");
    const contador = await actorDemo("demo.contador");
    const { id } = await zonaLima("12.00");
    await agregarDestinosEnvio(admin, id, [SANTA_MARIA]);

    expect(
      await sugerirEnvioChat(online, { distrito: "santa maria del mar", totalProductos: "80.00" }),
    ).toMatchObject({ tipo: "tarifa", costo: "12.00", bruto: "12.00", motivo: "tarifa" });
    expect(
      await sugerirEnvioChat(online, { distrito: "Santa María del Mar", totalProductos: "199.00" }),
    ).toMatchObject({ tipo: "tarifa", costo: "0.00", bruto: "12.00", motivo: "monto" });
    expect(
      await sugerirEnvioChat(online, { distrito: "Loreto", totalProductos: "80.00" }),
    ).toMatchObject({ tipo: "sin_cobertura", destino: "Loreto" });
    expect(
      await sugerirEnvioChat(online, { distrito: "Mz B Lt 4", totalProductos: "80.00" }),
    ).toEqual({ tipo: "no_reconocido" });
    expect(
      await codigoDe(sugerirEnvioChat(contador, { distrito: "Lima", totalProductos: "1.00" })),
    ).toBe("NO_AUTORIZADO");
  });
});

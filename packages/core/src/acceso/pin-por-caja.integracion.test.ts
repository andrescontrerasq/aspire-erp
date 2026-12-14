// Bloqueo del PIN por caja contra PostgreSQL (docs/modulos/pos.md, sección 7, «Bloqueo del PIN por
// caja», casos PC-1 a PC-9; aprobado el 2026-12-13). Usa la tienda TDA2 con usuarios propios
// (it.pinc.*) para no tocar los PIN de otros archivos. Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { pinIntento, registroAuditoria as auditoria } from "@aspire/db/schema";
import { and, desc, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, type ContextoPos } from "../pruebas/pos";
import { aprobarConPin } from "../ventas/servicio-aprobaciones";
import { avisoBloqueoPin, marcarAvisoBloqueoPinVisto } from "./aviso-bloqueo-pin";
import type { ActorConDatos } from "./servicio";
import { reiniciarIntentosPin, verificarPinAprobador, type AmbitoPin } from "./servicio-pin";

const db = () => obtenerDb();
const ERRADO = "000000";

let ctx: ContextoPos;
let encargadaTda1: ActorConDatos;
let caja1: { cajaId: string; token: string };
let caja2: { cajaId: string; token: string };

beforeAll(async () => {
  ctx = await prepararPos("it.pinc");
  encargadaTda1 = await actorDemo("demo.encargada");
  caja1 = await cajaLista();
  caja2 = await cajaLista();
});

afterAll(async () => {
  await cerrarDb();
});

const enCaja = (c: { cajaId: string }): AmbitoPin => ({ cajaId: c.cajaId, localId: ctx.tienda2 });
const FUERA: AmbitoPin = { cajaId: null, localId: null };

/** Un intento de PIN de `aprobador`, pedido por la vendedora; devuelve el código o `undefined`. */
function intento(aprobador: ActorConDatos, ambito: AmbitoPin, pin: string, solicitante?: string) {
  return codigoDe(
    verificarPinAprobador({
      aprobadorId: aprobador.id,
      solicitanteId: solicitante ?? ctx.vendedora.id,
      ambito,
      pin,
      ip: null,
    }),
  );
}

async function filaDe(aprobadorId: string, cajaId: string | null) {
  const [fila] = await db()
    .select()
    .from(pinIntento)
    .where(
      and(
        eq(pinIntento.aprobadorId, aprobadorId),
        cajaId === null ? isNull(pinIntento.cajaId) : eq(pinIntento.cajaId, cajaId),
      ),
    );
  return fila;
}

/** Bloqueos auditados de ese aprobador en esa caja (los usuarios it.pinc.* se reusan entre corridas). */
async function bloqueosAuditados(aprobadorId: string, cajaId: string) {
  const filas = await db()
    .select({ despues: auditoria.despues, usuarioId: auditoria.usuarioId })
    .from(auditoria)
    .where(
      and(
        eq(auditoria.accion, "bloquear"),
        eq(auditoria.entidad, "usuario"),
        eq(auditoria.entidadId, aprobadorId),
      ),
    )
    .orderBy(desc(auditoria.fecha));
  return filas.filter((f) => (f.despues as { cajaId?: string } | null)?.cajaId === cajaId);
}

describe("bloqueo del PIN por caja", () => {
  it("PC-1 a PC-4: el 5.º errado bloquea solo en la Caja 1, con un aviso y una auditoría", async () => {
    const rosa = ctx.encargada1;
    // PC-1: 4 errados, sin bloqueo ni aviso.
    for (let i = 0; i < 4; i++) {
      expect(await intento(rosa, enCaja(caja1), ERRADO)).toBe("PIN_INCORRECTO");
    }
    expect((await filaDe(rosa.id, caja1.cajaId))?.bloqueadoEn).toBeNull();
    expect(await avisoBloqueoPin(ctx.admin, { aprobadores: [rosa.id] })).toBeNull();

    // PC-2: el 5.º bloquea.
    expect(await intento(rosa, enCaja(caja1), ERRADO)).toBe("PIN_BLOQUEADO");
    const bloqueada = await filaDe(rosa.id, caja1.cajaId);
    expect(bloqueada?.intentosFallidos).toBe(5);
    expect(bloqueada?.bloqueadoHasta).not.toBeNull();
    expect(bloqueada?.bloqueoSolicitadoPor).toBe(ctx.vendedora.id);
    expect(bloqueada?.localId).toBe(ctx.tienda2);
    const auditadas = await bloqueosAuditados(rosa.id, caja1.cajaId);
    expect(auditadas).toHaveLength(1);
    expect(auditadas[0]?.usuarioId).toBe(ctx.vendedora.id);
    expect(auditadas[0]?.despues).toMatchObject({
      bloqueo: "codigo_de_aprobacion",
      cajaId: caja1.cajaId,
    });

    // PC-3: en la Caja 2 aprueba con su PIN (también por la aprobación de la caja).
    expect(await intento(rosa, enCaja(caja2), PIN)).toBeUndefined();
    const skuId = await skuConStock({ precio: "100.00", stock: 5, costo: "5" });
    const lineas = [
      { skuId, cantidad: 1, total: "90.00", clienteId: null, motivo: "ajuste_precio" as const },
    ];
    const aprobada = await aprobarConPin(
      ctx.vendedora,
      caja2.token,
      { aprobadorId: rosa.id, pin: PIN, lineas },
      null,
    );
    expect(aprobada.aprobacionIds.length).toBeGreaterThan(0);
    expect(
      await codigoDe(
        aprobarConPin(ctx.vendedora, caja1.token, { aprobadorId: rosa.id, pin: PIN, lineas }, null),
      ),
    ).toBe("PIN_BLOQUEADO");

    // PC-4: en la Caja 1, ni el correcto ni otro errado cambian algo ni crean otro aviso.
    expect(await intento(rosa, enCaja(caja1), PIN)).toBe("PIN_BLOQUEADO");
    expect(await intento(rosa, enCaja(caja1), ERRADO)).toBe("PIN_BLOQUEADO");
    const despues = await filaDe(rosa.id, caja1.cajaId);
    expect(despues?.intentosFallidos).toBe(5);
    expect(despues?.bloqueadoEn).toEqual(bloqueada?.bloqueadoEn);
    expect(await bloqueosAuditados(rosa.id, caja1.cajaId)).toHaveLength(1);
    const aviso = await avisoBloqueoPin(ctx.admin, { aprobadores: [rosa.id] });
    expect(aviso?.total).toBe(1);
    expect(aviso?.bloqueos[0]).toMatchObject({
      aprobador: rosa.nombre,
      solicitante: ctx.vendedora.nombre,
    });
    expect(aviso?.bloqueos[0]?.caja).toMatch(/^Caja IT /);

    // PC-6: pasados los 15 minutos, el correcto aprueba y reinicia.
    await db()
      .update(pinIntento)
      .set({ bloqueadoHasta: new Date(Date.now() - 1000) })
      .where(eq(pinIntento.id, despues?.id ?? ""));
    expect(await intento(rosa, enCaja(caja1), PIN)).toBeUndefined();
    expect((await filaDe(rosa.id, caja1.cajaId))?.intentosFallidos).toBe(0);
  });

  it("PC-5: un acierto reinicia solo el contador de esa caja", async () => {
    const otra = ctx.encargada2;
    for (let i = 0; i < 4; i++) {
      expect(await intento(otra, enCaja(caja1), ERRADO)).toBe("PIN_INCORRECTO");
      expect(await intento(otra, enCaja(caja2), ERRADO)).toBe("PIN_INCORRECTO");
    }
    expect(await intento(otra, enCaja(caja1), PIN)).toBeUndefined();
    expect((await filaDe(otra.id, caja1.cajaId))?.intentosFallidos).toBe(0);
    expect((await filaDe(otra.id, caja2.cajaId))?.intentosFallidos).toBe(4);
    expect(await intento(otra, enCaja(caja2), ERRADO)).toBe("PIN_BLOQUEADO");
    expect(await intento(otra, enCaja(caja1), PIN)).toBeUndefined();

    // Definir o borrar el PIN reinicia sus contadores en todas las cajas, sin borrar el aviso.
    await reiniciarIntentosPin(db(), otra.id);
    const reiniciada = await filaDe(otra.id, caja2.cajaId);
    expect(reiniciada?.intentosFallidos).toBe(0);
    expect(reiniciada?.bloqueadoHasta).toBeNull();
    expect(reiniciada?.bloqueadoEn).not.toBeNull();
  });

  it("PC-7 y PC-8: el aviso lo ven el admin y la encargada de la tienda; marcarlo lo quita para todos", async () => {
    const aprobadores = [ctx.encargada2.id];
    const deAdmin = await avisoBloqueoPin(ctx.admin, { aprobadores });
    expect(deAdmin?.total).toBe(1);
    expect((await avisoBloqueoPin(ctx.encargada1, { aprobadores }))?.total).toBe(1);
    expect(await avisoBloqueoPin(encargadaTda1, { aprobadores })).toBeNull();
    expect(await avisoBloqueoPin(ctx.vendedora, { aprobadores })).toBeNull();

    const id = deAdmin?.bloqueos[0]?.id ?? "";
    // Quien no lo ve no lo marca.
    expect(await marcarAvisoBloqueoPinVisto(encargadaTda1, [id], { ip: null })).toEqual({
      marcados: 0,
    });
    expect(await marcarAvisoBloqueoPinVisto(ctx.encargada1, [id], { ip: null })).toEqual({
      marcados: 1,
    });
    expect(await avisoBloqueoPin(ctx.admin, { aprobadores })).toBeNull();
    const fila = await filaDe(ctx.encargada2.id, caja2.cajaId);
    expect(fila?.avisoVistoPor).toBe(ctx.encargada1.id);
    expect(fila?.avisoVistoEn).not.toBeNull();
    const [auditada] = await db()
      .select({ usuarioId: auditoria.usuarioId, despues: auditoria.despues })
      .from(auditoria)
      .where(and(eq(auditoria.entidad, "pin_intento"), eq(auditoria.usuarioId, ctx.encargada1.id)))
      .orderBy(desc(auditoria.fecha))
      .limit(1);
    expect(auditada?.despues).toMatchObject({ avisosDeBloqueoVistos: 1 });
  });

  it("PC-9: fuera de caja («Quitar 2FA») cuenta aparte y el aviso lo ve solo el admin", async () => {
    const admin = ctx.admin;
    for (let i = 0; i < 4; i++) {
      expect(await intento(admin, FUERA, ERRADO, admin.id)).toBe("PIN_INCORRECTO");
    }
    expect(await intento(admin, FUERA, ERRADO, admin.id)).toBe("PIN_BLOQUEADO");
    expect(await intento(admin, FUERA, PIN, admin.id)).toBe("PIN_BLOQUEADO");
    // En una caja sigue aprobando.
    expect(await intento(admin, enCaja(caja1), PIN)).toBeUndefined();
    const fila = await filaDe(admin.id, null);
    expect(fila?.localId).toBeNull();
    expect(fila?.bloqueoSolicitadoPor).toBe(admin.id);

    const aviso = await avisoBloqueoPin(admin, { aprobadores: [admin.id] });
    expect(aviso?.bloqueos[0]).toMatchObject({ caja: null, aprobador: admin.nombre });
    expect(await avisoBloqueoPin(ctx.encargada1, { aprobadores: [admin.id] })).toBeNull();
  });
});

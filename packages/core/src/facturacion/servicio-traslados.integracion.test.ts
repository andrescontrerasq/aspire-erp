// Vehículos y conductores frecuentes (docs/modulos/facturacion.md, 13.11 y 13.12; GR-P8).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { conductorTraslado, registroAuditoria } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { AHORA, guiaDe, proveedorDeGuias, transferenciaA, trasladoHoy } from "../pruebas/guias";
import { actorDemo, codigoDe, esperar } from "../pruebas/integracion";
import { emitirGuia } from "./servicio-guias";
import {
  desactivarConductor,
  guardarConductor,
  guardarVehiculo,
  listarConductores,
  listarVehiculos,
} from "./servicio-traslados";

let operaciones: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;

beforeAll(async () => {
  [operaciones, encargada, contador] = await Promise.all([
    actorDemo("demo.operaciones"),
    actorDemo("demo.encargada"),
    actorDemo("demo.contador"),
  ]);
});
beforeEach(() => {
  process.env.GUIA_REMISION_DESDE = "2026-01-01";
});
afterAll(async () => {
  delete process.env.GUIA_REMISION_DESDE;
  await cerrarDb();
});

const conductorNuevo = () => {
  const dni = String(randomInt(10_000_000, 99_999_999));
  return {
    id: null,
    tipoDocumento: "1" as const,
    numeroDocumento: dni,
    nombres: "Rosaura",
    apellidos: "Ficticia Pérez",
    licencia: `Q${dni}`,
  };
};

describe("conductores", () => {
  it("la encargada los elige sin ver el documento ni la licencia, y no los administra", async () => {
    const datos = conductorNuevo();
    const id = await guardarConductor(operaciones, datos, null);
    const suyo = (await listarConductores(encargada)).find((c) => c.id === id);
    expect(suyo).toMatchObject({
      nombres: "Rosaura",
      numeroDocumento: `*****${datos.numeroDocumento.slice(-3)}`,
      licencia: null,
    });
    expect((await listarConductores(operaciones)).find((c) => c.id === id)).toMatchObject({
      numeroDocumento: datos.numeroDocumento,
      licencia: datos.licencia,
    });
    await expect(guardarConductor(encargada, conductorNuevo(), null)).rejects.toMatchObject({
      motivo: "local",
    });
    await expect(desactivarConductor(encargada, id, null)).rejects.toMatchObject({
      motivo: "local",
    });
    await expect(listarConductores(contador)).rejects.toMatchObject({ motivo: "rol" });
    expect(await codigoDe(guardarConductor(operaciones, datos, null))).toBe("CONDUCTOR_REPETIDO");
  });

  it("al desactivarlo se borran su documento y su licencia; la guía emitida los conserva", async () => {
    const datos = conductorNuevo();
    const id = await guardarConductor(operaciones, datos, null);
    const tr = await transferenciaA(operaciones);
    const deLaTienda = { ...encargada, locales: [tr.origen.localId] };
    const emitir = () =>
      emitirGuia(
        deLaTienda,
        {
          transferenciaId: tr.id,
          traslado: trasladoHoy({ conductor: null }),
          conductorId: id,
        },
        { proveedor: proveedorDeGuias().proveedor, ip: null, ahora: AHORA },
      );
    let guiaId = "";
    for (let i = 0; guiaId === ""; i += 1) {
      try {
        ({ guiaId } = await emitir());
      } catch (error) {
        // Otra prueba puede tener la cola común pausada un momento.
        if ((error as { codigo?: string }).codigo !== "COLA_PAUSADA" || i >= 40) throw error;
        await esperar(250);
      }
    }

    await desactivarConductor(operaciones, id, null);
    const [fila] = await obtenerDb()
      .select()
      .from(conductorTraslado)
      .where(eq(conductorTraslado.id, id));
    expect(fila).toMatchObject({ activo: false, numeroDocumento: null, licencia: null });
    expect((await guiaDe(guiaId)).conductorNumeroDocumento).toBe(datos.numeroDocumento);
    expect((await listarConductores(encargada)).some((c) => c.id === id)).toBe(false);

    const auditoria = await obtenerDb()
      .select({ antes: registroAuditoria.antes, despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, id));
    expect(auditoria).toHaveLength(2);
    for (const dato of [datos.numeroDocumento, "Rosaura", "Ficticia"]) {
      expect(JSON.stringify(auditoria)).not.toContain(dato);
    }
    // Uno desactivado ya no sirve para una guía nueva.
    const otra = await transferenciaA(operaciones);
    let codigo: string | undefined = "COLA_PAUSADA";
    for (let i = 0; codigo === "COLA_PAUSADA" && i < 40; i += 1) {
      if (i > 0) await esperar(250);
      codigo = await codigoDe(
        emitirGuia(
          operaciones,
          { transferenciaId: otra.id, traslado: trasladoHoy(), conductorId: id },
          { proveedor: proveedorDeGuias().proveedor, ip: null, ahora: AHORA },
        ),
      );
    }
    expect(codigo).toBe("CONDUCTOR_NO_EXISTE");
  });
});

describe("vehículos", () => {
  it("normaliza la placa, no la repite y la encargada solo ve los activos", async () => {
    const letras = randomInt(36 ** 6)
      .toString(36)
      .padStart(6, "0")
      .toUpperCase();
    const datos = { id: null, placa: letras.toLowerCase(), vehiculoM1L: true, activo: true };
    const id = await guardarVehiculo(operaciones, datos, null);
    expect((await listarVehiculos(encargada)).find((v) => v.id === id)?.placa).toBe(letras);
    expect(await codigoDe(guardarVehiculo(operaciones, datos, null))).toBe("VEHICULO_REPETIDO");
    await guardarVehiculo(operaciones, { ...datos, id, activo: false }, null);
    expect((await listarVehiculos(encargada)).some((v) => v.id === id)).toBe(false);
    expect((await listarVehiculos(operaciones)).some((v) => v.id === id)).toBe(true);
    await expect(guardarVehiculo(encargada, datos, null)).rejects.toMatchObject({
      motivo: "local",
    });
  });
});

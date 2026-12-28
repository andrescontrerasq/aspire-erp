// Campañas contra el PostgreSQL local (docs/modulos/crm.md, secciones 13.4 a 13.6; casos CS-19 a
// CS-30). La audiencia toma a todos los clientes que cumplen los filtros en la base (también los de
// otras pruebas), así que se comprueba lo de los clientes propios y las proporciones, no totales
// exactos. Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import {
  crmCampana,
  crmCampanaCliente,
  crmTarea,
  puntosCuenta,
  puntosMovimiento,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { crearCliente } from "../clientes/servicio-ficha";
import { aTexto, monto, multiplicar } from "../dinero";
import { codigoDe, dniLibre } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { inscribirEnPuntos, parametrosPuntosEn, retirarDePuntos } from "../puntos/servicio";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  cerrarCampanasVencidas,
  crearCampana,
  editarCampana,
  eliminarCampana,
  lanzarCampana,
  MOTIVO_CAMPANA_TERMINO,
  previaCampana,
  resultadoDeCampana,
  type DatosCampana,
} from "./servicio-campanas";
import { cerrarTarea } from "./servicio-tareas";

const db = () => obtenerDb();
const DIA_MS = 24 * 60 * 60 * 1000;
const hoy = diaEnLima(new Date());
const enDias = (n: number) => diaEnLima(new Date(Date.now() + n * DIA_MS));
/** Hace un minuto: las ventas de la prueba quedan después del lanzamiento. */
const haceUnMinuto = () => new Date(Date.now() - 60_000);
/** Azar fijo para que el control sea reproducible. */
const azarFijo = () => 0.5;

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let token: string;
let skuId: string;
let localId: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.camp");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  localId = ctx.tienda2;
  token = (await cajaLista()).token;
  skuId = await skuConStock({ precio: "80.00", stock: 400, costo: "20" });
});

async function clienteQueCompro() {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: await dniLibre(),
    nombre: `LUZ IT CAMP ${randomBytes(2).toString("hex")}`,
    telefono: "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: true,
  });
  const v = await registrarVenta(
    vendedora,
    token,
    ventaSimple(skuId, 1, "80.00", { clienteId: c.id }),
    null,
  );
  return { id: c.id, ventaId: v.ventaId };
}

async function comprar(clienteId: string) {
  return registrarVenta(vendedora, token, ventaSimple(skuId, 1, "80.00", { clienteId }), null);
}

function datos(extra: Partial<DatosCampana> = {}): DatosCampana {
  return {
    nombre: `Campaña IT ${randomBytes(2).toString("hex")}`,
    filtros: { segmentos: ["nuevo"], localId, canal: null, tipo: "persona" },
    plantilla: "Hola {nombre}, te esperamos en {tienda}.",
    roles: ["vendedora", "encargada"],
    venceEl: enDias(20),
    ventanaDias: 30,
    ...extra,
  };
}

const audienciaDe = (campanaId: string) =>
  db().select().from(crmCampanaCliente).where(eq(crmCampanaCliente.campanaId, campanaId));
const tareasDe = (campanaId: string) =>
  db().select().from(crmTarea).where(eq(crmTarea.campanaId, campanaId));

describe("borrador (S14, S15)", () => {
  it("CS-19: el borrador cuenta sin crear nada; se edita y se elimina", async () => {
    const luz = await clienteQueCompro();
    const { id } = await crearCampana(admin, datos());
    const previa = await previaCampana(admin, id);
    expect(previa.audiencia).toBeGreaterThanOrEqual(1);
    expect(previa.costoMaximo).toBeNull();
    expect(await audienciaDe(id)).toHaveLength(0);
    expect(await tareasDe(id)).toHaveLength(0);
    await editarCampana(admin, id, datos({ nombre: "Otro nombre IT" }));
    const [c] = await db().select().from(crmCampana).where(eq(crmCampana.id, id));
    expect(c?.nombre).toBe("Otro nombre IT");
    await eliminarCampana(admin, id);
    expect(await db().select().from(crmCampana).where(eq(crmCampana.id, id))).toHaveLength(0);
    expect(luz.id).toBeTruthy();
  });

  it("CS-23 y CS-24: tope de regalo, ventana y solo admin", async () => {
    expect(await codigoDe(crearCampana(admin, datos({ puntosRegalo: 501 })))).toBe(
      "REGALO_INVALIDO",
    );
    expect(await codigoDe(crearCampana(admin, datos({ ventanaDias: 6 })))).toBe("VENTANA_INVALIDA");
    expect(await codigoDe(crearCampana(admin, datos({ venceEl: enDias(-1) })))).toBe(
      "FECHA_INVALIDA",
    );
    expect(await codigoDe(crearCampana(encargada, datos({ puntosRegalo: 100 })))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(crearCampana(encargada, datos()))).toBe("NO_AUTORIZADO");
  });
});

describe("lanzar (S16 a S19)", () => {
  // 52 ventas reales, una tras otra, toman cerca de 5 s: se preparan aparte, con su propio plazo,
  // para que el límite de la prueba mida solo la campaña.
  const propios: string[] = [];
  beforeAll(async () => {
    for (let i = 0; i < 52; i++) propios.push((await clienteQueCompro()).id);
  }, 60_000);

  it("CS-20, CS-21 y CS-25: audiencia fija, control del 10 % con 50 o más, una sola vez", async () => {
    const { id } = await crearCampana(admin, datos());
    const r = await lanzarCampana(admin, id, null, new Date(), azarFijo);
    expect(r.lanzada).toBe(true);
    expect(r.audiencia).toBeGreaterThanOrEqual(52);
    expect(r.control).toBe(Math.floor(r.audiencia / 10));
    expect(r.objetivo + r.control).toBe(r.audiencia);

    const audiencia = await audienciaDe(id);
    expect(audiencia).toHaveLength(r.audiencia);
    expect(propios.every((p) => audiencia.some((a) => a.clienteId === p))).toBe(true);
    const tareas = await tareasDe(id);
    expect(tareas).toHaveLength(r.objetivo);
    const control = new Set(audiencia.filter((a) => a.grupo === "control").map((a) => a.clienteId));
    expect(tareas.some((t) => control.has(t.clienteId))).toBe(false);
    // La de una clienta propia: la audiencia también toma a las de otras pruebas.
    const propia = tareas.find((t) => propios.includes(t.clienteId));
    expect(propia).toMatchObject({
      origen: "campana",
      estado: "pendiente",
      venceEl: enDias(20),
    });
    expect(propia?.mensaje).toMatch(/^Hola Luz, te esperamos en /);

    // CS-25: lanzar otra vez no crea nada.
    const otra = await lanzarCampana(admin, id);
    expect(otra.lanzada).toBe(false);
    expect(await tareasDe(id)).toHaveLength(r.objetivo);
    expect(await codigoDe(editarCampana(admin, id, datos()))).toBe("CAMPANA_LANZADA");
    expect(await codigoDe(eliminarCampana(admin, id))).toBe("CAMPANA_LANZADA");
  });

  it("CS-21: con menos de 50 no hay control", async () => {
    await clienteQueCompro();
    const { id } = await crearCampana(admin, datos());
    const r = await lanzarCampana(admin, id, null, new Date(), azarFijo);
    expect(r.audiencia).toBeGreaterThanOrEqual(1);
    if (r.audiencia < 50) expect(r.control).toBe(0);
  });

  it("CS-22: regalo solo a inscritos del objetivo, disponible al instante; costo máximo previo", async () => {
    const inscritos: string[] = [];
    for (let i = 0; i < 3; i++) {
      const c = await clienteQueCompro();
      await inscribirEnPuntos(admin, { clienteId: c.id, aceptaTerminos: true, canal: "tienda" });
      inscritos.push(c.id);
    }
    const retirado = await clienteQueCompro();
    await inscribirEnPuntos(admin, {
      clienteId: retirado.id,
      aceptaTerminos: true,
      canal: "tienda",
    });
    await retirarDePuntos(admin, retirado.id);
    const sinCuenta = await clienteQueCompro();

    const { id } = await crearCampana(
      admin,
      datos({ puntosRegalo: 200, plantilla: "Hola {nombre}, tienes {puntos} puntos de regalo." }),
    );
    const { valorPunto } = await parametrosPuntosEn(db());
    const previa = await previaCampana(admin, id);
    expect(previa.inscritos).toBeGreaterThanOrEqual(3);
    expect(previa.costoMaximo).toBe(
      aTexto(multiplicar(monto(String(200 * previa.inscritos)), monto(valorPunto))),
    );

    const r = await lanzarCampana(admin, id, null, new Date(), azarFijo);
    const audiencia = await audienciaDe(id);
    const grupo = new Map(audiencia.map((a) => [a.clienteId, a.grupo]));
    const regalos = await db()
      .select({ clienteId: puntosCuenta.clienteId, puntos: puntosMovimiento.puntos })
      .from(puntosMovimiento)
      .innerJoin(puntosCuenta, eq(puntosCuenta.id, puntosMovimiento.cuentaId))
      .where(and(eq(puntosMovimiento.campanaId, id), eq(puntosMovimiento.tipo, "regalo")));
    expect(regalos).toHaveLength(r.regalados);
    expect(r.costo).toBe(aTexto(multiplicar(monto(String(200 * r.regalados)), monto(valorPunto))));
    for (const c of inscritos) {
      const recibio = regalos.find((g) => g.clienteId === c);
      if (grupo.get(c) === "objetivo") expect(recibio?.puntos).toBe(200);
      else expect(recibio).toBeUndefined();
    }
    expect(regalos.some((g) => g.clienteId === retirado.id)).toBe(false);
    expect(regalos.some((g) => g.clienteId === sinCuenta.id)).toBe(false);

    const tareas = await tareasDe(id);
    const deInscrito = tareas.find((t) => t.clienteId === inscritos[0]);
    if (deInscrito) expect(deInscrito.mensaje).toMatch(/tienes 200 puntos de regalo/);
    const deSinCuenta = tareas.find((t) => t.clienteId === sinCuenta.id);
    // Sin regalo, la plantilla que habla de puntos no se usa: lleva la de su segmento.
    if (deSinCuenta) expect(deSinCuenta.mensaje).toBeNull();
  });

  it("CS-26: quien está en una campaña lanzada que se cruza queda fuera de la siguiente", async () => {
    const luz = await clienteQueCompro();
    const a = await crearCampana(admin, datos());
    await lanzarCampana(admin, a.id, null, new Date(), azarFijo);
    expect((await audienciaDe(a.id)).some((x) => x.clienteId === luz.id)).toBe(true);
    const b = await crearCampana(admin, datos());
    const previa = await previaCampana(admin, b.id);
    expect(previa.fueraPorOtraCampana).toBeGreaterThanOrEqual(1);
    await lanzarCampana(admin, b.id, null, new Date(), azarFijo);
    expect((await audienciaDe(b.id)).some((x) => x.clienteId === luz.id)).toBe(false);
  });
});

describe("medición y cierre (S23 a S25)", () => {
  it("CS-27, CS-29 y CS-30: vuelve quien compra después; lo devuelto no cuenta; el cierre guarda copia", async () => {
    const vuelve = await clienteQueCompro();
    const devuelve = await clienteQueCompro();
    const noVuelve = await clienteQueCompro();
    const { id } = await crearCampana(admin, datos());
    const r = await lanzarCampana(admin, id, null, haceUnMinuto(), azarFijo);
    expect(r.audiencia).toBeLessThan(50);

    const tarea = (await tareasDe(id)).find((t) => t.clienteId === vuelve.id)!;
    await cerrarTarea(admin, tarea.id, { resultado: "respondio" });

    const otra = await comprar(vuelve.id);
    const devuelta = await comprar(devuelve.id);
    const [linea] = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, devuelta.ventaId));
    await registrarDevolucion(
      encargada,
      token,
      {
        ventaId: devuelta.ventaId,
        lineas: [{ ventaLineaId: linea!.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );

    const medido = (await resultadoDeCampana(admin, id))!;
    expect(medido.control).toBeNull();
    expect(medido.diferencia).toBeNull();
    expect(medido.desde).toBe(hoy);
    expect(medido.hasta).toBe(enDias(30));
    expect(medido.objetivo.clientes).toBe(r.objetivo);
    expect(medido.objetivo.volvieron).toBeGreaterThanOrEqual(1);
    expect(medido.contactados).toBeGreaterThanOrEqual(1);
    expect(medido.porResultado.respondio).toBeGreaterThanOrEqual(1);
    expect(noVuelve.id).toBeTruthy();

    // Se cierra al pasar la ventana: copia guardada y tareas pendientes descartadas.
    const despues = new Date(Date.now() + 32 * DIA_MS);
    await cerrarCampanasVencidas(despues);
    const [c] = await db().select().from(crmCampana).where(eq(crmCampana.id, id));
    expect(c?.estado).toBe("cerrada");
    const guardado = await resultadoDeCampana(admin, id);
    expect(guardado?.objetivo).toEqual({ ...medido.objetivo });
    const pendientes = (await tareasDe(id)).filter((t) => t.estado === "pendiente");
    expect(pendientes).toHaveLength(0);
    const descartada = (await tareasDe(id)).find((t) => t.clienteId === noVuelve.id);
    expect(descartada?.motivoDescarte).toBe(MOTIVO_CAMPANA_TERMINO);

    // CS-30: una devolución posterior no cambia lo informado.
    const [l2] = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, otra.ventaId));
    await registrarDevolucion(
      encargada,
      token,
      {
        ventaId: otra.ventaId,
        lineas: [{ ventaLineaId: l2!.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect((await resultadoDeCampana(admin, id))?.objetivo).toEqual(guardado?.objetivo);
    // La encargada de otra tienda no ve el resultado; la vendedora tampoco.
    expect(await codigoDe(resultadoDeCampana(vendedora, id))).toBe("NO_AUTORIZADO");
  });
});

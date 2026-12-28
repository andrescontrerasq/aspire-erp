// Ficha del cliente (docs/modulos/clientes.md, entrega 2; casos 26 a 52 de la sección 10).
// Requiere `pnpm db:migrate` con la migración 0032, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
// Usuarios propios (it.cli.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  listaPrecio,
  precio,
  registroAuditoria,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepararUsuarioDePrueba, obtenerActor, type ActorConDatos } from "../acceso/servicio";
import type { Rol } from "../acceso/permisos";
import { actorDemo, codigoDe, rucAlAzar, vigenteHaceUnMinuto } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import { leerClienteParaVenta, leerPreciosVigentes } from "../ventas/servicio-lineas";
import {
  asignarListaPrecio,
  buscarClientesParaPedido,
  buscarClientesParaPedidoPorTexto,
  guardarCorreoEnFichaDesdeCaja,
  buscarClientesPorDocumento,
  buscarDuplicados,
  cambiarConsentimiento,
  cambiarEstadoCliente,
  crearCliente,
  editarCliente,
  leerClienteEnCaja,
  leerFichaCliente,
  listarClientes,
  listarListasDeClientes,
  registrarClienteParaPedido,
  registrarClienteRapido,
} from ".";
import { normalizarNombre } from "./reglas";

const dniAlAzar = () => String(randomInt(10_000_000, 99_999_999));
const telefonoAlAzar = () => `9${String(randomInt(10_000_000, 99_999_999))}`;

async function usuario(rol: Rol, locales: string[] = []): Promise<ActorConDatos> {
  const nombre = `it.cli.${rol}.${randomBytes(3).toString("hex")}`;
  const id = await prepararUsuarioDePrueba({
    nombre: `IT clientes ${nombre}`,
    usuario: nombre,
    rol,
    locales: [],
    localesPorCodigo: locales,
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actor = await obtenerActor(id);
  if (!actor) throw new Error(`No se creó ${nombre}.`);
  return actor;
}

let admin: ActorConDatos;
let encargada: ActorConDatos;
let gerente: ActorConDatos;
let ventasOnline: ActorConDatos;
let vendedora: ActorConDatos;
let contador: ActorConDatos;
let compras: ActorConDatos;
let operaciones: ActorConDatos;
let token: string;

beforeAll(async () => {
  ({ admin } = await prepararPos("it.cli"));
  encargada = await usuario("encargada", ["TDA2"]);
  gerente = await usuario("gerente");
  ventasOnline = await usuario("ventas_online");
  vendedora = await usuario("vendedora", ["TDA2"]);
  contador = await usuario("contador");
  compras = await usuario("compras");
  operaciones = await usuario("operaciones");
  ({ token } = await cajaLista());
});

afterAll(async () => {
  await cerrarDb();
});

function nuevo(extra: Record<string, unknown> = {}) {
  return {
    tipoDocumento: "1" as const,
    numeroDocumento: dniAlAzar(),
    nombre: `Cliente ${randomBytes(3).toString("hex")}`,
    ...extra,
  };
}

async function fila(id: string) {
  const [f] = await obtenerDb().select().from(cliente).where(eq(cliente.id, id));
  if (!f) throw new Error("No hay fila.");
  return f;
}

async function auditoriaDe(id: string) {
  return obtenerDb()
    .select()
    .from(registroAuditoria)
    .where(and(eq(registroAuditoria.entidad, "cliente"), eq(registroAuditoria.entidadId, id)))
    .orderBy(desc(registroAuditoria.fecha), desc(registroAuditoria.id));
}

describe("permisos y tienda (casos 26 a 30)", () => {
  it("26. ven la lista admin, encargada, gerente y ventas_online; los demás no", async () => {
    for (const a of [admin, encargada, gerente, ventasOnline]) {
      await expect(listarClientes(a)).resolves.toBeDefined();
    }
    for (const a of [vendedora, contador, compras, operaciones]) {
      expect(await codigoDe(listarClientes(a))).toBe("NO_AUTORIZADO");
    }
  });

  it("27. sin ver_contacto la ficha no trae contacto ni historial; con él, sí", async () => {
    const creado = await crearCliente(
      admin,
      nuevo({ telefono: "987654321", email: "rosa@example.com", direccion: "Av. Lima 1" }),
    );
    const sin = await leerFichaCliente(gerente, creado.id);
    expect(sin.contacto).toBeNull();
    const visto = JSON.stringify(sin);
    expect(visto).not.toContain("987654321");
    expect(visto).not.toContain("rosa@example.com");
    for (const a of [admin, encargada, ventasOnline]) {
      const con = await leerFichaCliente(a, creado.id);
      expect(con.contacto).toMatchObject({ telefono: "987654321", email: "rosa@example.com" });
    }
  });

  it("28. la encargada registra desde la caja de su local, no desde otro; la ficha la ven todos", async () => {
    const dni = dniAlAzar();
    const creado = await registrarClienteRapido(encargada, token, nuevo({ numeroDocumento: dni }));
    expect((await fila(creado.id)).canalOrigen).toBe("caja");
    expect((await fila(creado.id)).localOrigenId).not.toBeNull();
    const deOtraTienda = await actorDemo("demo.vendedora");
    expect(await codigoDe(registrarClienteRapido(deOtraTienda, token, nuevo()))).toBe(
      "NO_AUTORIZADO",
    );
    await expect(leerFichaCliente(ventasOnline, creado.id)).resolves.toBeDefined();
    await expect(leerFichaCliente(gerente, creado.id)).resolves.toBeDefined();
  });

  it("29. sin clientes.asignar_lista no se asigna lista, aunque pueda editar", async () => {
    const creado = await crearCliente(encargada, nuevo());
    expect(await codigoDe(asignarListaPrecio(encargada, creado.id, null))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(asignarListaPrecio(ventasOnline, creado.id, null))).toBe("NO_AUTORIZADO");
  });

  it("30. buscar por teléfono sin ver_contacto se rechaza", async () => {
    expect(await codigoDe(listarClientes(gerente, { telefono: "987654" }))).toBe("NO_AUTORIZADO");
    await expect(listarClientes(ventasOnline, { telefono: "987654" })).resolves.toBeDefined();
  });

  it("solo quien edita puede crear, editar, desactivar o dar consentimientos", async () => {
    const creado = await crearCliente(admin, nuevo());
    for (const a of [gerente, vendedora, contador, compras, operaciones]) {
      expect(await codigoDe(crearCliente(a, nuevo()))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(editarCliente(a, creado.id, { nombre: "Otro" }))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(cambiarEstadoCliente(a, creado.id, false))).toBe("NO_AUTORIZADO");
      expect(
        await codigoDe(cambiarConsentimiento(a, creado.id, { tipo: "marketing", acepta: true })),
      ).toBe("NO_AUTORIZADO");
    }
  });
});

describe("altas, ediciones y duplicados (casos 31 a 34)", () => {
  it("31. crea con canal y autor; el documento repetido es CLIENTE_YA_EXISTE, y si está desactivado lo dice", async () => {
    const datos = nuevo();
    const creado = await crearCliente(ventasOnline, datos);
    expect(await fila(creado.id)).toMatchObject({
      canalOrigen: "erp",
      createdBy: ventasOnline.id,
      activo: true,
    });
    expect(await codigoDe(crearCliente(admin, datos))).toBe("CLIENTE_YA_EXISTE");

    await cambiarEstadoCliente(admin, creado.id, false);
    expect(await codigoDe(crearCliente(admin, datos))).toBe("CLIENTE_YA_EXISTE");
    await expect(crearCliente(admin, datos)).rejects.toThrow(/desactivado/);
    // La caja da el mismo mensaje (ya no dice «búscalo»).
    await expect(registrarClienteRapido(admin, token, datos)).rejects.toThrow(/desactivado/);
  });

  it("15. con más de 50 homónimos, el documento desactivado igual se reconoce y lo dice", async () => {
    // Revisión manual (entrega 1.2): la búsqueda de candidatos tiene un tope de 50 filas; la ficha
    // con el mismo documento no puede quedar fuera por los homónimos.
    const nombre = `Homónimo ${randomBytes(3).toString("hex")}`;
    await obtenerDb()
      .insert(cliente)
      .values(
        Array.from({ length: 55 }, () => ({
          tipoDocumento: "1" as const,
          numeroDocumento: dniAlAzar(),
          nombre,
          nombreBusqueda: normalizarNombre(nombre),
        })),
      );
    const datos = nuevo({ nombre });
    const creado = await crearCliente(admin, datos);
    await cambiarEstadoCliente(admin, creado.id, false);
    await expect(crearCliente(admin, datos)).rejects.toThrow(/desactivado/);
    expect((await buscarDuplicados(admin, datos)).documentoExistente).toEqual({
      id: creado.id,
      activo: false,
    });
  });

  it("31. un cliente de un pedido por chat nace con canal pedido", async () => {
    const creado = await registrarClienteParaPedido(ventasOnline, nuevo());
    expect((await fila(creado.id)).canalOrigen).toBe("pedido");
  });

  it("59. un documento que existe desactivado no se ofrece en la caja y el aviso dice que lo reactiven", async () => {
    const datos = nuevo();
    const creado = await crearCliente(admin, datos);
    await cambiarEstadoCliente(admin, creado.id, false);
    // La búsqueda de la caja no lo encuentra...
    expect(await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento)).toEqual([]);
    // ...y registrarlo no dice «búscalo»: pide reactivarlo.
    const error = await registrarClienteRapido(vendedora, token, datos).then(
      () => null,
      (e: unknown) => e as { codigo?: string; message: string },
    );
    expect(error?.codigo).toBe("CLIENTE_YA_EXISTE");
    expect(error?.message).toMatch(/desactivado/);
    expect(error?.message).not.toMatch(/búscalo/);
    // Reactivado, ya se encuentra.
    await cambiarEstadoCliente(admin, creado.id, true);
    expect(await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento)).toHaveLength(
      1,
    );
  });

  it("32. dos altas simultáneas con el mismo documento: una gana y la otra recibe CLIENTE_YA_EXISTE", async () => {
    const datos = nuevo();
    const r = await Promise.allSettled([
      crearCliente(admin, datos),
      crearCliente(encargada, datos),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rechazada = r.find((x) => x.status === "rejected");
    expect((rechazada as PromiseRejectedResult).reason).toMatchObject({
      codigo: "CLIENTE_YA_EXISTE",
    });
  });

  it("33. VARIOS no sale en listas ni búsquedas y no se edita ni se desactiva", async () => {
    const lista = await listarClientes(admin, { documento: "00000000", estado: "todos" });
    expect(lista.filas).toEqual([]);
    const [varios] = await obtenerDb().select().from(cliente).where(eq(cliente.tipoDocumento, "0"));
    expect(varios).toBeDefined();
    const id = varios?.id ?? "";
    expect(await codigoDe(leerFichaCliente(admin, id))).toBe("CLIENTE_NO_EXISTE");
    expect(await codigoDe(editarCliente(admin, id, { nombre: "Otro" }))).toBe("CLIENTE_NO_EXISTE");
    expect(await codigoDe(cambiarEstadoCliente(admin, id, false))).toBe("CLIENTE_NO_EXISTE");
    expect((await fila(id)).activo).toBe(true);
  });

  it("34. editar guarda quién y cuándo", async () => {
    const creado = await crearCliente(admin, nuevo());
    const antes = await fila(creado.id);
    const r = await editarCliente(encargada, creado.id, { nombre: "  Nombre   Nuevo " });
    expect(r.campos).toEqual(["nombre"]);
    const despues = await fila(creado.id);
    expect(despues).toMatchObject({
      nombre: "Nombre Nuevo",
      nombreBusqueda: "nombre nuevo",
      actualizadoPor: encargada.id,
    });
    expect(despues.updatedAt.getTime()).toBeGreaterThanOrEqual(antes.updatedAt.getTime());
  });

  it("avisa de posibles duplicados (mismo teléfono) sin bloquear", async () => {
    const tel = telefonoAlAzar();
    const primero = await crearCliente(admin, nuevo({ telefono: tel }));
    const previo = await buscarDuplicados(admin, nuevo({ telefono: `+51 ${tel}` }));
    expect(previo.avisos).toEqual([{ tipo: "TELEFONO_REPETIDO", clienteId: primero.id }]);
    const segundo = await crearCliente(admin, nuevo({ telefono: tel }));
    expect(segundo.avisos).toEqual([{ tipo: "TELEFONO_REPETIDO", clienteId: primero.id }]);
    const [a] = await auditoriaDe(segundo.id);
    expect(JSON.stringify(a?.despues)).toContain("posibleDuplicadoDe");
    expect(JSON.stringify(a?.despues)).not.toContain(tel);
  });

  it("detecta el RUC de persona natural de un DNI ya registrado", async () => {
    const dni = dniAlAzar();
    const persona = await crearCliente(admin, nuevo({ numeroDocumento: dni }));
    // `10` + DNI + dígito verificador (RUC de persona natural).
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const base = `10${dni}`;
    const suma = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
    const resto = 11 - (suma % 11);
    const ruc = `${base}${resto === 10 ? 0 : resto === 11 ? 1 : resto}`;
    const r = await buscarDuplicados(admin, {
      tipoDocumento: "6",
      numeroDocumento: ruc,
      nombre: "Otra Razón",
      direccion: "Av. Lima 1",
    });
    expect(r.avisos).toEqual([{ tipo: "DNI_Y_RUC_PERSONA", clienteId: persona.id }]);
  });
});

describe("desactivado no aparece en caja (casos 35 a 37)", () => {
  it("35. un cliente desactivado no sale en la caja ni en pedidos y no se puede elegir", async () => {
    const datos = nuevo();
    const creado = await crearCliente(admin, datos);
    expect(await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento)).toHaveLength(
      1,
    );

    expect(await cambiarEstadoCliente(encargada, creado.id, false)).toBe(true);
    expect(await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento)).toEqual([]);
    expect(await buscarClientesParaPedido(ventasOnline, datos.numeroDocumento)).toEqual([]);
    expect(await codigoDe(leerClienteEnCaja(vendedora, token, creado.id))).toBe("CLIENTE_INACTIVO");
    expect(await codigoDe(leerClienteParaVenta(obtenerDb(), creado.id))).toBe("CLIENTE_INACTIVO");
    const [a] = await auditoriaDe(creado.id);
    expect(a?.accion).toBe("desactivar");
  });

  it("36. reactivar lo devuelve a las búsquedas; repetir el estado no deja auditoría", async () => {
    const datos = nuevo();
    const creado = await crearCliente(admin, datos);
    await cambiarEstadoCliente(admin, creado.id, false);
    expect(await cambiarEstadoCliente(admin, creado.id, false)).toBe(false);
    expect(await cambiarEstadoCliente(admin, creado.id, true)).toBe(true);
    expect(await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento)).toHaveLength(
      1,
    );
    const acciones = (await auditoriaDe(creado.id)).map((x) => x.accion);
    expect(acciones).toEqual(["reactivar", "desactivar", "crear"]);
  });

  it("37. sus ventas anteriores siguen intactas", async () => {
    const datos = nuevo();
    const creado = await crearCliente(admin, datos);
    const skuId = await skuConStock({ precio: "60.00", stock: 2, costo: "20" });
    const vendida = await registrarVenta(
      encargada,
      token,
      ventaSimple(skuId, 1, "60.00", { clienteId: creado.id }),
      null,
    );
    await cambiarEstadoCliente(admin, creado.id, false);
    const lineas = await obtenerDb()
      .select({ precioUnitario: ventaLinea.precioUnitario })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, vendida.ventaId));
    expect(lineas).toEqual([{ precioUnitario: "60.00" }]);
  });
});

describe("historial de contacto (casos 38 a 42)", () => {
  it("38. cambiar teléfono y correo deja dos filas con anterior, nuevo, origen y quién", async () => {
    const creado = await crearCliente(
      admin,
      nuevo({ telefono: "987654321", email: "a@example.com", direccion: "Av. Lima 1" }),
    );
    const r = await editarCliente(ventasOnline, creado.id, {
      telefono: "999111222",
      email: "b@example.com",
    });
    expect(r.campos).toEqual(["telefono", "email"]);
    const historial = await obtenerDb()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, creado.id));
    expect(historial).toHaveLength(2);
    expect(historial.find((h) => h.campo === "telefono")).toMatchObject({
      valorAnterior: "987654321",
      valorNuevo: "999111222",
      origen: "erp",
      cambiadoPor: ventasOnline.id,
    });
    expect(historial.find((h) => h.campo === "email")).toMatchObject({
      valorAnterior: "a@example.com",
      valorNuevo: "b@example.com",
    });
    expect((await fila(creado.id)).telefonoNormalizado).toBe("999111222");
    const ficha = await leerFichaCliente(admin, creado.id);
    expect(ficha.contacto?.historial).toHaveLength(2);
  });

  it("38. si la edición falla a la mitad no queda ninguna fila", async () => {
    const otro = await crearCliente(admin, nuevo());
    const creado = await crearCliente(admin, nuevo({ telefono: "987654321" }));
    // Cambia el teléfono pero el documento choca con otra ficha: todo se revierte.
    const fallo = editarCliente(admin, creado.id, {
      telefono: "911222333",
      numeroDocumento: (await fila(otro.id)).numeroDocumento,
    });
    expect(await codigoDe(fallo)).toBe("CLIENTE_YA_EXISTE");
    const historial = await obtenerDb()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, creado.id));
    expect(historial).toEqual([]);
    expect((await fila(creado.id)).telefono).toBe("987654321");
  });

  it("39. el historial no se puede editar ni borrar", async () => {
    const creado = await crearCliente(admin, nuevo({ telefono: "987654321" }));
    await editarCliente(admin, creado.id, { telefono: "911111111" });
    const db = obtenerDb();
    const actualizar = db
      .update(clienteContactoHistorial)
      .set({ valorNuevo: "x" })
      .where(eq(clienteContactoHistorial.clienteId, creado.id));
    await expect(actualizar).rejects.toThrow();
    const borrar = db
      .delete(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, creado.id));
    await expect(borrar).rejects.toThrow();
  });

  it("40. guardar sin cambios no crea filas ni auditoría", async () => {
    const creado = await crearCliente(admin, nuevo({ telefono: "987654321" }));
    const antes = (await auditoriaDe(creado.id)).length;
    const r = await editarCliente(admin, creado.id, { telefono: "987654321" });
    expect(r.campos).toEqual([]);
    expect(
      await obtenerDb()
        .select()
        .from(clienteContactoHistorial)
        .where(eq(clienteContactoHistorial.clienteId, creado.id)),
    ).toEqual([]);
    expect((await auditoriaDe(creado.id)).length).toBe(antes);
  });

  it("41. la auditoría lista los campos sin teléfono, correo ni dirección; el historial sí los tiene", async () => {
    const creado = await crearCliente(
      admin,
      nuevo({ telefono: "987123456", email: "luis@example.com", direccion: "Jr. Secreto 123" }),
    );
    await editarCliente(admin, creado.id, {
      telefono: "955443322",
      email: "luis2@example.com",
      direccion: "Jr. Nuevo 456",
    });
    const texto = JSON.stringify(await auditoriaDe(creado.id));
    for (const valor of [
      "987123456",
      "955443322",
      "luis@example.com",
      "luis2@example.com",
      "Jr. Secreto",
      "Jr. Nuevo",
    ]) {
      expect(texto, valor).not.toContain(valor);
    }
    expect(texto).toContain("telefono");
    const ficha = await leerFichaCliente(admin, creado.id);
    expect(JSON.stringify(ficha.contacto?.historial)).toContain("955443322");
  });

  it("el documento de una ficha con ventas no se edita; sin ventas solo lo corrige el admin", async () => {
    const sinVentas = await crearCliente(admin, nuevo());
    expect(
      await codigoDe(editarCliente(encargada, sinVentas.id, { numeroDocumento: dniAlAzar() })),
    ).toBe("NO_AUTORIZADO");
    const corregido = dniAlAzar();
    const r = await editarCliente(admin, sinVentas.id, { numeroDocumento: corregido });
    expect(r.campos).toEqual(["documento"]);
    expect((await fila(sinVentas.id)).numeroDocumento).toBe(corregido);

    const conVenta = await crearCliente(admin, nuevo());
    const skuId = await skuConStock({ precio: "60.00", stock: 2, costo: "20" });
    await registrarVenta(
      encargada,
      token,
      ventaSimple(skuId, 1, "60.00", { clienteId: conVenta.id }),
      null,
    );
    expect(
      await codigoDe(editarCliente(admin, conVenta.id, { numeroDocumento: dniAlAzar() })),
    ).toBe("DOCUMENTO_NO_EDITABLE");
    // Con RUC la dirección sigue siendo obligatoria al editar.
    const empresa = await crearCliente(
      admin,
      nuevo({ tipoDocumento: "6", numeroDocumento: rucAlAzar(), direccion: "Av. Lima 1" }),
    );
    await expect(editarCliente(admin, empresa.id, { direccion: null })).rejects.toThrow(
      /dirección fiscal/,
    );
  });
});

describe("consentimientos (casos 43 y 44)", () => {
  it("43. retirar el de la fecha de nacimiento la borra y deja auditoría sin la fecha", async () => {
    const creado = await crearCliente(
      admin,
      nuevo({ consienteFechaNacimiento: true, fechaNacimiento: "1990-05-17" }),
    );
    expect((await fila(creado.id)).fechaNacimiento).toBe("1990-05-17");
    expect(
      await cambiarConsentimiento(encargada, creado.id, {
        tipo: "fecha_nacimiento",
        consiente: false,
      }),
    ).toBe(true);
    expect(await fila(creado.id)).toMatchObject({
      fechaNacimiento: null,
      consienteFechaNacimiento: false,
      consentimientoFechaNacimientoEn: null,
    });
    const texto = JSON.stringify(await auditoriaDe(creado.id));
    expect(texto).toContain("fecha_nacimiento_retirada");
    expect(texto).not.toContain("1990-05-17");
  });

  it("24. los consentimientos dados al registrarse quedan en la auditoría del alta, sin la fecha", async () => {
    const creado = await crearCliente(
      admin,
      nuevo({
        aceptaMarketing: true,
        consienteFechaNacimiento: true,
        fechaNacimiento: "1985-03-09",
      }),
    );
    const [alta] = (await auditoriaDe(creado.id)).filter((a) => a.accion === "crear");
    expect(alta?.despues).toMatchObject({
      consentimientos: ["marketing_aceptado", "fecha_nacimiento_aceptada"],
    });
    expect(JSON.stringify(alta)).not.toContain("1985-03-09");

    const sinNada = await crearCliente(admin, nuevo());
    const [altaSinNada] = (await auditoriaDe(sinNada.id)).filter((a) => a.accion === "crear");
    expect(altaSinNada?.despues).not.toHaveProperty("consentimientos");
  });

  it("43. una fecha de nacimiento sin consentimiento no se guarda", async () => {
    expect(await codigoDe(crearCliente(admin, nuevo({ fechaNacimiento: "1990-05-17" })))).toBe(
      "CONSENTIMIENTO_REQUERIDO",
    );
  });

  it("44. dar marketing guarda la fecha; retirarla la borra", async () => {
    const creado = await crearCliente(admin, nuevo());
    expect(await cambiarConsentimiento(admin, creado.id, { tipo: "marketing", acepta: true })).toBe(
      true,
    );
    const dado = await fila(creado.id);
    expect(dado.aceptaMarketing).toBe(true);
    expect(dado.consentimientoEn).toBeInstanceOf(Date);
    expect(await cambiarConsentimiento(admin, creado.id, { tipo: "marketing", acepta: true })).toBe(
      false,
    );
    expect(
      await cambiarConsentimiento(admin, creado.id, { tipo: "marketing", acepta: false }),
    ).toBe(true);
    expect(await fila(creado.id)).toMatchObject({ aceptaMarketing: false, consentimientoEn: null });
  });
});

describe("lista de precios (casos 49 a 52)", () => {
  async function listaDeClub(activo = true): Promise<string> {
    const [l] = await obtenerDb()
      .insert(listaPrecio)
      .values({
        nombre: `Club IT ${randomBytes(4).toString("hex")}`,
        tipo: "cliente",
        activo,
        createdBy: admin.id,
      })
      .returning({ id: listaPrecio.id });
    if (!l) throw new Error("No se creó la lista.");
    return l.id;
  }

  it("50. solo se asigna una lista de cliente activa; quitarla deja null", async () => {
    const creado = await crearCliente(admin, nuevo());
    const [base] = await obtenerDb().select().from(listaPrecio).where(eq(listaPrecio.tipo, "base"));
    expect(await codigoDe(asignarListaPrecio(admin, creado.id, base?.id ?? ""))).toBe(
      "LISTA_NO_ASIGNABLE",
    );
    expect(await codigoDe(asignarListaPrecio(admin, creado.id, await listaDeClub(false)))).toBe(
      "LISTA_NO_ASIGNABLE",
    );
    expect(
      await codigoDe(asignarListaPrecio(admin, creado.id, "00000000-0000-4000-8000-000000000000")),
    ).toBe("LISTA_NO_EXISTE");
    const club = await listaDeClub();
    expect(await asignarListaPrecio(admin, creado.id, club)).toBe(true);
    expect((await fila(creado.id)).listaPrecioId).toBe(club);
    expect((await leerFichaCliente(gerente, creado.id)).listaPrecioId).toBe(club);
    expect(await asignarListaPrecio(admin, creado.id, null)).toBe(true);
    expect((await fila(creado.id)).listaPrecioId).toBeNull();
  });

  it("lista las listas de clientes (sin la base) para quien ve clientes, y filtra por ellas", async () => {
    const club = await listaDeClub();
    const creado = await crearCliente(admin, nuevo());
    await asignarListaPrecio(admin, creado.id, club);
    for (const a of [admin, encargada, gerente, ventasOnline]) {
      const listas = await listarListasDeClientes(a);
      expect(listas.map((l) => l.id)).toContain(club);
      expect(Object.keys(listas[0] ?? {}).sort()).toEqual(["activo", "id", "nombre"]);
    }
    for (const a of [vendedora, contador, compras, operaciones]) {
      expect(await codigoDe(listarListasDeClientes(a))).toBe("NO_AUTORIZADO");
    }
    const filtrada = await listarClientes(gerente, { listaPrecioId: club });
    expect(filtrada.filas.map((f) => f.id)).toEqual([creado.id]);
    expect(filtrada.filas[0]?.listaNombre).toMatch(/^Club IT /);
  });

  it("52. la asignación deja auditoría con la lista anterior, la nueva y quién", async () => {
    const creado = await crearCliente(admin, nuevo());
    const club = await listaDeClub();
    await asignarListaPrecio(admin, creado.id, club);
    const [a] = await auditoriaDe(creado.id);
    expect(a).toMatchObject({
      accion: "modificar",
      usuarioId: admin.id,
      antes: { listaPrecioId: null },
      despues: { listaPrecioId: club },
    });
  });

  it("45 a 51. con base S/ 100 y club S/ 95, el cliente paga 95; cambiar la lista no reescribe la venta; una lista inactiva se ignora", async () => {
    const skuId = await skuConStock({ precio: "100.00", stock: 3, costo: "20" });
    const club = await listaDeClub();
    await obtenerDb().insert(precio).values({
      listaPrecioId: club,
      skuId,
      cantidadMinima: 1,
      precio: "95.00",
      vigenteDesde: vigenteHaceUnMinuto(),
      createdBy: admin.id,
    });
    const creado = await crearCliente(admin, nuevo());
    await asignarListaPrecio(admin, creado.id, club);

    const vendida = await registrarVenta(
      encargada,
      token,
      ventaSimple(skuId, 1, "95.00", { clienteId: creado.id }),
      null,
    );
    expect(vendida.total).toBe("95.00");

    await asignarListaPrecio(admin, creado.id, null);
    const [linea] = await obtenerDb()
      .select({ precioUnitario: ventaLinea.precioUnitario, origen: ventaLinea.origenPrecio })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, vendida.ventaId));
    expect(linea).toEqual({ precioUnitario: "95.00", origen: "lista_cliente" });

    // Sin lista: la base, S/ 100.
    const sinLista = await registrarVenta(
      encargada,
      token,
      ventaSimple(skuId, 1, "100.00", { clienteId: creado.id }),
      null,
    );
    expect(sinLista.total).toBe("100.00");

    // Una lista desactivada no se aplica: las cotizaciones solo leen listas activas.
    await asignarListaPrecio(admin, creado.id, club);
    await obtenerDb().update(listaPrecio).set({ activo: false }).where(eq(listaPrecio.id, club));
    const precios = await leerPreciosVigentes(obtenerDb(), [skuId], club);
    expect(precios.every((p) => p.esBase)).toBe(true);
  });
});

describe("búsqueda (regla 21)", () => {
  it("por documento (prefijo), nombre sin tildes y teléfono; con el mínimo de caracteres", async () => {
    const dni = dniAlAzar();
    const tel = telefonoAlAzar();
    const creado = await crearCliente(
      admin,
      nuevo({ numeroDocumento: dni, nombre: "José Núñez Quispe", telefono: tel }),
    );
    const ids = async (f: Parameters<typeof listarClientes>[1]) =>
      (await listarClientes(admin, f)).filas.map((x) => x.id);
    expect(await ids({ documento: dni.slice(0, 5) })).toContain(creado.id);
    expect(await ids({ nombre: "jose nunez" })).toContain(creado.id);
    expect(await ids({ nombre: "NUÑEZ QUI" })).toContain(creado.id);
    expect(await ids({ telefono: `+51 ${tel}` })).toContain(creado.id);
    expect(await codigoDe(listarClientes(admin, { documento: "12" }))).toBe("BUSQUEDA_MUY_CORTA");
    expect(await codigoDe(listarClientes(admin, { nombre: "jo" }))).toBe("BUSQUEDA_MUY_CORTA");
    expect(await codigoDe(listarClientes(admin, { telefono: "98765" }))).toBe("BUSQUEDA_MUY_CORTA");
    // Un comodín de LIKE escrito por el usuario no es un comodín.
    expect(await ids({ nombre: "%%%" })).toEqual([]);
  });

  it("filtra por estado, y la lista nunca trae el contacto", async () => {
    const creado = await crearCliente(admin, nuevo({ telefono: "987654321" }));
    await cambiarEstadoCliente(admin, creado.id, false);
    const activos = await listarClientes(admin, {
      documento: (await fila(creado.id)).numeroDocumento,
    });
    expect(activos.filas).toEqual([]);
    const inactivos = await listarClientes(admin, {
      documento: (await fila(creado.id)).numeroDocumento,
      estado: "inactivos",
    });
    expect(inactivos.filas.map((f) => f.id)).toEqual([creado.id]);
    expect(JSON.stringify(inactivos)).not.toContain("987654321");
  });
});

describe("caja y pedidos (entrega 3c, casos 58 a 62)", () => {
  it("58. la caja ve el nombre de la lista activa del cliente, y solo eso de más", async () => {
    const datos = nuevo();
    const creado = await crearCliente(admin, datos);
    const [club] = await obtenerDb()
      .insert(listaPrecio)
      .values({
        nombre: `Club Caja ${randomBytes(4).toString("hex")}`,
        tipo: "cliente",
        createdBy: admin.id,
      })
      .returning({ id: listaPrecio.id, nombre: listaPrecio.nombre });
    await asignarListaPrecio(admin, creado.id, club?.id ?? null);

    const [enCaja] = await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento);
    expect(enCaja?.listaNombre).toBe(club?.nombre);
    expect((await leerClienteEnCaja(vendedora, token, creado.id)).listaNombre).toBe(club?.nombre);
    expect(Object.keys(enCaja ?? {}).sort()).toEqual([
      "direccion",
      "id",
      "listaNombre",
      "nombre",
      "numeroDocumento",
      "tipoDocumento",
    ]);

    // Una lista desactivada no se aplica y por eso no se muestra.
    await obtenerDb()
      .update(listaPrecio)
      .set({ activo: false })
      .where(eq(listaPrecio.id, club?.id ?? ""));
    const [sinLista] = await buscarClientesPorDocumento(vendedora, token, datos.numeroDocumento);
    expect(sinLista?.listaNombre).toBeNull();
  });

  it("60. el cliente nuevo desde la caja nace con canal caja", async () => {
    const creado = await registrarClienteRapido(vendedora, token, nuevo());
    expect((await fila(creado.id)).canalOrigen).toBe("caja");
    expect(creado.listaNombre).toBeNull();
  });

  it("62. en pedidos se busca por nombre o teléfono: ventas_online, encargada y admin; operaciones no", async () => {
    const tel = telefonoAlAzar();
    const creado = await crearCliente(
      admin,
      nuevo({ nombre: "Marisol Quispe Huamán", telefono: tel }),
    );
    for (const a of [ventasOnline, encargada, admin]) {
      const porNombre = await buscarClientesParaPedidoPorTexto(a, { nombre: "marisol quispe" });
      expect(porNombre.map((c) => c.id)).toContain(creado.id);
      const porTelefono = await buscarClientesParaPedidoPorTexto(a, { telefono: `+51 ${tel}` });
      expect(porTelefono.find((c) => c.id === creado.id)?.telefono).toBe(tel);
    }
    for (const a of [operaciones, gerente, vendedora, contador, compras]) {
      expect(
        await codigoDe(buscarClientesParaPedidoPorTexto(a, { nombre: "marisol quispe" })),
      ).toBe("NO_AUTORIZADO");
    }
    expect(await codigoDe(buscarClientesParaPedidoPorTexto(ventasOnline, { nombre: "ma" }))).toBe(
      "BUSQUEDA_MUY_CORTA",
    );
    expect(
      await codigoDe(buscarClientesParaPedidoPorTexto(ventasOnline, { telefono: "98765" })),
    ).toBe("BUSQUEDA_MUY_CORTA");
    expect(await codigoDe(buscarClientesParaPedidoPorTexto(ventasOnline, {}))).toBe(
      "BUSQUEDA_VACIA",
    );

    await cambiarEstadoCliente(admin, creado.id, false);
    expect(
      (await buscarClientesParaPedidoPorTexto(ventasOnline, { nombre: "marisol quispe" })).map(
        (c) => c.id,
      ),
    ).not.toContain(creado.id);
  });

  it("5. la caja no pisa un correo que la ficha ya tiene: igual o distinto, devuelve false sin dejar rastro", async () => {
    const creado = await crearCliente(admin, nuevo({ email: "titular@example.com" }));
    const antes = (await auditoriaDe(creado.id)).length;
    // Otro correo distinto: no se cambia.
    expect(
      await guardarCorreoEnFichaDesdeCaja(vendedora, token, creado.id, "otro@example.com"),
    ).toBe(false);
    // El mismo correo: tampoco hay cambio.
    expect(
      await guardarCorreoEnFichaDesdeCaja(vendedora, token, creado.id, "titular@example.com"),
    ).toBe(false);
    expect((await fila(creado.id)).email).toBe("titular@example.com");
    expect(
      await obtenerDb()
        .select()
        .from(clienteContactoHistorial)
        .where(eq(clienteContactoHistorial.clienteId, creado.id)),
    ).toEqual([]);
    expect((await auditoriaDe(creado.id)).length).toBe(antes);
    // Quien lo cambia es la ficha (clientes.editar), con su historial.
    await editarCliente(admin, creado.id, { email: "otro@example.com" });
    expect((await fila(creado.id)).email).toBe("otro@example.com");
  });

  it("5. el correo del cobro se guarda en la ficha con su historial, y VARIOS no", async () => {
    const creado = await crearCliente(admin, nuevo());
    expect(
      await guardarCorreoEnFichaDesdeCaja(vendedora, token, creado.id, " Rosa@Example.com "),
    ).toBe(true);
    expect((await fila(creado.id)).email).toBe("Rosa@Example.com");
    // Una segunda vez ya no hace nada: la ficha tiene correo.
    expect(
      await guardarCorreoEnFichaDesdeCaja(vendedora, token, creado.id, "Rosa@Example.com"),
    ).toBe(false);
    const [h] = await obtenerDb()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, creado.id));
    expect(h).toMatchObject({
      campo: "email",
      valorAnterior: null,
      valorNuevo: "Rosa@Example.com",
      origen: "erp",
      cambiadoPor: vendedora.id,
    });
    expect(JSON.stringify(await auditoriaDe(creado.id))).not.toContain("example.com");

    expect(
      await codigoDe(guardarCorreoEnFichaDesdeCaja(vendedora, token, creado.id, "no-es-correo")),
    ).not.toBeUndefined();
    const [varios] = await obtenerDb().select().from(cliente).where(eq(cliente.tipoDocumento, "0"));
    expect(
      await codigoDe(guardarCorreoEnFichaDesdeCaja(vendedora, token, varios?.id ?? "", "a@b.pe")),
    ).toBe("CLIENTE_NO_EXISTE");
    const deOtraTienda = await actorDemo("demo.vendedora");
    expect(
      await codigoDe(guardarCorreoEnFichaDesdeCaja(deOtraTienda, token, creado.id, "a@b.pe")),
    ).toBe("NO_AUTORIZADO");
    expect(
      await codigoDe(guardarCorreoEnFichaDesdeCaja(contador, token, creado.id, "a@b.pe")),
    ).toBe("NO_AUTORIZADO");
  });
});

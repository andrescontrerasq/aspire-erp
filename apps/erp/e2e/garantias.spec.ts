// Garantías (docs/modulos/garantias.md; entrega 10.5d): consulta, recibir en tienda, enviar al
// proveedor, responder y resolver (nota de crédito y cambio), la devolución por falla del POS que va
// al almacén de garantía y su liquidación, y los datos del cliente que operaciones no ve.
import {
  cerrarConexion,
  crearProveedor,
  fijarPlazosProducto,
  listarLocales,
  buscarVentaParaDevolver,
  recibirCaso,
  registrarVenta,
} from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import {
  actorDe,
  cajaConTurnoYToken,
  ingresarComo,
  productoParaVender,
  rucAlAzar,
  sufijo,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** Una boleta de una unidad (sin cliente) de un producto con garantía de `meses`. */
async function ventaConGarantia(token: string, meses = 6) {
  const p = await productoParaVender({ tallas: ["M"], precio: "289.90", stock: 4 });
  await fijarPlazosProducto(
    await actorDe("admin"),
    p.id,
    { garantiaMeses: meses, garantiaProveedorMeses: null },
    null,
  );
  const m = p.skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const vendida = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: "289.90" }],
    },
    null,
  );
  const numero = `${vendida.serie}-${String(vendida.correlativo)}`;
  const venta = await buscarVentaParaDevolver(await actorDe("encargada"), {
    serie: vendida.serie,
    correlativo: vendida.correlativo,
  });
  const lineaId = venta.lineas[0]?.ventaLineaId;
  if (!lineaId) throw new Error("La venta no tiene líneas.");
  return { numero, nombre: p.nombre, lineaId };
}

/** El caso abierto con `core`, como lo recibiría la encargada de TDA1. */
async function casoRecibido(lineaId: string, telefono = "955123456") {
  const tienda = (await listarLocales(await actorDe("admin"))).find((l) => l.codigo === "TDA1");
  if (!tienda) throw new Error("Falta TDA1.");
  return recibirCaso(
    await actorDe("encargada"),
    {
      localId: tienda.id,
      ventaLineaId: lineaId,
      cantidad: 1,
      telefono,
      contactoNombre: "María Quispe",
      consentimientoContacto: true,
      falla: "La suela se despega",
      accesorios: "Con caja",
    },
    null,
  );
}

async function proveedorDePrueba(): Promise<string> {
  const razonSocial = `Distribuidora ${sufijo(5)} S.A.C.`;
  await crearProveedor(
    await actorDe("admin"),
    { ruc: rucAlAzar(), razonSocial, contacto: null, telefono: null, email: null, direccion: null },
    null,
  );
  return razonSocial;
}

function aceptarConfirmaciones(page: Page) {
  page.on("dialog", (d) => void d.accept());
}

test("recibir, enviar, responder y resolver con nota de crédito", async ({ page }) => {
  aceptarConfirmaciones(page);
  const { token } = await cajaConTurnoYToken(page);
  const { numero, nombre } = await ventaConGarantia(token);
  const proveedor = await proveedorDePrueba();

  // La encargada consulta por el comprobante y recibe el producto.
  await ingresarComo(page, "encargada");
  await page.goto("/garantias/consulta");
  await page.getByLabel("Serie o comprobante").fill(numero);
  await page.getByRole("button", { name: "Consultar" }).click();
  await expect(page.getByTestId("vigencia")).toContainText("Garantía vigente hasta");
  await page.getByTestId("recibir-en-garantia").click();
  await page.getByLabel("Falla", { exact: true }).fill("La suela se despega");
  await page.getByLabel("Accesorios y estado con que llega").fill("Con su caja");
  await page.getByLabel("Teléfono de contacto").fill("955123456");
  // Venta sin cliente: pide el nombre y su consentimiento.
  await page.getByRole("button", { name: "Recibir y abrir el caso" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("no tiene cliente");
  await page.getByLabel("Nombre del cliente").fill("María Quispe");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Recibir y abrir el caso" }).click();
  await expect(page).toHaveURL(/\/garantias\/[0-9a-f-]+\?hecho=recibido$/);
  const numeroCaso =
    (await page.getByTestId("caso-numero").textContent())?.match(/GR-\d+/)?.[0] ?? "";
  expect(numeroCaso).toMatch(/^GR-\d{6}$/);
  await expect(page.getByTestId("caso-estado")).toHaveText("Recibido en tienda");
  await expect(page.getByTestId("cliente-caso")).toContainText("María Quispe");

  // La constancia: A4 y rollo de 80 mm, sin precios.
  await page.getByTestId("constancia").click();
  await expect(page.getByTestId("constancia-numero")).toHaveText(numeroCaso);
  await expect(page.getByTestId("constancia-hoja")).not.toContainText("S/");
  await page.getByTestId("cambiar-formato").click();
  const ancho = await page
    .getByTestId("constancia-hoja")
    .evaluate((e) => e.getBoundingClientRect().width);
  expect(ancho).toBeGreaterThan(290);
  expect(ancho).toBeLessThan(310);

  // Operaciones lo envía al proveedor y anota la respuesta; no ve al cliente.
  await ingresarComo(page, "operaciones");
  await page.goto("/garantias");
  await page.getByTestId(`caso-${numeroCaso}`).getByRole("link", { name: numeroCaso }).click();
  await expect(page.getByTestId("cliente-oculto")).toBeVisible();
  await page.getByLabel("Proveedor").selectOption({ label: proveedor });
  await page.getByLabel("Guía o número de servicio").fill("GUIA-77");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.getByTestId("caso-estado")).toHaveText("Con el proveedor");
  await page.getByLabel("Qué respondió").selectOption("reponer");
  await page.getByLabel("Diagnóstico").fill("Defecto de pegado");
  await page.getByRole("button", { name: "Anotar la respuesta" }).click();
  await expect(page.getByTestId("caso-estado")).toHaveText("Respondido");
  // Operaciones gestiona, no resuelve con el cliente.
  await expect(
    page.getByRole("button", { name: "Emitir la nota de crédito y cerrar" }),
  ).toHaveCount(0);

  // La encargada resuelve con nota de crédito y devuelve el dinero en efectivo.
  await ingresarComo(page, "encargada");
  await page.goto("/garantias");
  await page.getByTestId(`caso-${numeroCaso}`).getByRole("link", { name: numeroCaso }).click();
  await page.getByLabel("Resolución").last().selectOption("nota_credito");
  await page.getByRole("button", { name: "Emitir la nota de crédito y cerrar" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("nota de crédito");
  await expect(page.getByTestId("caso-estado")).toHaveText("Cerrado");
  await page.getByTestId("ver-nota").click();
  await expect(page.getByTestId("nota-total")).toContainText("S/ 289.90");

  // La unidad quedó en el almacén de garantía; operaciones la liquida con el proveedor.
  await ingresarComo(page, "operaciones");
  await page.goto("/garantias/almacen");
  const unidad = page.getByTestId(`unidad-${numeroCaso}`);
  await expect(unidad).toContainText(nombre);
  await unidad.getByLabel("El proveedor").selectOption("nota_credito_proveedor");
  await unidad.getByLabel("N.º de la nota").fill("NC-100");
  await unidad.getByLabel("Monto (sin IGV)").fill("100.00");
  await unidad.getByRole("button", { name: "Liquidar la unidad" }).click();
  // Liquidada, sale de la lista.
  await expect(page.getByTestId(`unidad-${numeroCaso}`)).toHaveCount(0);
});

test("cambio por otra unidad igual: sin comprobante, la fallada va al almacén de garantía", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { lineaId, nombre } = await ventaConGarantia(token);
  const caso = await casoRecibido(lineaId);

  await ingresarComo(page, "encargada");
  await page.goto(`/garantias/${caso.id}`);
  await page.getByLabel("Resolución").first().selectOption("cambio_misma_unidad");
  await page.getByRole("button", { name: "Cerrar el caso" }).click();
  await expect(page.getByTestId("caso-estado")).toHaveText("Cerrado");
  // Sin comprobante: no hay nota de crédito.
  await expect(page.getByTestId("ver-nota")).toHaveCount(0);
  await expect(page.getByTestId("historial-caso")).toContainText("Cerrado con el cliente");

  await ingresarComo(page, "operaciones");
  await page.goto("/garantias/almacen");
  await expect(page.getByTestId(`unidad-${caso.numero}`)).toContainText(nombre);
});

test("la devolución por falla del POS que va a garantía se liquida desde el almacén de garantía", async ({
  page,
}) => {
  aceptarConfirmaciones(page);
  const { token } = await cajaConTurnoYToken(page);
  const { numero, nombre } = await ventaConGarantia(token);

  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await ingresarComo(page, "encargada");
  await page.goto("/caja/devolucion");
  await page.getByTestId("buscar-comprobante").fill(numero);
  await page.getByTestId("buscar-comprobante").press("Enter");
  await page.getByTestId("linea-devolver").getByRole("checkbox").check();
  await page.getByLabel("Falla del producto").check();
  await expect(page.getByTestId("recibir-en-garantia")).toBeVisible();
  await page.getByTestId("va-a-garantia").check();
  await page.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);

  // Entra al almacén de garantía sin caso; operaciones la liquida: el proveedor no la cubre.
  await ingresarComo(page, "operaciones");
  await page.goto("/garantias/almacen");
  const unidad = page.getByRole("listitem").filter({ hasText: nombre });
  await expect(unidad).toContainText("Devolución por falla del POS (sin caso)");
  await unidad.getByLabel("El proveedor", { exact: true }).selectOption("danado");
  await unidad.getByRole("button", { name: "Liquidar la unidad" }).click();
  await expect(unidad.getByTestId("mensaje-error")).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: nombre })).toHaveCount(0);
});

test("operaciones y compras ven el caso sin el nombre ni el teléfono del cliente", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { lineaId } = await ventaConGarantia(token);
  const caso = await casoRecibido(lineaId, "955987123");

  for (const quien of ["operaciones", "compras"] as const) {
    await ingresarComo(page, quien);
    await page.goto("/garantias");
    await expect(page.getByTestId(`caso-${caso.numero}`)).toBeVisible();
    await expect(page.locator("main")).not.toContainText("955987123");
    await expect(page.locator("main")).not.toContainText("María Quispe");
    await page.goto(`/garantias/${caso.id}`);
    await expect(page.getByTestId("cliente-oculto")).toBeVisible();
    await expect(page.locator("main")).not.toContainText("955987123");
    await page.goto(`/hojas/garantia/${caso.id}`);
    await expect(page.getByTestId("constancia-hoja")).not.toContainText("955987123");
  }

  await ingresarComo(page, "encargada");
  await page.goto(`/garantias/${caso.id}`);
  await expect(page.getByTestId("cliente-caso")).toContainText("955987123");

  // La vendedora recibe pero no resuelve (GS-40).
  await ingresarComo(page, "vendedora");
  await page.goto(`/garantias/${caso.id}`);
  await expect(page.getByRole("button", { name: "Cerrar el caso" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Emitir la nota de crédito y cerrar" }),
  ).toHaveCount(0);
});

test("plazos de garantía: el admin los fija en la ficha del producto y el gerente ve el análisis", async ({
  page,
}) => {
  const p = await productoParaVender({ tallas: ["M"], precio: "89.90", stock: 1 });
  await ingresarComo(page, "admin");
  await page.goto(`/catalogo/productos/${p.id}`);
  await expect(page.getByTestId("garantia-vigente")).toContainText("Sin garantía comercial");
  await page.getByLabel("Garantía del producto (meses)").fill("8");
  await page.getByRole("button", { name: "Guardar plazos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Plazos guardados.");
  await page.reload();
  await expect(page.getByTestId("garantia-vigente")).toContainText("8 meses de garantía");

  await ingresarComo(page, "gerente");
  await page.goto("/analisis/garantias");
  await expect(page.getByRole("heading", { name: "Tasa de fallas por marca" })).toBeVisible();
  await expect(page.getByTestId("a-revisar")).toBeVisible();
});

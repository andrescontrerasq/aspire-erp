// Cliente, factura, boleta identificada y pago con nota de crédito en la caja
// (docs/modulos/pos.md, secciones 5, 6 y 9; entrega C2c).
import {
  asignarListaPrecio,
  cambiarEstadoCliente,
  cerrarConexion,
  crearCliente,
  crearLista,
  guardarEscalas,
  leerFichaCliente,
} from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import {
  actorDe,
  cajaConTurno,
  cajaConTurnoYToken,
  ingresarComo,
  notaDeCreditoDePrueba,
  productoParaVender,
  rucAlAzar,
  sufijo,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** El diálogo de impresión no se abre en las pruebas. */
async function sinImprimir(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
}

async function escanear(page: Page, codigo: string) {
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(codigo);
  await lector.press("Enter");
  await expect(lector).toHaveValue("");
}

/** DNI ficticio al azar (las corridas se acumulan en la base). */
const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

/** Abre el cobro con F4 cuando el carrito ya está cotizado con ese total. */
async function abrirCobro(page: Page, total: string) {
  await expect(page.getByTestId("total-venta")).toHaveText(total);
  await expect(page.getByRole("button", { name: "Cobrar (F4)" })).toBeEnabled();
  await page.keyboard.press("F4");
  await expect(page.getByTestId("cobro")).toBeVisible();
}

/** Cobra en efectivo exacto y espera el ticket. */
async function cobrarExacto(page: Page) {
  const cobro = page.getByTestId("cobro");
  await cobro.getByRole("button", { name: "Exacto" }).click();
  await expect(cobro.getByTestId("vuelto")).toHaveText("S/ 0.00");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();
  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
}

test("boleta de S/ 750: pide el DNI, se registra al cliente y la boleta lo lleva", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["L"], precio: "250.00", stock: 3 });
  const l = skus.L;
  if (!l) throw new Error("Falta el SKU L.");
  await cajaConTurno(page);
  await sinImprimir(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");

  await escanear(page, l.codigoBarras);
  const linea = page.getByTestId(`linea-${l.codigoSku}`);
  await linea.getByRole("textbox").fill("3");
  await linea.getByRole("textbox").press("Enter");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 750.00");
  await expect(page.getByTestId("cliente-venta")).toHaveText("VARIOS");
  await expect(page.getByTestId("problema-comprobante")).toContainText(
    "Desde S/ 700.00 la boleta necesita el DNI",
  );

  // F4 no cobra: abre el cliente y dice por qué.
  await page.keyboard.press("F4");
  const dialogo = page.getByTestId("dialogo-cliente");
  await expect(dialogo).toContainText("Desde S/ 700.00 la boleta necesita el DNI");
  const dni = dniAlAzar();
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  const registro = dialogo.getByTestId("registro-cliente");
  await expect(registro.getByTestId("registro-tipo")).toHaveValue("1");
  await expect(registro.getByTestId("registro-nombre")).toBeFocused();
  await registro.getByTestId("registro-nombre").fill("Rosa Quispe E2E");
  await registro.getByTestId("registro-nombre").press("Enter");

  await expect(dialogo).toBeHidden();
  await expect(page.getByTestId("cliente-venta")).toContainText("Rosa Quispe E2E");
  await expect(page.getByTestId("cliente-venta")).toContainText(`DNI ${dni}`);
  await expect(page.getByTestId("problema-comprobante")).toBeHidden();
  await expect(page.getByTestId("comprobante-01")).toBeDisabled();

  // El cliente sobrevive a una recarga (la pestaña guarda solo su id).
  await page.reload();
  await expect(page.getByTestId("cliente-venta")).toContainText("Rosa Quispe E2E");
  // F4 espera a que el carrito recuperado se vuelva a cotizar.
  await expect(page.getByTestId("problema-comprobante")).toBeHidden();
  await abrirCobro(page, "S/ 750.00");
  await cobrarExacto(page);
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("BOLETA DE VENTA ELECTRÓNICA");
  await expect(ticket).toContainText("Rosa Quispe E2E");
  await expect(ticket).toContainText(dni);
});

test("factura con registro rápido por RUC; la segunda vez el cliente ya se encuentra", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "120.00", stock: 4 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await cajaConTurno(page);
  await sinImprimir(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");

  await escanear(page, m.codigoBarras);
  await expect(page.getByTestId("comprobante-01")).toBeDisabled();
  await page.keyboard.press("F2");
  const dialogo = page.getByTestId("dialogo-cliente");
  const ruc = rucAlAzar();
  await dialogo.getByTestId("cliente-numero").fill(ruc);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  const registro = dialogo.getByTestId("registro-cliente");
  await expect(registro.getByTestId("registro-tipo")).toHaveValue("6");
  await registro.getByTestId("registro-nombre").fill("Club Deportivo E2E S.A.C.");
  // Sin la dirección fiscal no se registra.
  await registro.getByTestId("registrar-cliente").click();
  await expect(registro.getByTestId("error-direccion")).toHaveText(
    "Con RUC, escribe la dirección fiscal: va en la factura.",
  );
  await registro.getByTestId("registro-direccion").fill("Av. Arequipa 1234, Lince");
  await registro.getByTestId("registrar-cliente").click();

  await expect(dialogo).toBeHidden();
  // Con RUC, pasa solo a factura (punto 37).
  await expect(page.getByTestId("comprobante-01")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("cliente-venta")).toContainText(`RUC ${ruc}`);
  await abrirCobro(page, "S/ 120.00");
  await cobrarExacto(page);
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("FACTURA ELECTRÓNICA");
  await expect(ticket).toContainText("Club Deportivo E2E S.A.C.");
  await expect(ticket).toContainText(ruc);
  await expect(ticket).toContainText("Av. Arequipa 1234, Lince");

  // Venta nueva: el mismo RUC ya está registrado y Enter lo usa.
  await page.getByTestId("nueva-venta").click();
  await escanear(page, m.codigoBarras);
  await page.keyboard.press("F2");
  await dialogo.getByTestId("cliente-numero").fill(ruc);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  const encontrado = dialogo.getByTestId("cliente-encontrado");
  await expect(encontrado).toContainText("Club Deportivo E2E S.A.C.");
  await expect(encontrado).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialogo).toBeHidden();
  await expect(page.getByTestId("comprobante-01")).toHaveAttribute("aria-checked", "true");

  // Puede volver a boleta; quitar al cliente vuelve a VARIOS y a boleta.
  await page.getByTestId("comprobante-03").click();
  await expect(page.getByTestId("comprobante-03")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("F2");
  await dialogo.getByTestId("cliente-varios").click();
  await expect(page.getByTestId("cliente-venta")).toHaveText("VARIOS");
  await expect(page.getByTestId("comprobante-01")).toBeDisabled();
});

test("pago con nota de crédito: se usa entera, se completa el saldo y la diferencia va en efectivo", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const nota = await notaDeCreditoDePrueba(token, "80.00");
  const { skus } = await productoParaVender({ tallas: ["S"], precio: "50.00", stock: 5 });
  const s = skus.S;
  if (!s) throw new Error("Falta el SKU S.");
  await sinImprimir(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");

  await escanear(page, s.codigoBarras);
  await abrirCobro(page, "S/ 50.00");
  const cobro = page.getByTestId("cobro");
  await cobro.getByRole("button", { name: "+ Nota de crédito" }).click();
  await cobro.getByTestId("numero-nota").fill("B999-987654");
  await cobro.getByTestId("numero-nota").press("Enter");
  await expect(cobro.getByTestId("error-nota")).toHaveText(
    "No hay una nota de crédito con ese número.",
  );
  await cobro.getByTestId("numero-nota").fill(nota.numero);
  await cobro.getByTestId("numero-nota").press("Enter");
  await expect(cobro.getByTestId("pago-nota")).toContainText(nota.numero);
  await expect(cobro.getByTestId("pago-nota")).toContainText("S/ 80.00");
  // Compra de S/ 50 con un saldo de S/ 80: debe llevar S/ 30 más (sección 9).
  await expect(cobro.getByTestId("cobro-problema")).toContainText(
    "agrega productos por S/ 30.00 o más",
  );
  await expect(cobro.getByRole("button", { name: "Confirmar cobro" })).toBeDisabled();
  await cobro.getByRole("button", { name: "Volver al carrito" }).click();

  // La nota queda en el carrito mientras se agregan productos.
  await expect(page.getByTestId("nota-credito-activa")).toContainText(nota.numero);
  await escanear(page, s.codigoBarras);
  await abrirCobro(page, "S/ 100.00");
  await expect(cobro.getByTestId("pago-nota")).toContainText(nota.numero);
  await expect(cobro.getByTestId("cobro-problema")).toHaveText(
    "Faltan S/ 20.00 para completar el total.",
  );
  await cobrarExacto(page);

  const ticket = page.getByTestId("ticket");
  await expect(ticket.getByTestId("ticket-total")).toContainText("S/ 100.00");
  await expect(ticket).toContainText(`Nota de crédito ${nota.numero}`);
  await expect(ticket).toContainText("Efectivo recibido");

  // La misma nota ya no sirve.
  await page.getByTestId("nueva-venta").click();
  await escanear(page, s.codigoBarras);
  await escanear(page, s.codigoBarras);
  await abrirCobro(page, "S/ 100.00");
  await cobro.getByRole("button", { name: "+ Nota de crédito" }).click();
  await cobro.getByTestId("numero-nota").fill(nota.numero);
  await cobro.getByTestId("numero-nota").press("Enter");
  await expect(cobro.getByTestId("cobro-problema")).toHaveText("Esta nota de crédito ya se usó.");
});

// Clientes (docs/modulos/clientes.md, entrega 3c): la lista de precios del cliente en la caja, el
// documento desactivado y el correo que se guarda en la ficha.

test("cliente con lista del club: la caja muestra el nombre de la lista y cotiza el precio menor", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "100.00", stock: 3 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const admin = await actorDe("admin");
  const nombreLista = `Club E2E ${sufijo(4)}`;
  const listaId = await crearLista(admin, { nombre: nombreLista }, null);
  await guardarEscalas(admin, listaId, m.skuId, [{ cantidadMinima: 1, precio: "95.00" }], null);
  const dni = dniAlAzar();
  const cliente = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: "Cliente del club E2E",
  });
  await asignarListaPrecio(admin, cliente.id, listaId, null);

  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await escanear(page, m.codigoBarras);
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 100.00");

  await page.keyboard.press("F2");
  const dialogo = page.getByTestId("dialogo-cliente");
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  await expect(dialogo.getByTestId("cliente-encontrado-lista")).toContainText(nombreLista);
  await page.keyboard.press("Enter");
  await expect(dialogo).toBeHidden();
  await expect(page.getByTestId("cliente-lista")).toContainText(nombreLista);
  // Gana el menor: S/ 95 de la lista del club frente a S/ 100 de la base.
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 95.00");

  // Quitar al cliente vuelve al precio normal y deja de mostrar la lista.
  await page.keyboard.press("F2");
  await dialogo.getByTestId("cliente-varios").click();
  await expect(page.getByTestId("cliente-lista")).toHaveCount(0);
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 100.00");
});

test("un documento desactivado no se ofrece en la caja: el aviso dice que lo reactiven, no «búscalo»", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "29.90", stock: 2 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const admin = await actorDe("admin");
  const dni = dniAlAzar();
  const cliente = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: "Cliente desactivado E2E",
  });
  await cambiarEstadoCliente(admin, cliente.id, false, null);

  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await escanear(page, m.codigoBarras);
  await page.keyboard.press("F2");
  const dialogo = page.getByTestId("dialogo-cliente");
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  // La búsqueda no lo encuentra (está desactivado): ofrece registrarlo, y registrarlo avisa.
  const registro = dialogo.getByTestId("registro-cliente");
  await registro.getByTestId("registro-nombre").fill("Cliente desactivado E2E");
  await registro.getByTestId("registro-nombre").press("Enter");
  await expect(registro.getByTestId("registro-error")).toContainText("desactivado");
  await expect(registro.getByTestId("registro-error")).toContainText("reactiven");
  await expect(registro.getByTestId("registro-error")).not.toContainText("búscalo");
});

test("correo del cobro: se guarda en la ficha solo si se marca la casilla y la ficha no tiene uno", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "45.00", stock: 6 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const admin = await actorDe("admin");
  const sinCorreo = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre: "Cliente sin correo E2E",
  });
  const conCorreo = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre: "Cliente con correo E2E",
    email: "titular@correo.pe",
  });
  const fichaDe = async (id: string) => (await leerFichaCliente(admin, id)).contacto?.email ?? null;

  await cajaConTurno(page);
  await sinImprimir(page);
  await ingresarComo(page, "vendedora");

  /** Vende 1 unidad al cliente con ese correo; `guardar` marca la casilla de la ficha. */
  async function venderConCorreo(documento: string, correo: string, guardar: boolean) {
    await page.goto("/caja/vender");
    await escanear(page, m!.codigoBarras);
    await page.keyboard.press("F2");
    const dialogo = page.getByTestId("dialogo-cliente");
    await dialogo.getByTestId("cliente-numero").fill(documento);
    await dialogo.getByTestId("cliente-numero").press("Enter");
    // El primer resultado queda enfocado cuando llega la búsqueda; Enter lo usa.
    await expect(dialogo.getByTestId("cliente-encontrado")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialogo).toBeHidden();
    await abrirCobro(page, "S/ 45.00");
    const cobro = page.getByTestId("cobro");
    await cobro.getByRole("button", { name: "Enviar al correo" }).click();
    const bloque = cobro.getByTestId("cobro-correo");
    await bloque.getByLabel("Correo de la cliente").fill(correo);
    await bloque.getByLabel("La cliente acepta recibir su comprobante en este correo.").check();
    if (guardar) await bloque.getByTestId("guardar-correo-ficha").check();
    await cobrarExacto(page);
  }

  // Sin marcar la casilla: el correo viaja con el comprobante y la ficha sigue sin correo.
  await venderConCorreo(sinCorreo.numeroDocumento, "uno@correo.pe", false);
  expect(await fichaDe(sinCorreo.id)).toBeNull();

  // Marcada y la ficha sin correo: se guarda.
  await venderConCorreo(sinCorreo.numeroDocumento, "uno@correo.pe", true);
  expect(await fichaDe(sinCorreo.id)).toBe("uno@correo.pe");

  // Marcada pero la ficha ya tiene otro correo: no se pisa.
  await venderConCorreo(conCorreo.numeroDocumento, "otro@correo.pe", true);
  expect(await fichaDe(conCorreo.id)).toBe("titular@correo.pe");
});

test("con VARIOS el cobro no ofrece guardar el correo en una ficha", async ({ page }) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "45.00", stock: 2 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await escanear(page, m.codigoBarras);
  await abrirCobro(page, "S/ 45.00");
  const cobro = page.getByTestId("cobro");
  await cobro.getByRole("button", { name: "Enviar al correo" }).click();
  await expect(cobro.getByTestId("cobro-correo")).toBeVisible();
  await expect(cobro.getByTestId("guardar-correo-ficha")).toHaveCount(0);
});

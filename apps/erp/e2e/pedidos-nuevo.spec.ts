// Armar y editar un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 12; entrega C1b):
// cliente por documento, entrega, productos con disponible, descuento y los dos botones.
import { guardarCuentasDePago, registrarClienteParaPedido } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, ingresarComo, productoParaVender, sufijo } from "./ayudas";

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

/** Un producto con 5 unidades en TDA1 a S/ 59.90. */
async function producto() {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 5 });
  const sku = skus.M;
  if (!sku) throw new Error("Falta el SKU.");
  return sku;
}

/** La cliente se busca por su documento y, si no existe, se registra ahí mismo. */
async function elegirClienteNueva(page: Page): Promise<string> {
  const dni = dniAlAzar();
  await page.getByTestId("buscar-documento").fill(dni);
  await page.getByTestId("buscar-documento").press("Enter");
  await expect(page.getByTestId("registrar-cliente")).toBeVisible();
  await page.getByTestId("cliente-nombre").fill(`Rosa Quispe ${sufijo(3)}`);
  await page.getByTestId("cliente-telefono").fill("999111222");
  await page.getByRole("button", { name: "Registrar y elegir" }).click();
  await expect(page.getByTestId("cliente-elegida")).toContainText(dni);
  return dni;
}

async function agregarProducto(page: Page, codigoSku: string) {
  await page.getByTestId("buscar-producto").fill(codigoSku);
  await page.getByTestId("buscar-producto").press("Enter");
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
  await expect(page.getByTestId(`linea-${codigoSku}`)).toBeVisible();
}

/** Despacho desde el almacén de TDA1 (donde está el stock de prueba), con envío de S/ 11.80. */
async function llenarDespacho(page: Page) {
  await page.getByLabel("Dirección").fill("Av. Arequipa 1234");
  await page.getByLabel("Distrito").fill("Lince");
  await page.getByLabel("Costo de envío (con IGV)").fill("11.80");
  await page.getByLabel("Sale de").selectOption({ label: "TDA1 · Principal" });
}

test("la vendedora online arma un pedido completo y lo envía a pago", async ({ page }) => {
  const sku = await producto();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos");
  await page.getByTestId("nuevo-pedido").click();
  await expect(page.getByRole("heading", { name: "Nuevo pedido" })).toBeVisible();

  await elegirClienteNueva(page);
  // Lo que ya se sabe de la cliente se precarga en la entrega.
  await expect(page.getByLabel("Teléfono", { exact: true })).toHaveValue("999111222");
  await agregarProducto(page, sku.codigoSku);
  await page.getByTestId(`cantidad-${sku.codigoSku}`).fill("2");
  await llenarDespacho(page);

  await expect(page.getByTestId(`disponible-${sku.codigoSku}`)).toContainText("Disponible aquí: 5");
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 131.60");
  await expect(page.getByTestId(`total-linea-${sku.codigoSku}`)).toHaveText("S/ 119.80");

  await page.getByTestId("enviar-pedido").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  await expect(page.getByTestId("texto-pago")).toContainText("S/ 131.60");
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 131.60");
});

test("guardar lo deja nuevo, sin reservar, y se edita después", async ({ page }) => {
  const sku = await producto();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await elegirClienteNueva(page);
  await agregarProducto(page, sku.codigoSku);
  await llenarDespacho(page);
  await page.getByTestId("guardar-pedido").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 71.70");
  await expect(page.getByTestId("texto-pago")).toHaveCount(0);

  await page.getByTestId("editar-pedido").click();
  await expect(page.getByRole("heading", { name: /Editar PM-/ })).toBeVisible();
  await expect(page.getByTestId(`cantidad-${sku.codigoSku}`)).toHaveValue("1");
  await page.getByTestId(`cantidad-${sku.codigoSku}`).fill("3");
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 191.50");
  await page.getByTestId("guardar-pedido").click();
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 191.50");
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
});

test("un recojo sale del almacén de la tienda y no lleva envío", async ({ page }) => {
  const sku = await producto();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await elegirClienteNueva(page);
  await agregarProducto(page, sku.codigoSku);
  await page.getByLabel("Recojo en tienda").check();
  await expect(page.getByLabel("Costo de envío (con IGV)")).toHaveCount(0);
  await page.getByLabel("Tienda donde recoge").selectOption({ label: "Tienda 1" });
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 59.90");
  await page.getByTestId("enviar-pedido").click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  await expect(page.getByText("Recojo en")).toBeVisible();
  await expect(page.getByTestId("total-envio")).toHaveText("S/ 0.00");
});

test("un descuento sobre el tope se puede guardar pero no enviar a pago", async ({ page }) => {
  const sku = await producto();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await elegirClienteNueva(page);
  await agregarProducto(page, sku.codigoSku);
  await llenarDespacho(page);
  await page.getByLabel(`Tipo de descuento de ${sku.codigoSku}`).selectOption("monto");
  await page.getByTestId(`descuento-${sku.codigoSku}`).fill("30.00");
  await page
    .getByLabel(`Motivo del descuento de ${sku.codigoSku}`)
    .selectOption({ label: "Cliente frecuente" });
  await expect(page.getByTestId(`aprobacion-${sku.codigoSku}`)).toBeVisible();
  await expect(page.getByTestId("enviar-pedido")).toBeDisabled();

  // Con un descuento dentro del tope se vuelve a poder.
  await page.getByTestId(`descuento-${sku.codigoSku}`).fill("2.00");
  await expect(page.getByTestId(`aprobacion-${sku.codigoSku}`)).toHaveCount(0);
  await expect(page.getByTestId("enviar-pedido")).toBeEnabled();
  await page.getByTestId(`descuento-${sku.codigoSku}`).fill("30.00");
  await page.getByTestId("guardar-pedido").click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
});

test("pedir más de lo que hay guarda el pedido y avisa que no se pudo reservar", async ({
  page,
}) => {
  const sku = await producto();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await elegirClienteNueva(page);
  await agregarProducto(page, sku.codigoSku);
  await page.getByTestId(`cantidad-${sku.codigoSku}`).fill("99");
  await llenarDespacho(page);
  await expect(page.getByTestId(`disponible-${sku.codigoSku}`)).toContainText("no alcanza");
  await page.getByTestId("enviar-pedido").click();
  await expect(page.getByTestId("aviso-pedido")).toContainText("no se pudo reservar");
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
});

test("una cliente que ya existe se encuentra por su documento", async ({ page }) => {
  const arma = await actorDe("ventas_online");
  const dni = dniAlAzar();
  await registrarClienteParaPedido(arma, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: "Ana Torres",
    direccion: null,
    telefono: "988777666",
    email: null,
    aceptaMarketing: false,
  });
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await page.getByTestId("buscar-documento").fill(dni);
  await page.getByTestId("buscar-documento").press("Enter");
  await expect(page.getByTestId("clientes-encontradas")).toContainText("Ana Torres");
  await page.getByRole("button", { name: "Elegir" }).click();
  await expect(page.getByTestId("cliente-elegida")).toContainText("Ana Torres");
  await expect(page.getByLabel("Teléfono", { exact: true })).toHaveValue("988777666");
  await expect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Ana Torres");
});

test("la factura pide una cliente con RUC", async ({ page }) => {
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await elegirClienteNueva(page);
  await page.getByLabel("Comprobante").selectOption("01");
  await expect(
    page.getByText("Elige una cliente con RUC o cambia el comprobante a boleta."),
  ).toBeVisible();
});

test("quién puede armar pedidos y desde qué almacén", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId("nuevo-pedido")).toBeVisible();
  await page.goto("/ventas/pedidos/nuevo");
  // La encargada solo saca stock de su tienda.
  const opciones = page.getByLabel("Sale de").locator("option");
  await expect(opciones).toHaveCount(1);
  await expect(opciones.first()).toContainText("TDA1");

  await ingresarComo(page, "gerente");
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId("nuevo-pedido")).toHaveCount(0);
  await page.goto("/ventas/pedidos/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

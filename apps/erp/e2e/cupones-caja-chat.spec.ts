// El cupón en la caja y en el pedido por mensaje (docs/modulos/cupones.md, CU-02, CU-11, CU-41 y
// CU-66): el campo del cupón, el mensaje de `core` tal cual, el descuento por línea, el resumen y
// el ticket.
import { cerrarConexion, crearCupon, guardarCuentasDePago, type EntradaCupon } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, cajaConTurno, ingresarComo, productoParaVender, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** Un cupón activo creado por el admin (10 % en todo, por defecto). Devuelve su código. */
async function cuponNuevo(cambios: Partial<EntradaCupon> = {}): Promise<string> {
  const codigo = `E2E-${sufijo(6).toUpperCase()}`;
  await crearCupon(
    await actorDe("admin"),
    {
      codigo,
      descripcion: "Prueba e2e",
      tipo: "porcentaje",
      valor: "10.00",
      alcance: "pedido",
      categoriaId: null,
      marcaId: null,
      canalWeb: true,
      canalTienda: true,
      canalChat: true,
      vigenteDesde: null,
      vigenteHasta: null,
      usosMaximos: null,
      usosPorDocumento: null,
      compraMinima: null,
      topeDescuento: null,
      ...cambios,
    },
    null,
  );
  return codigo;
}

async function producto() {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 5 });
  const sku = skus.M;
  if (!sku) throw new Error("Falta el SKU.");
  return sku;
}

async function aplicar(page: Page, codigo: string) {
  await page.getByTestId("cupon-codigo").fill(codigo);
  await page.getByRole("button", { name: "Aplicar" }).click();
}

test("la vendedora cobra con un cupón de 10 %: la línea sube a S/ 0.10 y el ticket lo dice", async ({
  page,
}) => {
  const sku = await producto();
  const codigo = await cuponNuevo();
  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(sku.codigoBarras);
  await lector.press("Enter");
  const linea = page.getByTestId(`linea-${sku.codigoSku}`);
  await expect(linea.getByTestId("total-linea")).toHaveText("S/ 59.90");

  // Un código que no existe: el mensaje de core, y el carrito no cambia.
  await aplicar(page, "NOEXISTE-1");
  await expect(page.getByTestId("error-cupon")).toHaveText("Este cupón no es válido");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 59.90");

  // En minúsculas también vale (CU-40). 59.90 − 5.99 = 53.91 sube a 54.00 (CU-02).
  await aplicar(page, codigo.toLowerCase());
  await expect(page.getByTestId("cupon-activo")).toContainText(codigo);
  await expect(linea.getByTestId("total-linea")).toHaveText("S/ 54.00");
  await expect(linea.getByTestId("descuento-linea")).toContainText(`Cupón ${codigo}`);
  await expect(linea.getByTestId("descuento-linea")).toBeDisabled();
  await expect(page.getByTestId("descuento-cupon")).toHaveText("−S/ 5.90");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 54.00");
  // El 10 % pasa el tope de la vendedora y no pide aprobación (CU-66).
  await expect(linea.getByTestId("problema")).toHaveCount(0);

  // Quitar y volver a ponerlo.
  await page.getByTestId("cupon-activo").getByRole("button", { name: "Quitar" }).click();
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 59.90");
  await aplicar(page, codigo);
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 54.00");

  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("cobro-total")).toHaveText("S/ 54.00");
  await cobro.getByLabel("Recibido (S/)").fill("54");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();

  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  const ticket = page.getByTestId("ticket");
  await expect(ticket.getByTestId("ticket-total")).toContainText("S/ 54.00");
  await expect(ticket).toContainText(`Descuentos (cupón ${codigo})`);
});

test("la vendedora online arma un pedido con envío gratis y lo envía a pago", async ({ page }) => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
  const sku = await producto();
  const codigo = await cuponNuevo({ tipo: "envio_gratis", valor: null, canalTienda: false });
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");

  const dni = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
  await page.getByTestId("buscar-documento").fill(dni);
  await page.getByTestId("buscar-documento").press("Enter");
  await page.getByTestId("cliente-nombre").fill(`Rosa Quispe ${sufijo(3)}`);
  await page.getByTestId("cliente-telefono").fill("999111222");
  await page.getByRole("button", { name: "Registrar y elegir" }).click();
  await expect(page.getByTestId("cliente-elegida")).toContainText(dni);

  await page.getByTestId("buscar-producto").fill(sku.codigoSku);
  await page.getByTestId("buscar-producto").press("Enter");
  await page.getByRole("button", { name: `Agregar ${sku.codigoSku}` }).click();
  await page.getByLabel("Dirección").fill("Av. Arequipa 1234");
  await page.getByLabel("Distrito").fill("Lince");
  await page.getByLabel("Costo de envío (con IGV)").fill("11.80");
  await page.getByLabel("Sale de").selectOption({ label: "TDA1 · Principal" });
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 71.70");

  // Un cupón que solo vale en la caja no vale en el chat: el mensaje de core.
  const soloCaja = await cuponNuevo({ canalChat: false });
  await aplicar(page, soloCaja);
  await expect(page.getByTestId("error-cupon")).toHaveText(
    "Este cupón no vale en pedidos por chat",
  );

  await aplicar(page, codigo);
  await expect(page.getByTestId("cupon-activo")).toContainText(codigo);
  await expect(page.getByTestId("envio-cotizado")).toHaveText("S/ 0.00");
  await expect(page.getByTestId("descuento-cupon")).toHaveText("−S/ 11.80");
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 59.90");

  await page.getByTestId("enviar-pedido").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  await expect(page.getByTestId("cupon-pedido")).toHaveText(codigo);
  await expect(page.getByTestId("total-envio")).toContainText("S/ 0.00");
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 59.90");
  await expect(page.getByTestId("texto-pago")).toContainText("S/ 59.90");
});

test("un pedido con cupón de 10 % se edita y conserva el cupón", async ({ page }) => {
  const sku = await producto();
  const codigo = await cuponNuevo();
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  const dni = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
  await page.getByTestId("buscar-documento").fill(dni);
  await page.getByTestId("buscar-documento").press("Enter");
  await page.getByTestId("cliente-nombre").fill(`Ana Torres ${sufijo(3)}`);
  await page.getByTestId("cliente-telefono").fill("999111333");
  await page.getByRole("button", { name: "Registrar y elegir" }).click();
  await page.getByTestId("buscar-producto").fill(sku.codigoSku);
  await page.getByTestId("buscar-producto").press("Enter");
  await page.getByRole("button", { name: `Agregar ${sku.codigoSku}` }).click();
  await page.getByLabel("Dirección").fill("Av. Arequipa 1234");
  await page.getByLabel("Distrito").fill("Lince");
  await page.getByLabel("Costo de envío (con IGV)").fill("11.80");
  await page.getByLabel("Sale de").selectOption({ label: "TDA1 · Principal" });

  await aplicar(page, codigo);
  await expect(page.getByTestId(`total-linea-${sku.codigoSku}`)).toHaveText("S/ 54.00");
  await expect(page.getByTestId(`cupon-${sku.codigoSku}`)).toContainText("−S/ 5.90");
  await expect(page.getByTestId("total-cotizado")).toHaveText("S/ 65.80");
  await page.getByTestId("guardar-pedido").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
  await expect(page.getByTestId("cupon-pedido")).toHaveText(codigo);
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 65.80");

  await page.getByTestId("editar-pedido").click();
  await expect(page.getByTestId("cupon-activo")).toContainText(codigo);
  await page.getByTestId(`cantidad-${sku.codigoSku}`).fill("2");
  await expect(page.getByTestId(`total-linea-${sku.codigoSku}`)).toHaveText("S/ 107.90");
  await page.getByTestId("guardar-pedido").click();
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 119.70");
});

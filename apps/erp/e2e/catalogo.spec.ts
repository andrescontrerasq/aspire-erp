import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { crearProducto, crearProductoPorPantalla, ingresarComo, menu, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

test("el admin crea un producto por tallas × colores, con códigos y precio base", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/productos/nuevo");
  await page.getByLabel("Grupo de tallas").selectOption({ label: "Ropa" });
  for (const t of ["S", "M", "L"]) await page.getByLabel(t, { exact: true }).check();
  for (const c of ["Azul", "Blanco"]) await page.getByLabel(c, { exact: true }).check();
  await expect(page.getByTestId("total-skus")).toHaveText("Se crearán 6 SKUs.");

  const codigo = await crearProductoPorPantalla(page, {
    tallas: ["S", "M", "L"],
    colores: ["Azul", "Blanco"],
    precio: "59.90",
  });

  const filas = page.locator('[data-testid^="sku-"]');
  await expect(filas).toHaveCount(6);
  const skuM = page.getByTestId(`sku-${codigo}-M-AZU`);
  await expect(skuM).toContainText("S/ 59.90");
  await expect(skuM).toContainText(/29\d{11}/);
  await expect(skuM).toContainText("Interno · principal");

  // Un EAN de fábrica con el dígito de control errado se rechaza; uno válido se agrega.
  const campo = page.getByLabel(`Nuevo código para ${codigo}-M-AZU`);
  await campo.fill("7750182000018");
  await skuM.getByRole("button", { name: "Agregar" }).click();
  await expect(skuM.getByTestId("mensaje-error")).toContainText("dígito de control");

  const ean = `775${String(Date.now()).slice(-9)}`;
  const digito = (() => {
    const suma = [...ean].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
    return (10 - (suma % 10)) % 10;
  })();
  await campo.fill(`${ean}${String(digito)}`);
  await skuM.getByRole("button", { name: "Agregar" }).click();
  await expect(skuM).toContainText(`${ean}${String(digito)}`);
  await expect(skuM).toContainText("EAN-13");

  // El mismo código en otro SKU se rechaza.
  const skuL = page.getByTestId(`sku-${codigo}-L-AZU`);
  await page.getByLabel(`Nuevo código para ${codigo}-L-AZU`).fill(`${ean}${String(digito)}`);
  await skuL.getByRole("button", { name: "Agregar" }).click();
  await expect(skuL.getByTestId("mensaje-error")).toHaveText(
    "Ese código de barras ya está en otro SKU.",
  );

  // La búsqueda por código de barras lleva al producto.
  await page.goto(`/catalogo/productos?texto=${ean}${String(digito)}`);
  await expect(page.getByTestId(`producto-${codigo}`)).toBeVisible();
  await expect(page.locator('[data-testid^="producto-"]')).toHaveCount(1);
});

test("agregar una talla crea solo las combinaciones que faltan", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Negro"], precio: "39.90" });
  await expect(page.locator('[data-testid^="sku-"]')).toHaveCount(1);

  const agregar = page.getByRole("heading", { name: "Agregar tallas o colores" }).locator("..");
  await agregar.getByLabel("M", { exact: true }).check();
  await agregar.getByLabel("L", { exact: true }).check();
  await agregar.getByLabel("Negro", { exact: true }).check();
  await agregar.getByRole("button", { name: "Agregar SKUs" }).click();
  await expect(agregar.getByTestId("mensaje-ok")).toHaveText("1 SKU agregados.");
  await expect(page.getByTestId(`sku-${codigo}-L-NEG`)).toBeVisible();
  // El nuevo no tiene precio: lo avisa.
  await expect(page.getByTestId("aviso-sin-precio")).toContainText("1 SKU no tiene");
});

test("operaciones crea productos pero no pone precios", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  await page.goto("/catalogo/productos/nuevo");
  await expect(page.getByLabel(/Precio base/)).toHaveCount(0);
  await crearProductoPorPantalla(page, { tallas: ["M"], colores: ["Rojo"] });
  await expect(page.getByTestId("aviso-sin-precio")).toBeVisible();
});

test("la vendedora ve productos y precios, pero no puede editarlos", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await (await menu(page)).getByRole("link", { name: "Productos" }).click();
  await expect(page.getByRole("heading", { name: "Productos" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nuevo producto" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Categorías y tallas" })).toHaveCount(
    0,
  );

  const primero = page.locator('[data-testid^="producto-"] a').first();
  if ((await primero.count()) > 0) {
    await primero.click();
    await expect(page.getByRole("heading", { name: "SKUs" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Agregar" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Desactivar/ })).toHaveCount(0);
  }

  await page.goto("/catalogo/productos/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/catalogo/valores");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("el contador no ve el catálogo", async ({ page }) => {
  await ingresarComo(page, "contador");
  await expect(
    (await menu(page)).getByRole("link", { name: "Productos", exact: true }),
  ).toHaveCount(0);
  await page.goto("/catalogo/productos");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("colores: la abreviatura repetida se rechaza con un mensaje claro", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/valores");
  const colores = page.getByRole("heading", { name: "Colores" }).locator("..");
  await colores.getByLabel("Nombre").fill(`Prueba ${sufijo(4)}`);
  await colores.getByLabel("Abreviatura").fill("azu");
  await colores.getByRole("button", { name: "Agregar color" }).click();
  await expect(colores.getByTestId("mensaje-error")).toHaveText(
    "Esa abreviatura ya la usa otro color.",
  );
});

test("el admin publica un producto en la web y lo retira; sin precio no se publica", async ({
  page,
}) => {
  await ingresarComo(page, "admin");

  // Sin precio base: no se puede publicar y el motivo se dice en español.
  await crearProductoPorPantalla(page, { tallas: ["M"], colores: ["Azul"] });
  await expect(page.getByTestId("estado-web")).toContainText("No publicado en la web");
  await page.getByRole("button", { name: "Publicar en la web" }).click();
  await expect(page.getByText("Ponle precio base al producto antes de publicarlo")).toBeVisible();
  await expect(page.getByTestId("estado-web")).toContainText("No publicado en la web");

  // Con precio: se publica, queda la fecha de la primera vez y se puede retirar.
  await crearProductoPorPantalla(page, { tallas: ["M"], colores: ["Azul"], precio: "59.90" });
  await page.getByRole("button", { name: "Publicar en la web" }).click();
  await expect(page.getByTestId("estado-web")).toContainText("Publicado en la web");
  await expect(page.getByTestId("estado-web")).toContainText("Se publicó por primera vez el");
  await page.getByRole("button", { name: "Retirar de la web" }).click();
  await expect(page.getByTestId("estado-web")).toContainText("No publicado en la web");
  await expect(page.getByTestId("estado-web")).toContainText("Se publicó por primera vez el");
});

test("el admin publica desde el alta y la lista lo muestra con la insignia Web", async ({
  page,
}) => {
  await ingresarComo(page, "admin");

  // Marcada y sin precio: no crea nada y lo dice.
  await page.goto("/catalogo/productos/nuevo");
  const sinPrecio = `E2E${sufijo(5)}`;
  await page.getByLabel("Código", { exact: true }).fill(sinPrecio);
  await page.getByLabel("Nombre", { exact: true }).fill(`Camiseta ${sinPrecio}`);
  await page.getByLabel("Categoría").selectOption({ label: "Camisetas" });
  await page.getByLabel("Grupo de tallas").selectOption({ label: "Ropa" });
  await page.getByLabel("M", { exact: true }).check();
  await page.getByLabel("Azul", { exact: true }).check();
  await page.getByLabel(/Publicar en la web/).check();
  await page.getByRole("button", { name: "Crear producto" }).click();
  await expect(page.getByText("Para publicarlo en la web, ponle precio base")).toBeVisible();
  await page.goto(`/catalogo/productos?texto=${sinPrecio}`);
  await expect(page.getByTestId(`producto-${sinPrecio}`)).toHaveCount(0);

  // Con precio: queda publicado desde el alta.
  const codigo = await crearProductoPorPantalla(page, {
    tallas: ["M"],
    colores: ["Azul"],
    precio: "59.90",
    publicar: true,
  });
  await expect(page.getByTestId("estado-web")).toContainText("Publicado en la web");

  // La lista distingue el publicado del que no lo está.
  const otro = await crearProductoPorPantalla(page, {
    tallas: ["M"],
    colores: ["Azul"],
    precio: "59.90",
  });
  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await expect(page.getByTestId(`producto-${codigo}`).getByTestId("insignia-web")).toBeVisible();
  await page.goto(`/catalogo/productos?texto=${otro}`);
  await expect(page.getByTestId(`producto-${otro}`)).toBeVisible();
  await expect(page.getByTestId(`producto-${otro}`).getByTestId("insignia-web")).toHaveCount(0);
});

test("operaciones no ve la casilla «Publicar» del alta: necesita precio", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  await page.goto("/catalogo/productos/nuevo");
  await expect(page.getByLabel(/Publicar en la web/)).toHaveCount(0);
});

test("la vendedora ve el estado en la web pero no puede publicar", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await (await menu(page)).getByRole("link", { name: "Productos" }).click();
  const primero = page.locator('[data-testid^="producto-"] a').first();
  await primero.click();
  await expect(page.getByTestId("estado-web")).toBeVisible();
  await expect(page.getByRole("button", { name: /en la web|de la web/ })).toHaveCount(0);
});

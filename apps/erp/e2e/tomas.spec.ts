import { cargarStockDePrueba, cerrarConexion, crearLocalDePrueba } from "@aspire/core";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { readSheet } from "read-excel-file/node";
import writeExcelFile from "write-excel-file/node";
import { crearProducto, ingresarComo, menu, sufijo } from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/inventario.md, sección 7: tomas con conteo ciego por zonas y recuento.

test.afterAll(async () => {
  await cerrarConexion();
});

/** Un local propio por prueba: así una toma abierta nunca choca con otra corrida. */
async function localNuevo(): Promise<string> {
  const codigo = `E2T${sufijo(4)}`;
  await crearLocalDePrueba({ codigo, creadoPor: USUARIOS_E2E.admin.usuario });
  return codigo;
}

async function abrirToma(page: Page, codigoLocal: string, tipo: string, zonas: string[]) {
  await page.goto("/inventario/tomas/nueva");
  await page
    .getByLabel("Almacén", { exact: true })
    .selectOption({ label: `${codigoLocal} · Principal` });
  await page.getByLabel("Tipo", { exact: true }).selectOption({ label: tipo });
  await page.getByLabel("Zonas").fill(zonas.join("\n"));
  await page.getByRole("button", { name: "Abrir toma" }).click();
  await expect(page.getByTestId("estado-toma")).toContainText("Contando");
  return page.url();
}

async function leer(page: Page, codigo: string, cantidad = 1) {
  if (cantidad !== 1) await page.getByLabel("Cantidad").fill(String(cantidad));
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Sumar" }).click();
  await expect(page.getByTestId("lectura-ok")).toContainText(`${codigo} ·`);
  await expect(page.getByLabel("Código")).toHaveValue("");
}

async function contarZona(page: Page, urlToma: string, zona: string, lecturas: [string, number][]) {
  await page.goto(urlToma);
  await page.getByRole("link", { name: `Contar ${zona}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(zona);
  for (const [codigo, cantidad] of lecturas) await leer(page, codigo, cantidad);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Terminé esta zona" }).click();
  await expect(page.getByTestId(`zona-${zona}`)).toContainText("contada por");
}

/** [código de producto, código de SKU, costo, estimado] en la hoja «Costos». */
type FilaCostos = (string | number | null)[];

async function subirCostos(page: Page, filas: FilaCostos[]) {
  const hoja = [["Código de producto", "Código de SKU", "Costo sin IGV", "Estimado"], ...filas];
  const buffer = await writeExcelFile(
    hoja.map((f) => f.map((v) => (v === null ? null : { value: v }))),
    { sheet: "Costos" },
  ).toBuffer();
  await page.getByLabel("Archivo .xlsx").setInputFiles({
    name: "costos.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
  });
  await page.getByRole("button", { name: "Subir Excel" }).click();
}

/** Toma inicial de un producto con tallas S y M (4 y 2), cerrada por operaciones. */
async function tomaInicialCerrada(page: Page) {
  const codigoLocal = await localNuevo();
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, {
    tallas: ["S", "M"],
    colores: ["Negro"],
    precio: "30.00",
  });
  const [s, m] = [`${codigo}-S-NEG`, `${codigo}-M-NEG`];
  await page.context().clearCookies();

  // Operaciones abre y cierra; el admin cuenta y después aprueba.
  await ingresarComo(page, "operaciones");
  const urlToma = await abrirToma(page, codigoLocal, "Inicial (primera vez en este almacén)", [
    "Todo",
  ]);
  await page.context().clearCookies();
  await ingresarComo(page, "admin");
  await contarZona(page, urlToma, "Todo", [
    [s, 4],
    [m, 2],
  ]);
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await page.goto(urlToma);
  await page.getByRole("button", { name: "Cerrar conteo" }).click();
  // Sin nada que recontar se cierra de una vez: la tarjeta (y su mensaje) desaparece.
  await expect(page.getByTestId("estado-toma")).toContainText("Cerrada");
  return { codigoLocal, codigo, s, m, urlToma };
}

test("toma completa: conteo ciego, recuento y ajuste de conteo", async ({ page }) => {
  // Flujo largo (varias personas y pantallas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const codigoLocal = await localNuevo();
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, {
    tallas: ["M", "L"],
    colores: ["Azul"],
    precio: "45.00",
  });
  const [m, l] = [`${codigo}-M-AZU`, `${codigo}-L-AZU`];
  await cargarStockDePrueba({
    codigoSku: m,
    codigoLocal,
    cantidad: 3,
    costo: "18.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });

  const urlToma = await abrirToma(page, codigoLocal, "Completa (con la tienda cerrada)", [
    "Pared",
    "Vitrina",
  ]);
  // En la pared hay 2 M (el sistema dice 3) y en la vitrina 1 L que el sistema no tiene.
  await contarZona(page, urlToma, "Pared", [[m, 2]]);
  // Mientras se cuenta, la pantalla nunca muestra el stock del sistema.
  await contarZona(page, urlToma, "Vitrina", [[l, 1]]);
  await expect(page.getByText("Sistema")).toHaveCount(0);

  await page.getByRole("button", { name: "Cerrar conteo" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Hay que recontar 2 productos");
  await expect(page.getByTestId("a-recontar")).toContainText(m);
  await expect(page.getByTestId("a-recontar")).toContainText(l);

  // Recuento: aparece la tercera M; la L sí estaba.
  await page.getByRole("link", { name: "Recontar" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Recuento");
  await leer(page, m, 3);
  await leer(page, l);
  await page.goto(urlToma);
  await page.getByRole("button", { name: "Terminar recuento y cerrar" }).click();
  await expect(page.getByTestId("estado-toma")).toContainText("Cerrada");

  const filaM = page.getByTestId(`resultado-${m}`);
  await expect(filaM.locator("td").nth(2)).toHaveText("3");
  await expect(filaM.locator("td").nth(3)).toHaveText("2");
  await expect(filaM.locator("td").nth(5)).toHaveText("3");
  await expect(page.getByTestId(`resultado-${l}`).locator("td").nth(5)).toHaveText("1");

  // El ajuste solo lleva la L (la M cuadró tras el recuento) y lo aprueba otra persona.
  await page.getByTestId("ajuste-toma").getByRole("link").click();
  await expect(page.getByTestId(`linea-${l}`)).toContainText("+1");
  await expect(page.getByTestId(`linea-${m}`)).toHaveCount(0);
  await expect(page.getByTestId("aviso-revision")).toBeVisible();
});

test("toma inicial: lo contado entra con el costo por producto, aprobado por otra persona", async ({
  page,
}) => {
  // Flujo largo (varias personas y pantallas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const { codigoLocal, codigo, s, m, urlToma } = await tomaInicialCerrada(page);
  await page.getByRole("link", { name: "Poner costos" }).click();
  await page.getByLabel(`Costo de ${codigo}`, { exact: true }).fill("12.50");
  await page.getByLabel(`Costo de ${m}`).fill("11.00");
  await page.getByLabel(`Costo estimado de ${m}`).check();
  await page.getByRole("button", { name: "Guardar costos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Ya se puede aprobar");
  await page.context().clearCookies();

  await ingresarComo(page, "admin");
  await page.goto(urlToma);
  await page.getByTestId("ajuste-toma").getByRole("link").first().click();
  // 4 × 12.50 + 2 × 11.00 = 72.00
  await expect(page.getByTestId("efecto-total")).toHaveText("S/ 72.00");
  await expect(page.getByTestId(`linea-${m}`)).toContainText("Estimado");
  await page.getByRole("button", { name: "Aprobar ajuste" }).click();
  await expect(page.getByTestId("estado-ajuste")).toContainText("Aprobado");

  await page.goto(`/inventario/stock?texto=${codigo}`);
  await expect(page.getByTestId(`stock-${s}-${codigoLocal}`)).toHaveText("4");
  await expect(page.getByTestId(`stock-${m}-${codigoLocal}`)).toHaveText("2");
});

test("toma inicial: costos desde la plantilla de Excel, todo o nada", async ({ page }) => {
  // Flujo largo (varias personas y pantallas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const { codigo, s, m, urlToma } = await tomaInicialCerrada(page);
  await page.getByRole("link", { name: "Poner costos" }).click();

  // La plantilla trae lo contado: el producto y sus dos SKUs.
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar plantilla" }).click();
  const ruta = await (await descarga).path();
  const plantilla = await readSheet(await readFile(ruta), "Costos");
  expect(plantilla.map((f) => f.slice(0, 2))).toEqual([
    ["Código de producto", "Código de SKU"],
    [codigo, null],
    [codigo, s],
    [codigo, m],
  ]);

  // Con un error no se copia nada a la tabla.
  await subirCostos(page, [
    [codigo, null, "12,50", null],
    ["NOEXISTE", null, 10, null],
  ]);
  await expect(page.getByTestId("costos-excel-errores")).toContainText(
    "Fila 3: El producto NOEXISTE no se contó en esta toma.",
  );
  await expect(page.getByLabel(`Costo de ${codigo}`, { exact: true })).toHaveValue("");

  // Corregido: se copia a la tabla, pero recién se guarda con «Guardar costos».
  await subirCostos(page, [
    [codigo, null, "12,50", null],
    [codigo, m, 11, "sí"],
  ]);
  await expect(page.getByTestId("costos-excel-leidos")).toBeVisible();
  await expect(page.getByLabel(`Costo de ${codigo}`, { exact: true })).toHaveValue("12.50");
  await expect(page.getByLabel(`Costo de ${m}`)).toHaveValue("11.00");
  await expect(page.getByLabel(`Costo estimado de ${m}`)).toBeChecked();
  await page.getByRole("button", { name: "Guardar costos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Ya se puede aprobar");

  // 4 × 12.50 + 2 × 11.00 = 72.00
  await page.goto(urlToma);
  await page.getByTestId("ajuste-toma").getByRole("link").first().click();
  await expect(page.getByTestId("efecto-total")).toHaveText("S/ 72.00");
  await expect(page.getByTestId(`linea-${m}`)).toContainText("Estimado");
});

test("la vendedora cuenta pero no abre tomas; el contador no entra", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await (await menu(page)).getByRole("link", { name: "Tomas de inventario" }).click();
  await expect(page.getByRole("link", { name: "Abrir toma" })).toHaveCount(0);
  await page.goto("/inventario/tomas/nueva");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.context().clearCookies();

  await ingresarComo(page, "contador");
  await expect((await menu(page)).getByRole("link", { name: "Tomas de inventario" })).toHaveCount(
    0,
  );
  await page.goto("/inventario/tomas");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

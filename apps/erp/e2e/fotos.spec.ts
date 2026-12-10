// Fotos de producto en la ficha y en la lista (docs/modulos/catalogo.md, 13.8; casos 29 y 30).
// Las fotos de prueba se generan con sharp; se guardan en la carpeta `.fotos` de la raíz (o en
// FOTOS_CARPETA), nunca en R2.
import { cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { crearProducto, ingresarComo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

async function foto(color: string): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const buffer = await sharp({
    create: { width: 1000, height: 900, channels: 3, background: color },
  })
    .png()
    .toBuffer();
  return { name: "foto.png", mimeType: "image/png", buffer };
}

/** El id de la foto que muestra la tarjeta del color (de la URL de la imagen). */
async function idDeFoto(page: Page, colorTestId: string): Promise<string> {
  const src = await page.getByTestId(colorTestId).getByRole("img").getAttribute("src");
  const id = /\/catalogo\/fotos\/([0-9a-f-]{36})/.exec(src ?? "")?.[1];
  if (!id) throw new Error(`La tarjeta ${colorTestId} no muestra una foto.`);
  return id;
}

test("29. operaciones sube la foto de un color, la ve en la ficha y en la lista, y la reemplaza", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Azul", "Blanco"] });
  const url = page.url();

  await ingresarComo(page, "operaciones");
  await page.goto(url);
  const azul = page.locator('[data-testid^="foto-"]', { hasText: "Azul" });
  await expect(azul).toContainText("Sin foto");
  await azul.getByLabel("Foto de Azul").setInputFiles(await foto("#1144aa"));
  await azul.getByRole("button", { name: "Subir foto" }).click();
  await expect(azul.getByText("Foto subida.")).toBeVisible();
  const img = azul.getByRole("img", { name: "Foto de Azul" });
  await expect(img).toBeVisible();
  // La imagen carga de verdad (la ruta pide sesión y responde un JPG).
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1000);
  const testId = (await azul.getAttribute("data-testid")) ?? "";
  const primera = await idDeFoto(page, testId);

  // La lista muestra la miniatura; con «Sin foto» el producto sigue (Blanco no tiene).
  await page.goto(`/catalogo/productos?texto=${codigo}`);
  const fila = page.getByTestId(`producto-${codigo}`);
  const mini = fila.getByRole("img");
  await expect(mini).toHaveAttribute("src", `/catalogo/fotos/${primera}?miniatura=1`);
  await expect.poll(() => mini.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(240);
  await page.goto(`/catalogo/productos?texto=${codigo}&foto=sin`);
  await expect(page.getByTestId(`producto-${codigo}`)).toBeVisible();

  // Reemplazar pide confirmación y muestra la nueva.
  await page.goto(url);
  await azul.getByLabel("Foto de Azul").setInputFiles(await foto("#aa4411"));
  page.once("dialog", (d) => void d.accept());
  await azul.getByRole("button", { name: "Reemplazar foto" }).click();
  await expect(azul.getByText("Foto reemplazada.")).toBeVisible();
  await expect.poll(() => idDeFoto(page, testId)).not.toBe(primera);

  // La misma foto otra vez no cambia nada.
  await azul.getByLabel("Foto de Azul").setInputFiles(await foto("#aa4411"));
  page.once("dialog", (d) => void d.accept());
  await azul.getByRole("button", { name: "Reemplazar foto" }).click();
  await expect(azul.getByText("Es la misma foto que ya está.")).toBeVisible();

  // Un archivo que no es foto se rechaza con su mensaje.
  const blanco = page.locator('[data-testid^="foto-"]', { hasText: "Blanco" });
  await blanco.getByLabel("Foto de Blanco").setInputFiles({
    name: "foto.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("%PDF-1.7 no soy una foto"),
  });
  await blanco.getByRole("button", { name: "Subir foto" }).click();
  await expect(blanco.getByTestId("mensaje-error")).toHaveText(
    "El archivo no es una foto JPG, PNG o WebP.",
  );
});

test("30. la vendedora ve la foto pero no puede subir; sin catalogo.ver no se sirve", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  await crearProducto(page, { tallas: ["M"], colores: ["Azul"] });
  const url = page.url();
  const azul = page.locator('[data-testid^="foto-"]', { hasText: "Azul" });
  await azul.getByLabel("Foto de Azul").setInputFiles(await foto("#22aa55"));
  await azul.getByRole("button", { name: "Subir foto" }).click();
  await expect(azul.getByText("Foto subida.")).toBeVisible();
  const id = await idDeFoto(page, (await azul.getAttribute("data-testid")) ?? "");

  await ingresarComo(page, "vendedora");
  await page.goto(url);
  await expect(azul.getByRole("img", { name: "Foto de Azul" })).toBeVisible();
  await expect(azul.getByRole("button", { name: /Subir foto|Reemplazar foto/ })).toHaveCount(0);
  await expect(azul.getByRole("button", { name: "Quitar foto" })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  expect((await page.request.get(`/catalogo/fotos/${id}`)).status()).toBe(200);

  // El contador no ve el catálogo: la ruta de la foto no la sirve.
  await ingresarComo(page, "contador");
  expect((await page.request.get(`/catalogo/fotos/${id}`)).status()).toBe(403);
});

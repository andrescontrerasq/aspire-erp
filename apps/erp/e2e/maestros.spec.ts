import { expect, test } from "@playwright/test";
import { ingresarComo, menu, sufijo } from "./ayudas";

test("solo el admin ve Empresa y Locales; el contador ve Auditoría", async ({ page }) => {
  await ingresarComo(page, "contador");
  await expect((await menu(page)).getByRole("link", { name: "Locales" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Auditoría" })).toBeVisible();
  await page.goto("/maestros/locales");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/maestros/empresa");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("una vendedora no entra a la auditoría", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Auditoría" })).toHaveCount(0);
  await page.goto("/auditoria");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("empresa: un RUC inválido se rechaza sin perder lo escrito", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/maestros/empresa");
  const rucOriginal = await page.getByLabel("RUC").inputValue();

  await page.getByLabel("RUC").fill("20100047219");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("El RUC no es válido.");
  await expect(page.getByLabel("RUC")).toHaveValue("20100047219");

  // Se deja como estaba.
  await page.getByLabel("RUC").fill(rucOriginal);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Datos de la empresa guardados.");
});

test("el admin crea un local con caja y series, y queda en la auditoría", async ({ page }) => {
  const codigo = `E${sufijo(5)}`;
  const establecimiento = String(1000 + Math.floor(Math.random() * 9000));
  const boleta = `B${sufijo(3)}`;
  const guia = `T${sufijo(3)}`;

  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Locales" }).click();
  await page.getByLabel("Código").fill(codigo);
  await page.getByLabel("Nombre", { exact: true }).fill(`Tienda ${codigo}`);
  await page.getByLabel("Dirección").fill("Av. Prueba 123");
  await page.getByLabel("Ubigeo").fill("150101");
  await page.getByLabel("Establecimiento SUNAT").fill(establecimiento);
  await page.getByRole("button", { name: "Crear local" }).click();
  // El código de establecimiento es de 4 dígitos al azar y la base local guarda los locales de
  // corridas anteriores: si justo cae en uno usado, se prueba una vez más con otro.
  const creado = page.getByText("Local creado, con su almacén principal.");
  const repetido = page.getByText("Ese código de establecimiento SUNAT ya lo usa otro local.");
  await expect(creado.or(repetido)).toBeVisible();
  if (await repetido.isVisible()) {
    await page
      .getByLabel("Establecimiento SUNAT")
      .fill(String(1000 + Math.floor(Math.random() * 9000)));
    await page.getByRole("button", { name: "Crear local" }).click();
  }
  await expect(creado).toBeVisible();

  // Horario de atención, para el recojo de la web (recojo-tienda.md).
  await page.getByLabel("Horario de atención").fill("Lun a sáb de 10:00 a 20:00");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Horario de atención")).toHaveValue("Lun a sáb de 10:00 a 20:00");

  // Caja.
  await page.getByLabel("Nueva caja").fill("Caja 1");
  await page.getByRole("button", { name: "Agregar caja" }).click();
  await expect(page.getByText("Caja agregada.")).toBeVisible();
  await expect(page.getByTestId("caja-Caja 1")).toBeVisible();

  // Una boleta sin caja no se permite; con caja sí.
  await page.getByLabel("Documento").selectOption("03");
  await page.getByLabel("Serie").fill(boleta);
  await page.getByLabel("Caja", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "Agregar serie" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "Elige la caja donde se emitirá esta serie.",
  );
  await page.getByLabel("Caja", { exact: true }).selectOption({ label: "Caja 1" });
  await page.getByRole("button", { name: "Agregar serie" }).click();
  await expect(page.getByTestId(`serie-03-${boleta}`)).toBeVisible();

  // Letra equivocada para el tipo.
  await page.getByLabel("Documento").selectOption("09");
  await page.getByLabel("Serie").fill(`F${sufijo(3)}`);
  await page.getByLabel("Caja", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "Agregar serie" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("empieza con T");

  // Guía, del local.
  await page.getByLabel("Serie").fill(guia);
  await page.getByRole("button", { name: "Agregar serie" }).click();
  await expect(page.getByTestId(`serie-09-${guia}`)).toContainText("Del local");

  // El código duplicado se rechaza con un mensaje claro.
  await page.goto("/maestros/locales");
  await page.getByLabel("Código").fill(codigo.toLowerCase());
  await page.getByLabel("Nombre", { exact: true }).fill("Otro");
  await page.getByLabel("Dirección").fill("Av. Prueba 456");
  await page.getByLabel("Ubigeo").fill("150101");
  await page.getByLabel("Establecimiento SUNAT").fill("9999");
  await page.getByRole("button", { name: "Crear local" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Ya existe un local con ese código.");

  // Auditoría: la creación del local está registrada.
  await (await menu(page)).getByRole("link", { name: "Auditoría" }).click();
  await page.getByLabel("Qué").selectOption("local");
  await page.getByRole("button", { name: "Filtrar" }).click();
  const fila = page.getByTestId("fila-auditoria").filter({ hasText: "Creó" }).first();
  await expect(fila).toContainText("E2E admin");
  await fila.locator("summary").click();
  await expect(fila).toContainText(codigo);
});

test("la auditoría nunca muestra contraseñas ni PIN", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/auditoria?entidad=usuario");
  const texto = (await page.getByRole("table").textContent()) ?? "";
  expect(texto).not.toMatch(/clave_hash|claveInicial|password|pinAprobacionHash/i);
});

test("ventas por chat: solo un local activo, con series propias y sin caja", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/maestros/locales");
  await page.getByLabel("Código").fill(`V${sufijo(5)}`);
  await page.getByLabel("Tipo").selectOption({ label: "Ventas por chat" });
  await page.getByLabel("Nombre", { exact: true }).fill("Ventas por chat");
  await page.getByLabel("Dirección").fill("Av. Prueba 123");
  await page.getByLabel("Ubigeo").fill("150101");
  await page
    .getByLabel("Establecimiento SUNAT")
    .fill(String(1000 + Math.floor(Math.random() * 9000)));
  await page.getByRole("button", { name: "Crear local" }).click();
  // El de los datos demo ya está activo. Si el código al azar cae en uno usado, lo dice primero.
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    /Ya hay un local activo para las ventas por chat\.|ya lo usa otro local\./,
  );

  await page.getByRole("link", { name: "VIRTUAL", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cajas" })).toHaveCount(0);
  await expect(page.getByLabel("Caja", { exact: true })).toHaveCount(0);
  const serie = `B${sufijo(3)}`;
  await page.getByLabel("Documento").selectOption("07");
  await page.getByLabel("Serie").fill(serie);
  await page.getByRole("button", { name: "Agregar serie" }).click();
  await expect(page.getByTestId(`serie-07-${serie}`)).toContainText("Del local");
  // Se desactiva: las notas de crédito de las demás pruebas siguen saliendo en B003.
  await page.getByTestId(`serie-07-${serie}`).getByRole("button", { name: "Desactivar" }).click();
  await expect(page.getByTestId(`serie-07-${serie}`)).toContainText("Inactiva");
});

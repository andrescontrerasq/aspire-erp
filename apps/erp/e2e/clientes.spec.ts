import { cerrarConexion, crearCliente, crearLista } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

// Clientes (docs/modulos/clientes.md, entrega 3a): lista, alta con aviso de duplicado, edición con
// historial de contacto, consentimientos, desactivar y qué ve cada rol.

const dniAlAzar = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));
const telefonoAlAzar = () => `9${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

test("admin: registra un cliente, avisa del teléfono repetido, edita con historial y lo desactiva", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  const telefono = telefonoAlAzar();
  const dni = dniAlAzar();
  const dniLuis = dniAlAzar();
  // Nombres propios de la corrida: las corridas se acumulan en la base y un nombre repetido
  // dispara el aviso de posible duplicado.
  const nombreRosa = `Rosa E2E ${sufijo(5)}`;
  const nombreLuis = `Luis E2E ${sufijo(5)}`;

  await (await menu(page)).getByRole("link", { name: "Clientes", exact: true }).click();
  await page.getByRole("link", { name: "Nuevo cliente" }).click();
  await page.getByLabel("Número").fill(dni);
  await page.getByLabel("Nombre o razón social").fill(nombreRosa);
  await page.getByLabel("Teléfono (opcional)").fill(telefono);
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText("Cliente registrado.")).toBeVisible();
  await expect(page.getByRole("heading", { name: nombreRosa })).toBeVisible();

  // Otro cliente con el mismo teléfono: avisa y deja guardar de todos modos.
  await page.goto("/clientes/nuevo");
  await page.getByLabel("Número").fill(dniLuis);
  await page.getByLabel("Nombre o razón social").fill(nombreLuis);
  await page.getByLabel("Teléfono (opcional)").fill(telefono);
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByTestId("aviso-duplicado")).toContainText("tiene el mismo teléfono");
  await page.getByRole("button", { name: "Guardar de todos modos" }).click();
  await expect(page.getByText("Cliente registrado.")).toBeVisible();

  // Edición: cambia el teléfono y queda en el historial.
  const nuevoTelefono = telefonoAlAzar();
  await page.getByLabel("Teléfono (opcional)").fill(nuevoTelefono);
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  // Tras crear, la ficha aún muestra «Cliente registrado.»: se busca el aviso del guardado.
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await expect(page.getByTestId("historial-contacto")).toContainText(telefono);
  await expect(page.getByTestId("historial-contacto")).toContainText(nuevoTelefono);

  // Consentimiento de la fecha de nacimiento: se da y se retira (retirarlo borra la fecha).
  await page.getByLabel("Fecha de nacimiento").fill("1990-05-17");
  await page.getByRole("button", { name: "Guardar (el cliente lo aceptó)" }).click();
  await expect(page.getByTestId("consentimiento-nacimiento")).toContainText("1990");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: /Retirar consentimiento y borrar la fecha/ }).click();
  await expect(page.getByTestId("consentimiento-nacimiento")).toContainText("no aceptó guardarla");

  // Desactivar a Luis: con «activos» ya no sale y con «inactivos» sí; reactivarlo lo devuelve.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Desactivar cliente" }).click();
  await expect(page.getByTestId("cliente-desactivado")).toBeVisible();
  await page.goto(`/clientes?documento=${dniLuis}`);
  await expect(page.getByTestId("tabla-clientes")).toBeVisible();
  await expect(page.getByTestId(`fila-${dniLuis}`)).toHaveCount(0);
  await page.goto(`/clientes?documento=${dniLuis}&estado=inactivos`);
  await expect(page.getByTestId(`fila-${dniLuis}`)).toBeVisible();
  await page.getByTestId(`fila-${dniLuis}`).getByRole("link").click();
  await page.getByRole("button", { name: "Reactivar cliente" }).click();
  await expect(page.getByText("Cliente reactivado.")).toBeVisible();
  await page.goto(`/clientes?documento=${dniLuis}`);
  await expect(page.getByTestId(`fila-${dniLuis}`)).toBeVisible();
  // Rosa, que no se tocó, sigue activa.
  await page.goto(`/clientes?documento=${dni}`);
  await expect(page.getByTestId(`fila-${dni}`)).toBeVisible();
});

test("la búsqueda corta avisa y no rompe la página", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/clientes?nombre=ab");
  await expect(page.getByTestId("aviso-busqueda")).toContainText("al menos 3 letras");
});

test("vendedora: no ve Clientes en el menú ni entra por la dirección", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Clientes", exact: true })).toHaveCount(
    0,
  );
  for (const ruta of ["/clientes", "/clientes/nuevo"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});

test("gerente: ve la lista y la ficha sin contacto, y no crea ni edita", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await expect(
    (await menu(page)).getByRole("link", { name: "Clientes", exact: true }),
  ).toBeVisible();
  await page.goto("/clientes");
  await expect(page.getByRole("link", { name: "Nuevo cliente" })).toHaveCount(0);
  await expect(page.getByLabel("Teléfono")).toHaveCount(0);
  await page.goto("/clientes/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/clientes");
  await page.getByTestId("tabla-clientes").getByRole("link").first().click();
  await expect(page.getByTestId("sin-contacto")).toBeVisible();
  await expect(page.getByTestId("historial-contacto")).toHaveCount(0);
});

test("admin asigna y quita la lista de precios de un cliente; la encargada no ve el control", async ({
  page,
}) => {
  const nombreLista = `Club E2E ${sufijo(4)}`;
  await crearLista(await actorDe("admin"), { nombre: nombreLista }, null);
  const dni = dniAlAzar();

  await ingresarComo(page, "admin");
  await page.goto("/clientes/nuevo");
  await page.getByLabel("Número").fill(dni);
  await page.getByLabel("Nombre o razón social").fill(`Cliente de club E2E ${sufijo(5)}`);
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText("Cliente registrado.")).toBeVisible();
  const urlFicha = page.url().split("?")[0] ?? "";

  await page.getByLabel("Lista", { exact: true }).selectOption({ label: nombreLista });
  await page.getByRole("button", { name: "Guardar lista" }).click();
  await expect(page.getByText("Lista de precios guardada.")).toBeVisible();
  await expect(page.getByText(`Lista de precios: ${nombreLista}`)).toBeVisible();

  // El filtro por lista lo encuentra.
  await page.goto("/clientes");
  await page.getByLabel("Lista de precios").selectOption({ label: nombreLista });
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page.getByTestId(`fila-${dni}`)).toBeVisible();

  // Quitar la lista vuelve al precio normal.
  await page.goto(urlFicha);
  await page.getByLabel("Lista", { exact: true }).selectOption({ value: "" });
  await page.getByRole("button", { name: "Guardar lista" }).click();
  await expect(page.getByText("Lista de precios: Base")).toBeVisible();

  await ingresarComo(page, "encargada");
  await page.goto(urlFicha);
  await expect(page.getByRole("button", { name: "Guardar lista" })).toHaveCount(0);
});

test("pedidos: ventas_online busca a la cliente por nombre y teléfono; operaciones no", async ({
  page,
}) => {
  const telefono = telefonoAlAzar();
  const apellido = `Quispe${sufijo(5).toLowerCase()}`;
  await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre: `Marisol ${apellido}`,
    telefono,
  });

  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await page.getByTestId("buscar-texto").fill(`marisol ${apellido}`);
  await page.getByTestId("buscar-texto").press("Enter");
  await expect(page.getByTestId("clientes-por-texto")).toContainText(`Marisol ${apellido}`);

  await page.getByTestId("buscar-texto").fill(telefono);
  await page.getByTestId("buscar-texto").press("Enter");
  await expect(page.getByTestId("clientes-por-texto")).toContainText(telefono);
  await page.getByRole("button", { name: "Elegir" }).click();
  await expect(page.getByTestId("cliente-elegida")).toContainText(`Marisol ${apellido}`);

  await ingresarComo(page, "operaciones");
  await page.goto("/ventas/pedidos/nuevo");
  await page.getByTestId("buscar-texto").fill(`marisol ${apellido}`);
  await page.getByTestId("buscar-texto").press("Enter");
  await expect(page.getByTestId("aviso-texto")).toContainText("Tu rol no puede buscar");
});

for (const quien of ["ventas_online", "encargada"] as const) {
  test(`${quien}: edita la ficha, cambia el teléfono y ve el historial`, async ({ page }) => {
    const telefono = telefonoAlAzar();
    const nuevoTelefono = telefonoAlAzar();
    const creado = await crearCliente(await actorDe("admin"), {
      tipoDocumento: "1",
      numeroDocumento: dniAlAzar(),
      nombre: `Cliente ${quien} ${sufijo(4)}`,
      telefono,
    });

    await ingresarComo(page, quien);
    await page.goto(`/clientes/${creado.id}`);
    await page.getByLabel("Teléfono (opcional)").fill(nuevoTelefono);
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByTestId("mensaje-ok").first()).toContainText("Cambios guardados.");
    await expect(page.getByTestId("historial-contacto")).toContainText(telefono);
    await expect(page.getByTestId("historial-contacto")).toContainText(nuevoTelefono);
    await expect(page.getByTestId("historial-contacto")).toContainText(`E2E ${quien}`);
  });
}

test("la búsqueda por nombre no distingue tildes: «jose» encuentra «José»", async ({ page }) => {
  const apellido = `Nunez${sufijo(5).toLowerCase()}`;
  const dni = dniAlAzar();
  await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: `José ${apellido}`,
  });
  await ingresarComo(page, "admin");
  await page.goto(`/clientes?nombre=${encodeURIComponent(`jose ${apellido}`)}`);
  await expect(page.getByTestId(`fila-${dni}`)).toBeVisible();
  await page.goto(`/clientes?nombre=${encodeURIComponent(`JOSÉ ${apellido}`)}`);
  await expect(page.getByTestId(`fila-${dni}`)).toBeVisible();
});

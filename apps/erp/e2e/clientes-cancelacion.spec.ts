// Derecho de cancelación (docs/modulos/clientes.md, sección 14; entrega 8.4c): el admin registra la
// solicitud, ve el aviso del encabezado y anonimiza escribiendo ANONIMIZAR; la encargada no ve el
// bloque. Los comprobantes no se tocan (eso lo cubren las pruebas de integración). Y lo de 14.8: la
// solicitud de quien no tiene ficha, y los pedidos y cuentas web que el admin marca.
import { cerrarConexion, crearCliente } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, sufijo } from "./ayudas";
import { pedidoWebAbandonado, tokenDeLaSpec } from "./pedido-web";

const token = tokenDeLaSpec();
let tokenId = "";

test.beforeAll(async () => {
  tokenId = await token.crear();
});

test.afterAll(async () => {
  await token.desactivar();
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

test("el admin registra la solicitud y anonimiza la ficha", async ({ page }) => {
  const marca = sufijo(5);
  const nombre = `Rosa Cancela ${marca}`;
  const c = await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre,
    telefono: "987654321",
    email: `rosa.${marca.toLowerCase()}@example.com`,
    direccion: "Jr. Las Flores 123",
    aceptaMarketing: true,
  });

  // C1: la encargada no ve el bloque.
  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${c.id}`);
  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
  await expect(page.getByTestId("cancelacion-datos")).toHaveCount(0);

  await ingresarComo(page, "admin");
  await page.goto(`/clientes/${c.id}`);
  const bloque = page.getByTestId("cancelacion-datos");
  await bloque.getByLabel("Por dónde llegó").selectOption("correo");
  await bloque
    .getByLabel("Cómo se verificó que es el titular")
    .fill("Escribió desde el correo de la ficha (e2e)");
  await bloque.getByRole("button", { name: "Registrar solicitud" }).click();
  await expect(bloque.getByTestId("solicitud")).toContainText("Por correo");
  await expect(bloque.getByTestId("solicitud")).toContainText("quedan 10 días hábiles");

  // C3: el aviso del encabezado aparece.
  await page.reload();
  await expect(page.getByTestId("aviso-cancelacion-datos")).toBeVisible();

  // C13: sin la palabra exacta no anonimiza.
  await bloque.getByLabel("Escribe ANONIMIZAR para confirmar").fill("anonimizar");
  await bloque.getByRole("button", { name: "Anonimizar datos" }).click();
  await expect(bloque.getByTestId("mensaje-error")).toContainText("ANONIMIZAR");
  await bloque.getByLabel("Escribe ANONIMIZAR para confirmar").fill("ANONIMIZAR");
  await bloque.getByRole("button", { name: "Anonimizar datos" }).click();

  await expect(page).toHaveURL(new RegExp(`/clientes/${c.id}\\?anonimizada=1`));
  await expect(page.getByTestId("ficha-anonimizada")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Cliente anonimizado/ })).toBeVisible();
  await expect(page.getByText(nombre)).toHaveCount(0);
  await expect(page.getByText("987654321")).toHaveCount(0);
  await expect(bloque.getByTestId("solicitud")).toContainText("Atendida");
  await expect(page.getByRole("button", { name: /Reactivar cliente/ })).toHaveCount(0);

  // C14: ya no sale en la lista de clientes.
  await page.goto(`/clientes?nombre=${encodeURIComponent(nombre)}`);
  await expect(page.getByText(nombre)).toHaveCount(0);
});

const correoAlAzar = () => `lucia.${sufijo(6).toLowerCase()}@example.com`;

test("CA-19: atiende la solicitud de quien no pagó y no tiene ficha", async ({ page }) => {
  const dni = dniAlAzar();
  const correo = correoAlAzar();
  const pedido = await pedidoWebAbandonado(tokenId, { dni, correo });

  // C1: la encargada no la ve ni en el menú ni por la dirección.
  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Borrado de datos" })).toHaveCount(0);
  await page.goto("/clientes/borrado-datos");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  await ingresarComo(page, "admin");
  await page.goto("/clientes/borrado-datos");
  await page.getByLabel("Cómo se verificó que es el titular").fill("Mostró su DNI (e2e)");
  await page.getByRole("button", { name: "Registrar solicitud" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("Anota su documento");
  await page.getByLabel("Número de documento").fill(dni);
  await page.getByRole("button", { name: "Registrar solicitud" }).click();
  const fila = page.getByTestId("solicitud").filter({ hasText: dni });
  await expect(fila).toContainText("quedan 10 días hábiles");
  await fila.getByRole("link", { name: "Atender" }).click();

  await expect(page.getByTestId("tambien-se-borra")).toContainText(
    "1 pedido web que no llegó a venta",
  );
  await expect(page.getByTestId("cuentas-sin-verificar")).toContainText(pedido.numero);
  await expect(page.getByTestId("cuentas-sin-verificar").getByRole("checkbox")).not.toBeChecked();
  await page.getByLabel("Escribe ANONIMIZAR para confirmar").fill("ANONIMIZAR");
  await page.getByRole("button", { name: "Borrar datos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("sus datos ya se borraron");
  await expect(page.getByText(dni)).toHaveCount(0);

  await page.goto(`/ventas/pedidos/web/${pedido.id}`);
  await expect(page.getByText("Cliente anonimizado")).toBeVisible();
  await expect(page.getByText(correo)).toHaveCount(0);
});

test("CA-24: el pedido con otro documento y su cuenta solo se borran si se marcan", async ({
  page,
}) => {
  const correo = correoAlAzar();
  const deMama = dniAlAzar();
  const [marcado, sinMarcar] = [
    await pedidoWebAbandonado(tokenId, { dni: deMama, correo }),
    await pedidoWebAbandonado(tokenId, { dni: deMama, correo }),
  ];
  const dni = dniAlAzar();
  const c = await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: `Lucía Marca ${sufijo(5)}`,
    email: correo,
  });

  await ingresarComo(page, "admin");
  // C16: el documento ya tiene ficha, así que la solicitud va a ella.
  await page.goto("/clientes/borrado-datos");
  await page.getByLabel("Número de documento").fill(dni);
  await page.getByLabel("Cómo se verificó que es el titular").fill("Mostró su DNI (e2e)");
  await page.getByRole("button", { name: "Registrar solicitud" }).click();
  await expect(page).toHaveURL(new RegExp(`/clientes/${c.id}`));
  await expect(page.getByTestId("solicitud")).toContainText("Pendiente");

  const pedidos = page.getByTestId("pedidos-por-marcar");
  await expect(pedidos).toContainText(`documento terminado en ${deMama.slice(-3)}`);
  await expect(pedidos.getByRole("checkbox", { checked: true })).toHaveCount(0);
  const cuenta = page
    .getByTestId("cuentas-sin-verificar")
    .getByRole("checkbox", { name: new RegExp(marcado.numero) });
  await cuenta.check();
  await page.getByLabel("Escribe ANONIMIZAR para confirmar").fill("ANONIMIZAR");
  await page.getByRole("button", { name: "Anonimizar datos" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await pedidos.getByRole("checkbox", { name: new RegExp(marcado.numero) }).check();
  await page.getByRole("button", { name: "Anonimizar datos" }).click();
  await expect(page.getByTestId("ficha-anonimizada")).toBeVisible();

  await page.goto(`/ventas/pedidos/web/${marcado.id}`);
  await expect(page.getByText("Cliente anonimizado")).toBeVisible();
  await page.goto(`/ventas/pedidos/web/${sinMarcar.id}`);
  await expect(page.getByText(deMama)).toBeVisible();
});

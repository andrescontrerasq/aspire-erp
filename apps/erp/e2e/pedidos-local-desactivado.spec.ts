// Editar un pedido cuyo local se desactivó (docs/modulos/pedidos-mensaje.md, sección 16, LD-03):
// el formulario pide elegir otro almacén en vez de mostrar uno y enviar el anterior.
import { almacenesParaTransferir, cambiarEstadoLocal, crearLocal, crearPedido } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { randomBytes, randomInt } from "node:crypto";
import { actorDe, ingresarComo, productoParaVender } from "./ayudas";

test("al editar un pedido de un local desactivado hay que elegir otro almacén", async ({
  page,
}) => {
  const admin = await actorDe("admin");
  const codigo = `E2${randomBytes(4).toString("hex").toUpperCase()}`;
  const localId = await crearLocal(
    admin,
    {
      codigo,
      nombre: `Almacén ${codigo}`,
      tipo: "almacen",
      direccion: "Av. Prueba 123",
      ubigeo: "150122",
      codigoEstablecimientoSunat: String(randomInt(1000, 10_000)),
    },
    null,
  );
  const origen = (await almacenesParaTransferir(admin)).destinos.find((a) => a.local === codigo);
  const skuId = (await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 1 })).skus.M
    ?.skuId;
  if (!origen || !skuId) throw new Error("Faltan datos de la prueba.");
  const id = await crearPedido(
    admin,
    {
      canal: "whatsapp",
      clienteId: null,
      tipoComprobante: "03",
      entrega: "despacho",
      localRecojoId: null,
      almacenOrigenId: origen.id,
      nombre: "Rosa Quispe",
      telefono: "999111222",
      direccion: "Av. Arequipa 1234",
      distrito: "Lince",
      costoEnvio: "11.80",
      lineas: [{ skuId, cantidad: 1 }],
    },
    null,
  );
  await cambiarEstadoLocal(admin, localId, false, null);

  await ingresarComo(page, "admin");
  await page.goto(`/ventas/pedidos/${id}/editar`);
  const saleDe = page.getByLabel("Sale de");
  await expect(saleDe).toHaveValue("");
  const guardar = page.getByRole("button", { name: "Guardar", exact: true });
  await expect(guardar).toBeDisabled();

  await saleDe.selectOption({ index: 1 });
  await guardar.click();
  await expect(page).toHaveURL(new RegExp(`/ventas/pedidos/${id}$`));
});

// Puntos en el pedido por chat (docs/modulos/puntos.md, entregas 7.1c-3 y 7.1d-c): la vendedora
// online inscribe a la cliente desde el pedido, canjea con el código que llega a su correo, el
// total baja y el gerente confirma el pago con ese total. El código sale del correo con un envío
// de prueba.
import {
  ajustarPuntos,
  cerrarConexion,
  confirmarPago,
  enviarCorreosPendientes,
  guardarCuentasDePago,
  leerClaveCodigos,
  obtenerPedido,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { actorDe, ingresarComo, pedidoPorCore, sufijo } from "./ayudas";

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

test.afterAll(async () => {
  await cerrarConexion();
});

/** El código que le llegaría a `para`, con un envío de prueba que anota los correos. */
async function codigoEnviadoA(para: string): Promise<string> {
  const enviados: { para: string; texto: string }[] = [];
  // Antes del código puede salir el correo de los términos al mismo `para`: se busca el código.
  const conCodigo = () => enviados.some((e) => e.para === para && /\b\d{6}\b/.test(e.texto));
  for (let tanda = 0; tanda < 20 && !conCodigo(); tanda++) {
    const antes = enviados.length;
    await enviarCorreosPendientes(
      {
        enviar: (c) => {
          enviados.push({ para: c.para, texto: c.texto });
          return Promise.resolve({ proveedorId: `e2e-${sufijo(8)}` });
        },
      },
      { clavesCodigos: leerClaveCodigos(), limite: 50 },
    );
    if (enviados.length === antes) break;
  }
  const codigo = /\b(\d{6})\b/.exec(
    enviados.filter((e) => e.para === para && /\b\d{6}\b/.test(e.texto)).at(-1)?.texto ?? "",
  );
  if (!codigo?.[1]) throw new Error("No llegó el código.");
  return codigo[1];
}

test("la vendedora online inscribe, canjea 300 puntos en el pedido y se paga el total con el canje", async ({
  page,
}) => {
  page.on("dialog", (d) => void d.accept());
  const email = `puntos.pedido.${sufijo(6).toLowerCase()}@example.com`;
  // 1 producto de S/ 59.90 y envío de S/ 11.80.
  const { id, clienteId } = await pedidoPorCore({ email });

  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  const bloque = page.getByTestId("puntos-pedido");
  await expect(bloque).toContainText("No está en el programa de puntos.");
  await bloque.getByLabel("El cliente acepta los términos del programa").check();
  await bloque.getByRole("button", { name: "Inscribir en el programa" }).click();
  await expect(page.getByTestId("puntos-pedido-saldo")).toContainText("0 puntos disponibles");

  // Saldo de 300 (un ajuste del admin): se canjean los 300 (S/ 6.00, bajo el tope de S/ 17.90).
  await ajustarPuntos(await actorDe("admin"), clienteId, {
    puntos: 300,
    motivo: "Saldo de prueba e2e",
  });
  await page.reload();
  await expect(page.getByTestId("puntos-pedido-saldo")).toContainText("300 puntos disponibles");
  await expect(bloque.getByLabel("Puntos a canjear")).toHaveValue("300");
  await bloque.getByRole("button", { name: "Enviar código al cliente" }).click();
  await expect(bloque).toContainText("Enviamos un código");
  await bloque.getByLabel("Código que dicta el cliente").fill(await codigoEnviadoA(email));
  await bloque.getByRole("button", { name: "Confirmar código" }).click();
  await expect(page.getByTestId("puntos-pedido-canje")).toContainText(
    "Canje de 300 puntos: −S/ 6.00",
  );
  await expect(page.getByTestId("canje-puntos-pedido")).toHaveText("−S/ 6.00");
  // 59.90 + 11.80 − 6.00.
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 65.70");

  // Quitar el canje devuelve el total; se vuelve a canjear con otro código.
  await page.getByRole("button", { name: "Quitar canje" }).click();
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 71.70");
  await bloque.getByRole("button", { name: "Enviar código al cliente" }).click();
  await expect(bloque.getByLabel("Código que dicta el cliente")).toBeVisible();
  await bloque.getByLabel("Código que dicta el cliente").fill(await codigoEnviadoA(email));
  await bloque.getByRole("button", { name: "Confirmar código" }).click();
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 65.70");

  await page.getByRole("button", { name: "Reservar y enviar a pago" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  await expect(page.getByTestId("texto-pago")).toContainText("65.70");
  await expect(page.getByTestId("puntos-pedido")).toHaveCount(0);

  const gerente = await actorDe("gerente");
  await confirmarPago(
    gerente,
    id,
    {
      medio: "yape",
      numeroOperacion: `E2E${randomBytes(6).toString("hex")}`,
      monto: "65.70",
      pagadoEn: new Date(),
    },
    null,
  );
  const pagado = await obtenerPedido(gerente, id);
  expect(pagado.estado).toBe("pagado");
  expect(pagado.canjePuntos).toEqual({ puntos: 300, monto: "6.00" });
  await page.reload();
  await expect(page.getByTestId("canje-puntos-pedido")).toHaveText("−S/ 6.00");
});

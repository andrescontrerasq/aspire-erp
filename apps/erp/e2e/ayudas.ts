import { expect, type Page } from "@playwright/test";
import { USUARIOS_E2E, claveDe, type ClaveUsuarioE2E } from "./preparar";

export async function ingresarComo(page: Page, quien: ClaveUsuarioE2E) {
  await page.goto("/ingresar");
  await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E[quien].usuario);
  await page.getByLabel("Contraseña").fill(claveDe(quien));
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
}

export const menu = (page: Page) => page.getByRole("navigation", { name: "Menú principal" });

/** Código corto y casi único por corrida (las pruebas no pueden borrar lo que crean). */
export function sufijo(largo: number): string {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(
    { length: largo },
    () => alfabeto[Math.floor(Math.random() * alfabeto.length)],
  ).join("");
}

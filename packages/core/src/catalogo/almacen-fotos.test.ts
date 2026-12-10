import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  almacenEnCarpeta,
  almacenEnR2,
  almacenFotosDesdeEntorno,
  esClaveDeFoto,
} from "./almacen-fotos";

const P = "0190a5c4-0000-7000-8000-000000000001";
const CLAVE = `productos/${P}/sin-color/${"a".repeat(64)}.jpg`;

describe("claves", () => {
  it("solo acepta claves de fotos", () => {
    expect(esClaveDeFoto(CLAVE)).toBe(true);
    expect(esClaveDeFoto(CLAVE.replace(".jpg", "-min.jpg"))).toBe(true);
    expect(esClaveDeFoto(`productos/${P}/../../etc/${"a".repeat(64)}.jpg`)).toBe(false);
    expect(esClaveDeFoto(`../${CLAVE}`)).toBe(false);
    expect(esClaveDeFoto(CLAVE.replace(".jpg", ".png"))).toBe(false);
  });
});

describe("almacenEnCarpeta", () => {
  const carpetas: string[] = [];
  afterAll(async () => {
    for (const c of carpetas) await rm(c, { recursive: true, force: true });
  });

  it("guarda, lee y borra; leer o borrar lo que no existe no falla", async () => {
    const raiz = await mkdtemp(path.join(tmpdir(), "fotos-"));
    carpetas.push(raiz);
    const almacen = almacenEnCarpeta(raiz);
    expect(await almacen.leer(CLAVE)).toBeNull();
    await almacen.guardar(CLAVE, new Uint8Array([1, 2, 3]));
    await almacen.guardar(CLAVE, new Uint8Array([1, 2, 3]));
    expect([...((await almacen.leer(CLAVE)) ?? [])]).toEqual([1, 2, 3]);
    // No quedan temporales.
    expect(await readdir(path.join(raiz, "productos", P, "sin-color"))).toEqual([
      `${"a".repeat(64)}.jpg`,
    ]);
    await almacen.borrar(CLAVE);
    await almacen.borrar(CLAVE);
    expect(await almacen.leer(CLAVE)).toBeNull();
  });

  it("rechaza una clave que se saldría de la carpeta", async () => {
    const almacen = almacenEnCarpeta("/tmp/no-se-usa");
    await expect(almacen.leer("../../etc/passwd")).rejects.toThrow("Clave de foto");
  });
});

describe("almacenEnR2", () => {
  const config = {
    cuentaId: "0".repeat(32),
    bucket: "aspire-fotos",
    llaveId: "llave-de-prueba-1234",
    llaveSecreta: "s".repeat(40),
  };

  it("firma cada pedido y usa la URL del bucket", async () => {
    const pedidos: Request[] = [];
    const respuestas = [new Response(null, { status: 200 }), new Response(new Uint8Array([9]))];
    const almacen = almacenEnR2(config, (entrada) => {
      pedidos.push(entrada as Request);
      return Promise.resolve(respuestas.shift() ?? new Response(null, { status: 404 }));
    });
    await almacen.guardar(CLAVE, new Uint8Array([9]));
    expect([...((await almacen.leer(CLAVE)) ?? [])]).toEqual([9]);
    expect(await almacen.leer(CLAVE)).toBeNull();
    expect(pedidos[0]?.method).toBe("PUT");
    expect(pedidos[0]?.url).toBe(
      `https://${"0".repeat(32)}.r2.cloudflarestorage.com/aspire-fotos/${CLAVE}`,
    );
    expect(pedidos[0]?.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(pedidos[0]?.headers.get("content-type")).toBe("image/jpeg");
  });

  it("un error de R2 no muestra la URL firmada ni la llave", async () => {
    const almacen = almacenEnR2(config, () => Promise.resolve(new Response(null, { status: 403 })));
    const error = await almacen.guardar(CLAVE, new Uint8Array([1])).catch((e: unknown) => e);
    expect(String(error)).toBe("Error: R2 respondió 403 al guardar una foto.");
    // Borrar algo que ya no está no es un error.
    const borrar = almacenEnR2(config, () => Promise.resolve(new Response(null, { status: 404 })));
    await expect(borrar.borrar(CLAVE)).resolves.toBeUndefined();
  });
});

describe("almacenFotosDesdeEntorno", () => {
  it("fuera de producción, sin variables, usa la carpeta .fotos de la raíz", async () => {
    const raiz = await mkdtemp(path.join(tmpdir(), "repo-"));
    // Vacías, como quedan al copiar .env.example.
    const almacen = almacenFotosDesdeEntorno(
      { FOTOS_ALMACEN: "", FOTOS_CARPETA: "" },
      path.join(raiz, "apps", "erp"),
    );
    await almacen.guardar(CLAVE, new Uint8Array([7]));
    expect((await readdir(path.join(raiz, ".fotos"))).length).toBe(1);
    await rm(raiz, { recursive: true, force: true });
  });

  it("en producción exige R2 y nombra las variables que faltan, sin sus valores", () => {
    expect(() => almacenFotosDesdeEntorno({ NODE_ENV: "production" })).toThrow("FOTOS_ALMACEN");
    expect(() =>
      almacenFotosDesdeEntorno({ NODE_ENV: "production", FOTOS_ALMACEN: "carpeta" }),
    ).toThrow("En producción las fotos van en R2");
    let mensaje = "";
    try {
      almacenFotosDesdeEntorno({ FOTOS_ALMACEN: "r2", R2_FOTOS_LLAVE_SECRETA: "secreto-corto" });
    } catch (e) {
      mensaje = String(e);
    }
    expect(mensaje).toContain("R2_CUENTA_ID");
    expect(mensaje).toContain("R2_FOTOS_LLAVE_ID");
    expect(mensaje).not.toContain("secreto-corto");
  });

  it("con R2 completo arma el almacenamiento", () => {
    expect(
      almacenFotosDesdeEntorno({
        FOTOS_ALMACEN: "r2",
        R2_CUENTA_ID: "f".repeat(32),
        R2_FOTOS_LLAVE_ID: "x".repeat(32),
        R2_FOTOS_LLAVE_SECRETA: "y".repeat(64),
      }),
    ).toHaveProperty("guardar");
  });
});

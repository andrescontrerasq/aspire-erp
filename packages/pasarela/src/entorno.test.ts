import { describe, expect, it } from "vitest";
import { configIzipayDesdeEntorno, pasarelaDesdeEntorno } from "./entorno";
import { ConfigPasarelaInvalida } from "./tipos";

const IZIPAY = {
  PASARELA: "izipay",
  IZIPAY_USUARIO: "12345678",
  IZIPAY_CLAVE: "testpassword_SECRETA123",
  IZIPAY_LLAVE_PUBLICA: "12345678:testpublickey_X",
  IZIPAY_CLAVE_HMAC: "CLAVEHMACSECRETA456",
};

function mensajeDe(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigPasarelaInvalida);
    return (error as Error).message;
  }
  throw new Error("no lanzó");
}

describe("pasarelaDesdeEntorno", () => {
  it("PASARELA=simulador usa el simulador", () => {
    expect(pasarelaDesdeEntorno({ PASARELA: "simulador", NODE_ENV: "test" }).proveedor).toBe(
      "simulador",
    );
  });

  it("el simulador no se permite en producción, salvo que las e2e lo permitan", () => {
    expect(
      mensajeDe(() => pasarelaDesdeEntorno({ PASARELA: "simulador", NODE_ENV: "production" })),
    ).toContain("producción");
    expect(
      pasarelaDesdeEntorno({
        PASARELA: "simulador",
        NODE_ENV: "production",
        ASPIRE_PERMITIR_FALSO: "1",
      }).proveedor,
    ).toBe("simulador");
  });

  it("PASARELA=izipay con las cuatro credenciales usa Izipay", () => {
    expect(pasarelaDesdeEntorno(IZIPAY).proveedor).toBe("izipay");
  });

  it.each([undefined, "", "culqi"])("sin PASARELA válida (%s) no elige ninguna", (valor) => {
    expect(mensajeDe(() => pasarelaDesdeEntorno({ PASARELA: valor }))).toContain("PASARELA");
  });
});

describe("configIzipayDesdeEntorno", () => {
  it("IZIPAY_URL por defecto es api.micuentaweb.pe", () => {
    expect(configIzipayDesdeEntorno(IZIPAY).url).toBe("https://api.micuentaweb.pe");
    expect(configIzipayDesdeEntorno({ ...IZIPAY, IZIPAY_URL: "" }).url).toBe(
      "https://api.micuentaweb.pe",
    );
  });

  it("nombra las variables que faltan, sin mostrar los valores", () => {
    const mensaje = mensajeDe(() =>
      configIzipayDesdeEntorno({ ...IZIPAY, IZIPAY_CLAVE_HMAC: " ", IZIPAY_USUARIO: undefined }),
    );
    expect(mensaje).toContain("IZIPAY_CLAVE_HMAC");
    expect(mensaje).toContain("IZIPAY_USUARIO");
    expect(mensaje).not.toContain("SECRETA123");
  });

  it.each([
    ["http fuera de localhost", "http://api.micuentaweb.pe"],
    ["no es URL", "api.micuentaweb.pe"],
    ["con usuario y clave", "https://u:testpassword_SECRETA123@api.micuentaweb.pe"],
  ])("rechaza IZIPAY_URL %s sin mostrar su valor", (_caso, url) => {
    const mensaje = mensajeDe(() => configIzipayDesdeEntorno({ ...IZIPAY, IZIPAY_URL: url }));
    expect(mensaje).toContain("IZIPAY_URL");
    expect(mensaje).not.toContain("SECRETA123");
  });

  it("acepta http hacia localhost (pruebas locales)", () => {
    expect(configIzipayDesdeEntorno({ ...IZIPAY, IZIPAY_URL: "http://localhost:9999/" }).url).toBe(
      "http://localhost:9999",
    );
  });

  it("la contraseña de producción solo con NODE_ENV=production", () => {
    const prod = { ...IZIPAY, IZIPAY_CLAVE: "prodpassword_SECRETA123" };
    const mensaje = mensajeDe(() => configIzipayDesdeEntorno({ ...prod, NODE_ENV: "development" }));
    expect(mensaje).toContain("NODE_ENV=production");
    expect(mensaje).not.toContain("SECRETA123");
    expect(configIzipayDesdeEntorno({ ...prod, NODE_ENV: "production" }).contrasena).toBe(
      "prodpassword_SECRETA123",
    );
  });
});

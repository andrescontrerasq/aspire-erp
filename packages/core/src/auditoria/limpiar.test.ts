import { describe, expect, it } from "vitest";
import { limpiarDatosSensibles, normalizarIp } from "./limpiar";

describe("limpiarDatosSensibles", () => {
  it("quita contraseñas, PIN, hashes y tokens, también anidados", () => {
    expect(
      limpiarDatosSensibles({
        nombre: "María",
        clave: "x",
        password: "x",
        pinAprobacionHash: "x",
        pin: "123456",
        token: "x",
        accessToken: "x",
        cuenta: { clave_hash: "x", proveedor: "credential" },
        lista: [{ refreshToken: "x", ok: 1 }],
      }),
    ).toEqual({
      nombre: "María",
      cuenta: { proveedor: "credential" },
      lista: [{ ok: 1 }],
    });
  });

  it("deja pasar valores simples y nulos", () => {
    expect(limpiarDatosSensibles(null)).toBeNull();
    expect(limpiarDatosSensibles("texto")).toBe("texto");
    expect(limpiarDatosSensibles({ activo: false, vigenteHasta: null })).toEqual({
      activo: false,
      vigenteHasta: null,
    });
  });
});

describe("normalizarIp", () => {
  it("acepta IPv4 e IPv6 y toma la primera de x-forwarded-for", () => {
    expect(normalizarIp("190.12.3.4")).toBe("190.12.3.4");
    expect(normalizarIp("190.12.3.4, 10.0.0.1")).toBe("190.12.3.4");
    expect(normalizarIp("::1")).toBe("::1");
  });

  it("devuelve null si no es una IP", () => {
    expect(normalizarIp(null)).toBeNull();
    expect(normalizarIp("")).toBeNull();
    expect(normalizarIp("localhost")).toBeNull();
    expect(normalizarIp("1.2.3.4'; drop table x")).toBeNull();
  });
});

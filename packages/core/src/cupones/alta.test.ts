import { describe, expect, it } from "vitest";
import { validarDatosCupon, type DatosCupon } from ".";

// docs/modulos/cupones.md, sección 6 (lo que la base exige) y P6, P7.

const error = (mensaje: string): unknown =>
  expect.objectContaining({ codigo: "CUPON_DATOS_INVALIDOS", message: mensaje });

function datos(cambios: Partial<DatosCupon> = {}): DatosCupon {
  return {
    codigo: "VERANO10",
    descripcion: "",
    tipo: "porcentaje",
    valor: "10.00",
    alcance: "pedido",
    categoriaId: null,
    marcaId: null,
    canalWeb: true,
    canalTienda: true,
    canalChat: true,
    vigenteDesde: null,
    vigenteHasta: null,
    usosMaximos: null,
    usosPorDocumento: null,
    compraMinima: null,
    topeDescuento: null,
    ...cambios,
  };
}

describe("validarDatosCupon", () => {
  it("acepta un cupón válido y devuelve el código en mayúsculas", () => {
    expect(validarDatosCupon(datos({ codigo: " verano-10 " })).codigo).toBe("VERANO-10");
  });

  it("el código tiene de 3 a 30 letras, números o guiones", () => {
    const mensaje = "El código debe tener de 3 a 30 letras, números o guiones, sin espacios.";
    expect(() => validarDatosCupon(datos({ codigo: "AB" }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ codigo: "A".repeat(31) }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ codigo: "VER ANO" }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ codigo: "VERAÑO" }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ codigo: "ABC" }))).not.toThrow();
  });

  it("porcentaje mayor que 0 y menor que 100, con hasta 2 decimales", () => {
    const mensaje = "El porcentaje debe ser mayor que 0 y menor que 100.";
    expect(() => validarDatosCupon(datos({ valor: "0" }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ valor: "100.00" }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ valor: null }))).toThrow(error(mensaje));
    expect(() => validarDatosCupon(datos({ valor: "99.99" }))).not.toThrow();
    expect(() => validarDatosCupon(datos({ valor: "10.005" }))).toThrow(
      error("El valor debe ser un monto con hasta 2 decimales."),
    );
  });

  it("monto fijo mayor que 0; envío gratis sin valor", () => {
    expect(() => validarDatosCupon(datos({ tipo: "monto_fijo", valor: "0.00" }))).toThrow(
      error("El monto fijo debe ser mayor que cero."),
    );
    expect(() =>
      validarDatosCupon(datos({ tipo: "envio_gratis", valor: "5.00", canalTienda: false })),
    ).toThrow(error("El envío gratis no lleva valor."));
  });

  it("P7: el envío gratis no se ofrece en caja", () => {
    expect(() => validarDatosCupon(datos({ tipo: "envio_gratis", valor: null }))).toThrow(
      error("El envío gratis no vale en la caja: la venta de tienda no tiene envío."),
    );
  });

  it("el alcance lleva solo la categoría o la marca que le corresponde", () => {
    expect(() => validarDatosCupon(datos({ alcance: "categoria" }))).toThrow(
      error("Elige la categoría del cupón."),
    );
    expect(() => validarDatosCupon(datos({ alcance: "marca" }))).toThrow(
      error("Elige la marca del cupón."),
    );
    expect(() =>
      validarDatosCupon(datos({ alcance: "categoria", categoriaId: "ropa", marcaId: "andina" })),
    ).toThrow(error("Un cupón de categoría no lleva marca."));
    expect(() => validarDatosCupon(datos({ alcance: "pedido", marcaId: "andina" }))).toThrow(
      error("Un cupón para todo el pedido no lleva categoría ni marca."),
    );
  });

  it("vale en al menos un canal", () => {
    expect(() =>
      validarDatosCupon(datos({ canalWeb: false, canalTienda: false, canalChat: false })),
    ).toThrow(error("Marca al menos un canal: web, caja o chat."));
  });

  it("la vigencia empieza antes de terminar", () => {
    const d = new Date("2027-01-01T05:00:00Z");
    expect(() => validarDatosCupon(datos({ vigenteDesde: d, vigenteHasta: d }))).toThrow(
      error("La fecha de fin debe ser posterior a la de inicio."),
    );
  });

  it("los usos son enteros mayores que cero", () => {
    expect(() => validarDatosCupon(datos({ usosMaximos: 0 }))).toThrow(
      error("Los usos totales deben ser un número entero mayor que cero."),
    );
    expect(() => validarDatosCupon(datos({ usosPorDocumento: 1.5 }))).toThrow(
      error("Los usos por documento deben ser un número entero mayor que cero."),
    );
  });

  it("compra mínima y tope mayores que cero; el tope solo en porcentaje (P6)", () => {
    expect(() => validarDatosCupon(datos({ compraMinima: "0.00" }))).toThrow(
      error("La compra mínima debe ser mayor que cero."),
    );
    expect(() => validarDatosCupon(datos({ topeDescuento: "0.00" }))).toThrow(
      error("El tope de descuento debe ser mayor que cero."),
    );
    expect(() =>
      validarDatosCupon(datos({ tipo: "monto_fijo", valor: "20.00", topeDescuento: "50.00" })),
    ).toThrow(error("El tope de descuento solo va en un cupón de porcentaje."));
  });
});

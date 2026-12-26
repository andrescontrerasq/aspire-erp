import { describe, expect, it } from "vitest";
import {
  conductorParaVer,
  enmascararDocumentoConductor,
  guiaParaRecibir,
  taparDatosConductor,
} from "./guia-conductor";
import { CONDUCTOR } from "./guia-de-prueba";

// docs/modulos/facturacion.md, 13.10, 13.12 y 13.14 (GR-51 y GR-52). Datos ficticios.

describe("enmascararDocumentoConductor", () => {
  it("deja los 3 últimos y no revela el largo", () => {
    expect(enmascararDocumentoConductor("12345678")).toBe("*****678");
    expect(enmascararDocumentoConductor("AB1234567890")).toBe("*****890");
  });

  it("uno muy corto se tapa entero", () => {
    expect(enmascararDocumentoConductor("12345")).toBe("*****");
  });
});

describe("conductorParaVer", () => {
  it("sin permiso: el nombre y el documento enmascarado, sin licencia", () => {
    expect(conductorParaVer(CONDUCTOR, false)).toEqual({
      nombres: "José",
      apellidos: "Pérez de la Cruz",
      tipoDocumento: "1",
      numeroDocumento: "*****678",
      licencia: null,
    });
  });

  it("con permiso, completo", () => {
    expect(conductorParaVer(CONDUCTOR, true)).toEqual(CONDUCTOR);
  });
});

describe("guiaParaRecibir", () => {
  it("GR-51: solo número, estado, placa, bultos y QR", () => {
    const completa = {
      serie: "T001",
      correlativo: 1,
      estado: "aceptado" as const,
      placa: "ABC123",
      bultos: 2,
      qrCadena: "https://sunat.test/qr",
      pesoBrutoKg: "8.5",
      enlacePdf: "https://nubefact.test/guia/abc.pdf",
      conductor: CONDUCTOR,
      lineas: [{ skuId: "SKU-1", cantidad: 10 }],
    };
    expect(guiaParaRecibir(completa)).toEqual({
      serie: "T001",
      correlativo: 1,
      estado: "aceptado",
      placa: "ABC123",
      bultos: 2,
      qrCadena: "https://sunat.test/qr",
    });
  });
});

describe("GR-52: taparDatosConductor", () => {
  const tapar = (mensaje: string) => taparDatosConductor(mensaje, CONDUCTOR);

  it("quita documento, licencia y nombre, y deja el resto", () => {
    const r = tapar("Conductor José Pérez de la Cruz, DNI 12345678, licencia Q12345678: no existe");
    expect(r).not.toMatch(/12345678|José|Pérez|Cruz/);
    expect(r).toMatch(/^Conductor .*DNI .*licencia .*: no existe$/);
  });

  it("sin importar tildes, mayúsculas, orden ni separadores", () => {
    const r = tapar("PEREZ DE LA CRUZ JOSE - 12.345.678 / q-12345678 / Jose\u0301");
    expect(r).not.toMatch(/perez|cruz|jos|345|678/i);
  });

  it("no toca palabras que solo contienen el nombre ni las partículas sueltas", () => {
    expect(tapar("La serie de la guía: Josefina, crucial")).toBe(
      "La serie de la guía: Josefina, crucial",
    );
  });

  it("aguanta caracteres especiales en los datos y un conductor nulo", () => {
    const raro = { ...CONDUCTOR, nombres: "Ana (Nena)", apellidos: "O'Hara+" };
    expect(taparDatosConductor("ANA (NENA) O'HARA+ no existe", raro)).not.toMatch(/ana|nena|hara/i);
    expect(taparDatosConductor("sin conductor", null)).toBe("sin conductor");
  });
});

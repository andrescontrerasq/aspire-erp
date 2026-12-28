// Una tienda propia para las pruebas de integración que la editan o la desactivan: con TDA1 o TDA2
// romperían a las que corren a la vez. Quien la crea la desactiva al terminar.
import { randomBytes, randomInt } from "node:crypto";
import type { ActorConDatos } from "../acceso/servicio";
import { esErrorDeNegocio } from "../errores";
import { crearLocal } from "../maestros";

export const DATOS_TIENDA = {
  nombre: "Tienda de recojo IT",
  direccion: "Av. Recojo 123",
  ubigeo: "150122",
};

/** El establecimiento SUNAT es de 4 dígitos y único: si cae en uno usado, prueba otro. */
export async function crearTiendaDePrueba(
  admin: ActorConDatos,
): Promise<{ id: string; codigo: string }> {
  for (let intento = 0; intento < 10; intento++) {
    const codigo = `RC${randomBytes(4).toString("hex").toUpperCase()}`;
    try {
      const id = await crearLocal(
        admin,
        {
          ...DATOS_TIENDA,
          codigo,
          tipo: "tienda",
          codigoEstablecimientoSunat: String(randomInt(1000, 10_000)),
        },
        null,
      );
      return { id, codigo };
    } catch (error) {
      if (!esErrorDeNegocio(error) || error.codigo !== "ESTABLECIMIENTO_DUPLICADO") throw error;
    }
  }
  throw new Error("No se encontró un código de establecimiento libre.");
}

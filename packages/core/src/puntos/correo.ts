// Correos del programa de puntos (puntos.md, reglas 2, 17 y 24): los arma el worker al enviarlos,
// porque el cuerpo no se guarda (correo.md, regla 5). El código del canje viaja cifrado en la
// fila del correo y se borra al enviarlo o al darlo por fallido.
import { armarCorreo, type CorreoArmado } from "@aspire/correo";
import { cliente, puntosCanje, puntosCuenta, venta } from "@aspire/db/schema";
import { and, eq, max, ne } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import { aTexto } from "../dinero";
import { descifrarCodigo, type ClavesCodigos } from "../tienda/mis-compras";
import { fechaVencimientoPuntos, MINUTOS_CODIGO_PUNTOS, montoDePuntos } from "./reglas";
import { parametrosPuntosEn, saldoDeCuenta } from "./servicio";
import { TERMINOS_PUNTOS } from "./terminos";

export type TipoCorreoPuntos = "codigo_puntos" | "terminos_puntos" | "aviso_vencimiento_puntos";

export function esCorreoPuntos(tipo: string): tipo is TipoCorreoPuntos {
  return (
    tipo === "codigo_puntos" || tipo === "terminos_puntos" || tipo === "aviso_vencimiento_puntos"
  );
}

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});

/** Primer nombre para el saludo (nunca el documento). */
function primerNombre(nombre: string): string {
  const [primero = ""] = nombre.trim().split(/\s+/);
  return primero.charAt(0).toUpperCase() + primero.slice(1).toLowerCase();
}

/** Arma el correo o devuelve por qué no se manda (sin datos personales en el motivo). */
export async function armarCorreoPuntos(
  db: Ejecutor,
  fila: { tipo: TipoCorreoPuntos; entidadId: string; codigoCifrado: string | null },
  ahora: Date,
  claves: () => ClavesCodigos,
): Promise<{ armado: CorreoArmado } | { fallo: string }> {
  if (fila.tipo === "codigo_puntos") {
    const [canje] = await db
      .select({
        estado: puntosCanje.estado,
        vence: puntosCanje.venceCodigoEn,
        puntos: puntosCanje.puntos,
        monto: puntosCanje.monto,
      })
      .from(puntosCanje)
      .where(eq(puntosCanje.id, fila.entidadId));
    if (!canje || canje.estado !== "pedido" || canje.vence.getTime() <= ahora.getTime()) {
      return { fallo: "El código venció antes de enviarse." };
    }
    try {
      return {
        armado: armarCorreo({
          tipo: "codigo_puntos",
          datos: {
            codigo: descifrarCodigo(claves(), fila.codigoCifrado ?? ""),
            minutos: MINUTOS_CODIGO_PUNTOS,
            puntos: canje.puntos,
            monto: canje.monto,
          },
        }),
      };
    } catch {
      return { fallo: "No se pudo descifrar el código (revisa CODIGOS_WEB_CLAVE)." };
    }
  }

  const [cuenta] = await db
    .select({
      id: puntosCuenta.id,
      clienteId: puntosCuenta.clienteId,
      inscritoEn: puntosCuenta.inscritoEn,
      retiradoEn: puntosCuenta.retiradoEn,
      nombre: cliente.nombre,
    })
    .from(puntosCuenta)
    .innerJoin(cliente, eq(cliente.id, puntosCuenta.clienteId))
    .where(eq(puntosCuenta.id, fila.entidadId));
  if (!cuenta) return { fallo: "La cuenta de puntos no existe." };
  if (cuenta.retiradoEn !== null) return { fallo: "El cliente se retiró del programa." };
  const nombre = primerNombre(cuenta.nombre);

  if (fila.tipo === "terminos_puntos") {
    return {
      armado: armarCorreo({
        tipo: "terminos_puntos",
        datos: { nombre, version: TERMINOS_PUNTOS.version, parrafos: TERMINOS_PUNTOS.parrafos },
      }),
    };
  }

  const p = await parametrosPuntosEn(db, ahora);
  const { saldo } = await saldoDeCuenta(db, cuenta.id, ahora);
  if (saldo <= 0) return { fallo: "La cuenta ya no tiene puntos por vencer." };
  const [r] = await db
    .select({ ultima: max(venta.fecha) })
    .from(venta)
    .where(and(eq(venta.clienteId, cuenta.clienteId), ne(venta.estado, "anulada")));
  const ultima =
    r?.ultima && r.ultima.getTime() > cuenta.inscritoEn.getTime() ? r.ultima : cuenta.inscritoEn;
  return {
    armado: armarCorreo({
      tipo: "aviso_vencimiento_puntos",
      datos: {
        nombre,
        puntos: saldo,
        valor: aTexto(montoDePuntos(saldo, p)),
        vencen: fechaCorta.format(fechaVencimientoPuntos(ultima, p)),
      },
    }),
  };
}

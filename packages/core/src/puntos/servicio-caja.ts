// Lo que la caja muestra del programa de puntos del cliente mientras arma la venta
// (docs/modulos/puntos.md, entrega 7.1d): estado, saldo, correo al que va el código y cuánto puede
// canjear en este carrito. Solo lee: el canje se valida otra vez al cobrar (`registrarVenta`).
import { cliente, puntosCuenta } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso/permisos";
import type { Ejecutor } from "../auditoria";
import { aTexto } from "../dinero";
import { enmascararCorreoWeb } from "../tienda/mis-compras";
import { montoDePuntos, topeCanje, type SaldoPuntos } from "./reglas";
import { correoParaCanje, parametrosPuntosEn, saldoDeCuenta } from "./servicio";

export interface PuntosEnCaja {
  estado: "no_inscrito" | "inscrito" | "retirado";
  /** Solo DNI o carné de extranjería (regla 1). */
  puedeInscribirse: boolean;
  saldo: SaldoPuntos;
  /** Lo que vale el disponible, en soles. */
  valorDisponible: string;
  /** El correo verificable, enmascarado; sin él no hay canje (regla 17). */
  correo: string | null;
  /** Lo más que puede canjear en este carrito: el disponible y el tope (reglas 12 a 14). */
  maximo: { puntos: number; monto: string };
  minimo: number;
  multiplo: number;
  valorPunto: string;
}

/**
 * Los puntos del cliente para la caja, o `null` si el rol no los ve o el cliente es VARIOS.
 * `productos`: totales de las líneas después del cupón (antes del canje). `canjeId`: el canje ya
 * reservado en este carrito, que no se descuenta del disponible.
 */
export async function puntosParaCaja(
  db: Ejecutor,
  actor: Actor,
  d: {
    localId: string;
    clienteId: string | null;
    productos: readonly string[];
    canjeId: string | null;
    ahora: Date;
  },
): Promise<PuntosEnCaja | null> {
  if (d.clienteId === null) return null;
  try {
    autorizar(actor, "puntos.ver", { localId: d.localId, ahora: d.ahora });
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return null;
    throw error;
  }
  const [ficha] = await db
    .select({ tipoDocumento: cliente.tipoDocumento })
    .from(cliente)
    .where(eq(cliente.id, d.clienteId));
  if (!ficha) return null;
  const [cuenta] = await db
    .select({ id: puntosCuenta.id, retiradoEn: puntosCuenta.retiradoEn })
    .from(puntosCuenta)
    .where(eq(puntosCuenta.clienteId, d.clienteId));
  const p = await parametrosPuntosEn(db, d.ahora);
  const vacio = { saldo: 0, porLiberar: 0, reservado: 0, disponible: 0 };
  // Lo que se muestra cuenta el canje de este carrito como reservado; el máximo, no (es el mismo
  // canje que se cambiaría).
  const saldo = cuenta ? await saldoDeCuenta(db, cuenta.id, d.ahora) : vacio;
  const sinEsteCanje =
    cuenta && d.canjeId !== null ? await saldoDeCuenta(db, cuenta.id, d.ahora, d.canjeId) : saldo;
  const activa = cuenta !== undefined && cuenta.retiradoEn === null;
  const correo = activa ? await correoParaCanje(db, d.clienteId) : null;
  let maximo = { puntos: 0, monto: "0.00" };
  if (activa && d.productos.length > 0) {
    const tope = topeCanje(d.productos, p);
    const disponible = Math.max(0, sinEsteCanje.disponible);
    const puntos = Math.min(tope.puntos, disponible - (disponible % p.multiploCanje));
    maximo =
      puntos >= p.minimoCanje
        ? { puntos, monto: aTexto(montoDePuntos(puntos, p)) }
        : { puntos: 0, monto: "0.00" };
  }
  return {
    estado: !cuenta ? "no_inscrito" : activa ? "inscrito" : "retirado",
    puedeInscribirse: ficha.tipoDocumento === "1" || ficha.tipoDocumento === "4",
    saldo,
    valorDisponible: aTexto(montoDePuntos(Math.max(0, saldo.disponible), p)),
    correo: correo === null ? null : enmascararCorreoWeb(correo),
    maximo,
    minimo: p.minimoCanje,
    multiplo: p.multiploCanje,
    valorPunto: p.valorPunto,
  };
}

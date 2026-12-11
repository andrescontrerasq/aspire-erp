// Guardar un cupón: bajo costo y aprobación (docs/modulos/cupones.md, sección 4.9; P11 y P12).
// Funciones puras.
import { puedeEnAlgunLocal, type Actor } from "../acceso";
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondearHaciaAbajo,
  restar,
} from "../dinero";
import { esBajoCosto } from "../ventas/aprobaciones";
import { desglosarTotal, type AfectacionIgvVenta } from "../ventas/montos";
import { ErrorDeNegocio } from "../errores";
import type { ReglasCupon, TipoCupon } from "./tipos";
import { normalizarCodigoCupon } from "./uso";

const CERO = monto("0");
const CIEN = monto("100");

/** Un producto del alcance, a precio de lista base y con el mayor costo entre almacenes (P11). */
export interface ProductoParaBajoCosto {
  id: string;
  /** Precio de lista base, con IGV. */
  precioLista: string;
  afectacionIgv: AfectacionIgvVenta;
  /** El mayor costo promedio sin IGV entre los almacenes con stock. */
  costo: string;
  enLiquidacion: boolean;
}

/**
 * Los productos del alcance que el cupón dejaría bajo costo (CU-57, CU-59). El porcentaje se
 * mide como en la web (descuento truncado al céntimo); el monto fijo, como si todo cayera en
 * una unidad (P11): si no deja nada que cobrar, también choca. Los de liquidación no cuentan.
 */
export function productosBajoCostoAlGuardar(datos: {
  tipo: TipoCupon;
  valor: string | null;
  productos: readonly ProductoParaBajoCosto[];
}): string[] {
  if (datos.tipo === "envio_gratis" || datos.valor === null) return [];
  const valor = monto(datos.valor);
  return datos.productos
    .filter((p) => !p.enLiquidacion)
    .filter((p) => {
      const precio = monto(p.precioLista);
      const total =
        datos.tipo === "porcentaje"
          ? restar(precio, redondearHaciaAbajo(dividir(multiplicar(precio, valor), CIEN), 2))
          : restar(precio, valor);
      if (comparar(total, CERO) <= 0) return true;
      const { baseExacta } = desglosarTotal(total, p.afectacionIgv);
      return esBajoCosto({ valorUnitario: aTexto(baseExacta, 6), costoPromedio: p.costo });
    })
    .map((p) => p.id);
}

/**
 * Estado del cupón al guardarlo (tienda.md 9.3). Sin bajo costo queda activo. Con bajo costo,
 * si lo guarda quien puede aprobar la venta bajo costo (`admin`), eso es su aprobación; si no
 * (`gerente`), queda por aprobar.
 */
export function decidirEstadoAlGuardar(datos: {
  actor: Actor;
  ahora: Date;
  hayBajoCosto: boolean;
}): { estado: "activo" | "por_aprobar"; aprobadoBajoCostoPor: string | null } {
  if (!datos.hayBajoCosto) return { estado: "activo", aprobadoBajoCostoPor: null };
  if (puedeEnAlgunLocal(datos.actor, "ventas.aprobar_bajo_costo", datos.ahora)) {
    return { estado: "activo", aprobadoBajoCostoPor: datos.actor.id };
  }
  return { estado: "por_aprobar", aprobadoBajoCostoPor: null };
}

function mismoMonto(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return comparar(monto(a), monto(b)) === 0;
}

/** P12: cambiar el tipo, el valor o el alcance pierde la aprobación de bajo costo. */
export function cambioPierdeAprobacion(antes: ReglasCupon, despues: ReglasCupon): boolean {
  return (
    antes.tipo !== despues.tipo ||
    !mismoMonto(antes.valor, despues.valor) ||
    antes.alcance !== despues.alcance ||
    antes.categoriaId !== despues.categoriaId ||
    antes.marcaId !== despues.marcaId
  );
}

/** Lo que se escribe al crear o editar un cupón. */
export interface DatosCupon extends ReglasCupon {
  codigo: string;
  /** Uso interno. */
  descripcion: string;
}

const FORMATO_CODIGO = /^[A-Z0-9-]{3,30}$/;
const FORMATO_MONTO = /^\d+(\.\d{1,2})?$/;

function invalido(mensaje: string): never {
  throw new ErrorDeNegocio("CUPON_DATOS_INVALIDOS", mensaje);
}

function montoPositivo(valor: string, mensaje: string): void {
  if (!FORMATO_MONTO.test(valor)) invalido("El valor debe ser un monto con hasta 2 decimales.");
  if (comparar(monto(valor), CERO) <= 0) invalido(mensaje);
}

function enteroPositivo(valor: number | null, mensaje: string): void {
  if (valor !== null && (!Number.isInteger(valor) || valor <= 0)) invalido(mensaje);
}

/**
 * Valida los datos de un cupón antes de guardarlo (lo mismo que exigen los `CHECK` de la
 * tabla `cupon`) y devuelve el código en mayúsculas. Lanza `CUPON_DATOS_INVALIDOS`.
 */
export function validarDatosCupon(datos: DatosCupon): DatosCupon {
  const codigo = normalizarCodigoCupon(datos.codigo);
  if (!FORMATO_CODIGO.test(codigo)) {
    invalido("El código debe tener de 3 a 30 letras, números o guiones, sin espacios.");
  }

  if (datos.tipo === "porcentaje") {
    const mensaje = "El porcentaje debe ser mayor que 0 y menor que 100.";
    if (datos.valor === null) invalido(mensaje);
    montoPositivo(datos.valor, mensaje);
    if (comparar(monto(datos.valor), CIEN) >= 0) invalido(mensaje);
  } else if (datos.tipo === "monto_fijo") {
    if (datos.valor === null) invalido("El monto fijo debe ser mayor que cero.");
    montoPositivo(datos.valor, "El monto fijo debe ser mayor que cero.");
  } else {
    if (datos.valor !== null) invalido("El envío gratis no lleva valor.");
    if (datos.canalTienda) {
      invalido("El envío gratis no vale en la caja: la venta de tienda no tiene envío.");
    }
  }

  if (datos.alcance === "categoria") {
    if (datos.categoriaId === null) invalido("Elige la categoría del cupón.");
    if (datos.marcaId !== null) invalido("Un cupón de categoría no lleva marca.");
  } else if (datos.alcance === "marca") {
    if (datos.marcaId === null) invalido("Elige la marca del cupón.");
    if (datos.categoriaId !== null) invalido("Un cupón de marca no lleva categoría.");
  } else if (datos.categoriaId !== null || datos.marcaId !== null) {
    invalido("Un cupón para todo el pedido no lleva categoría ni marca.");
  }

  if (!datos.canalWeb && !datos.canalTienda && !datos.canalChat) {
    invalido("Marca al menos un canal: web, caja o chat.");
  }
  if (
    datos.vigenteDesde !== null &&
    datos.vigenteHasta !== null &&
    datos.vigenteDesde >= datos.vigenteHasta
  ) {
    invalido("La fecha de fin debe ser posterior a la de inicio.");
  }
  enteroPositivo(datos.usosMaximos, "Los usos totales deben ser un número entero mayor que cero.");
  enteroPositivo(
    datos.usosPorDocumento,
    "Los usos por documento deben ser un número entero mayor que cero.",
  );
  if (datos.compraMinima !== null) {
    montoPositivo(datos.compraMinima, "La compra mínima debe ser mayor que cero.");
  }
  if (datos.topeDescuento !== null) {
    if (datos.tipo !== "porcentaje") {
      invalido("El tope de descuento solo va en un cupón de porcentaje.");
    }
    montoPositivo(datos.topeDescuento, "El tope de descuento debe ser mayor que cero.");
  }
  return { ...datos, codigo };
}

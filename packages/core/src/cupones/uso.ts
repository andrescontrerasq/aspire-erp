// Validación del uso de un cupón (docs/modulos/cupones.md, secciones 4.7 y 4.8). Funciones puras.
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { CanalCupon, CuponParaUso, DocumentoCupon, EstadoUsoCupon, UsoCupon } from "./tipos";

const MENSAJE_CANAL: Record<CanalCupon, string> = {
  web: "Este cupón no vale en la tienda web",
  tienda: "Este cupón no vale en la tienda",
  chat: "Este cupón no vale en pedidos por chat",
};

/** El código no distingue mayúsculas: se guarda y se busca en mayúsculas (CU-40). */
export function normalizarCodigoCupon(codigo: string): string {
  return codigo.trim().toUpperCase();
}

/** El canal del cupón a partir del canal de la venta: los de mensaje son «chat» (CU-54). */
export function canalDeCupon(
  canalVenta: "tienda" | "whatsapp" | "instagram" | "facebook" | "telefono" | "web",
): CanalCupon {
  if (canalVenta === "tienda" || canalVenta === "web") return canalVenta;
  return "chat";
}

function valeEnCanal(cupon: CuponParaUso, canal: CanalCupon): boolean {
  if (canal === "web") return cupon.canalWeb;
  if (canal === "tienda") return cupon.canalTienda;
  return cupon.canalChat;
}

/** El estado real ahora: un uso reservado cuya hora llegó cuenta como liberado (CU-44). */
export function estadoUso(uso: UsoCupon, ahora: Date): EstadoUsoCupon {
  if (uso.estado === "reservado" && uso.venceEn !== null && uso.venceEn <= ahora) {
    return "liberado";
  }
  return uso.estado;
}

/**
 * Si el cupón se puede usar ahora, en ese canal y con ese documento, contando los usos de
 * todos los canales. No calcula el descuento (eso es `aplicarCupon`). Lanza `ErrorDeNegocio`.
 * Un código que no existe, uno desactivado y uno por aprobar dan el mismo mensaje (CU-41).
 */
export function validarUsoCupon(datos: {
  cupon: CuponParaUso | null;
  canal: CanalCupon;
  ahora: Date;
  /** `null` = «VARIOS» (sin documento). */
  documento: DocumentoCupon | null;
  /**
   * Documentos de las fichas unidas a la del cliente (clientes.md, F17): sus usos cuentan como
   * suyos en el límite por documento.
   */
  documentosUnidos?: readonly DocumentoCupon[];
  /** Los usos ya registrados del cupón, de todos los canales. */
  usos: readonly UsoCupon[];
}): void {
  const { cupon, canal, ahora, documento } = datos;
  if (cupon?.estado !== "activo") {
    throw new ErrorDeNegocio("CUPON_INVALIDO", "Este cupón no es válido");
  }
  if (!valeEnCanal(cupon, canal)) {
    throw new ErrorDeNegocio("CUPON_CANAL", MENSAJE_CANAL[canal]);
  }
  if (cupon.vigenteDesde !== null && ahora < cupon.vigenteDesde) {
    throw new ErrorDeNegocio("CUPON_NO_VIGENTE", "Este cupón todavía no está vigente");
  }
  if (cupon.vigenteHasta !== null && ahora >= cupon.vigenteHasta) {
    throw new ErrorDeNegocio("CUPON_VENCIDO", "Este cupón ya venció");
  }

  const vivos = datos.usos.filter((u) => estadoUso(u, ahora) !== "liberado");
  if (cupon.usosMaximos !== null && vivos.length >= cupon.usosMaximos) {
    throw new ErrorDeNegocio("CUPON_AGOTADO", "Este cupón ya se agotó");
  }
  if (cupon.usosPorDocumento !== null) {
    if (documento === null) {
      throw new ErrorDeNegocio("CUPON_SIN_DOCUMENTO", "Este cupón necesita el DNI de la clienta");
    }
    const propios = [documento, ...(datos.documentosUnidos ?? [])].map(
      (d) => `${d.tipo.trim()}|${d.numero.trim()}`,
    );
    const suyos = vivos.filter((u) => propios.includes(`${u.tipoDocumento}|${u.numeroDocumento}`));
    if (suyos.length >= cupon.usosPorDocumento) {
      throw new ErrorDeNegocio("CUPON_YA_USADO", "Ya usaste este cupón");
    }
  }
}

/**
 * Los códigos que la persona podría volver a usar si se borra su documento (clientes.md 14.8, C23):
 * activos, sin vencer, con límite por documento, con usos libres y con algún uso suyo que cuenta.
 */
export function cuponesReutilizables(
  cupones: readonly {
    cupon: CuponParaUso;
    usosDeLaPersona: readonly UsoCupon[];
    /** Los usos no liberados del cupón, de todas las personas. */
    usosVivos: number;
  }[],
  ahora: Date,
): string[] {
  return cupones
    .filter(
      ({ cupon, usosDeLaPersona, usosVivos }) =>
        cupon.estado === "activo" &&
        cupon.usosPorDocumento !== null &&
        (cupon.vigenteHasta === null || ahora < cupon.vigenteHasta) &&
        (cupon.usosMaximos === null || usosVivos < cupon.usosMaximos) &&
        usosDeLaPersona.some((u) => estadoUso(u, ahora) !== "liberado"),
    )
    .map(({ cupon }) => cupon.codigo);
}

/** La compra mínima se mide sobre el bruto de lo que recibe el descuento (CU-26, P10). */
export function validarCompraMinima(brutoAlcance: string, compraMinima: string | null): void {
  if (compraMinima === null) return;
  const minimo = monto(compraMinima);
  if (comparar(monto(brutoAlcance), minimo) < 0) {
    throw new ErrorDeNegocio(
      "CUPON_MINIMO",
      `Tu compra no llega al mínimo de S/ ${minimo.toFixed(2)}`,
    );
  }
}

/** Un solo cupón por compra, también si uno es de envío gratis (CU-55). */
export function validarUnCuponPorPedido(codigos: readonly string[]): void {
  if (new Set(codigos.map(normalizarCodigoCupon)).size > 1) {
    throw new ErrorDeNegocio("CUPON_UNO_POR_PEDIDO", "Solo se puede usar un cupón por compra");
  }
}

/** Una línea con cupón no lleva además un descuento manual (CU-56, P9). */
export function validarDescuentoManualEnLinea(linea: { cuponId: string | null }): void {
  if (linea.cuponId !== null) {
    throw new ErrorDeNegocio(
      "CUPON_CON_DESCUENTO_MANUAL",
      "Esta línea ya tiene el descuento del cupón",
    );
  }
}

/**
 * Al confirmar el pago de un pedido por chat se consume lo reservado, aunque el cupón haya
 * vencido entretanto (CU-39, P13). Solo un uso reservado y aún vigente.
 */
export function consumirUsoReservado(
  uso: UsoCupon,
  ahora: Date,
): { estado: "consumido"; consumidoEn: Date } {
  if (estadoUso(uso, ahora) !== "reservado") {
    throw new ErrorDeNegocio(
      "CUPON_USO_NO_RESERVADO",
      "El uso del cupón ya no está reservado: vuelve a validar el cupón.",
    );
  }
  return { estado: "consumido", consumidoEn: ahora };
}

const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** 00:00 en Lima (UTC−5, sin horario de verano) del día `YYYY-MM-DD`. */
function inicioDelDiaEnLima(fecha: string): Date {
  const utc = new Date(`${fecha}T00:00:00Z`);
  if (
    !FORMATO_FECHA.test(fecha) ||
    Number.isNaN(utc.getTime()) ||
    !utc.toISOString().startsWith(fecha)
  ) {
    throw new ErrorDeNegocio("FECHA_INVALIDA", `Fecha inválida: "${fecha}".`);
  }
  return new Date(`${fecha}T00:00:00-05:00`);
}

/**
 * Vigencia escrita como días de Lima (`YYYY-MM-DD`), ambos inclusive. El fin se guarda
 * exclusivo: «hasta el 31 de enero» es el 1 de febrero a las 00:00 en Lima (CU-36).
 */
export function limitesVigencia(
  desde: string | null,
  hasta: string | null,
): { vigenteDesde: Date | null; vigenteHasta: Date | null } {
  const vigenteDesde = desde === null ? null : inicioDelDiaEnLima(desde);
  const vigenteHasta =
    hasta === null ? null : new Date(inicioDelDiaEnLima(hasta).getTime() + 24 * 3_600_000);
  return { vigenteDesde, vigenteHasta };
}

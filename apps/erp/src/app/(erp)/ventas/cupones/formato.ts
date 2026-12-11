// Cómo se muestra un cupón en las pantallas (docs/modulos/cupones.md).
import type {
  AlcanceCupon,
  CanalCupon,
  EstadoCupon,
  EstadoUsoCupon,
  TipoCupon,
  VigenciaCupon,
} from "@aspire/core";
import { formatoSoles } from "@/componentes/formatos";

export const NOMBRE_TIPO_CUPON: Record<TipoCupon, string> = {
  porcentaje: "Porcentaje",
  monto_fijo: "Monto fijo",
  envio_gratis: "Envío gratis",
};

export const NOMBRE_ALCANCE_CUPON: Record<AlcanceCupon, string> = {
  pedido: "Todo el pedido",
  categoria: "Categoría",
  marca: "Marca",
};

export const NOMBRE_ESTADO_CUPON: Record<EstadoCupon, string> = {
  activo: "Activo",
  por_aprobar: "Por aprobar",
  desactivado: "Desactivado",
};

export const NOMBRE_VIGENCIA_CUPON: Record<VigenciaCupon, string> = {
  vigente: "Vigente",
  por_empezar: "Por empezar",
  vencido: "Vencido",
};

export const NOMBRE_CANAL_CUPON: Record<CanalCupon, string> = {
  web: "Web",
  tienda: "Tienda",
  chat: "Chat",
};

export const NOMBRE_ESTADO_USO: Record<EstadoUsoCupon, string> = {
  reservado: "Reservado",
  consumido: "Consumido",
  liberado: "Liberado",
};

/** 10 % · S/ 20.00 · (envío gratis no tiene valor). */
export function valorCupon(tipo: TipoCupon, valor: string | null): string {
  if (tipo === "envio_gratis" || valor === null) return "Envío";
  if (tipo === "porcentaje") return `${valor.replace(/\.?0+$/, "")} %`;
  return formatoSoles(valor);
}

export function alcanceCupon(alcance: AlcanceCupon, nombre: string | null): string {
  return alcance === "pedido"
    ? NOMBRE_ALCANCE_CUPON.pedido
    : `${NOMBRE_ALCANCE_CUPON[alcance]}: ${nombre ?? "—"}`;
}

export function canalesCupon(c: { canalWeb: boolean; canalTienda: boolean; canalChat: boolean }) {
  return [c.canalWeb && "Web", c.canalTienda && "Tienda", c.canalChat && "Chat"]
    .filter(Boolean)
    .join(", ");
}

/** `2027-01-31` → `31/01/2027`. */
function dia(texto: string): string {
  const [a, m, d] = texto.split("-");
  return `${d ?? ""}/${m ?? ""}/${a ?? ""}`;
}

/** Vigencia en días de Lima, ambos inclusive. */
export function textoVigencia(desde: string | null, hasta: string | null): string {
  if (desde && hasta) return `${dia(desde)} al ${dia(hasta)}`;
  if (desde) return `Desde ${dia(desde)}`;
  if (hasta) return `Hasta ${dia(hasta)}`;
  return "Sin límite";
}

export const tonoEstado: Record<EstadoCupon, string> = {
  activo: "bg-success text-success-foreground",
  por_aprobar: "border border-amber-300 bg-amber-50 text-amber-900",
  desactivado: "bg-muted text-muted-foreground",
};

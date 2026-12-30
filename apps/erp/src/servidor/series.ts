import { z } from "zod";
import { texto } from "@/servidor/acciones";

// Las series escaneadas llegan como JSON en un campo oculto (componentes/campo-series.tsx). Si no
// se pueden leer, vacío: `core` avisa con SERIES_INCOMPLETAS cuando faltan.

const porSku = z.record(z.uuid(), z.array(z.string().max(60)).max(9999));
const lista = z.array(z.string().max(60)).max(9999);

/** `{ [skuId]: ["S1", …] }` del campo `campo`. */
export function seriesPorSku(f: FormData, campo = "series"): Record<string, string[]> {
  try {
    return porSku.parse(JSON.parse(texto(f, campo) ?? "{}"));
  } catch {
    return {};
  }
}

/** `["S1", …]` del campo `campo`. */
export function listaDeSeries(f: FormData, campo: string): string[] {
  try {
    return lista.parse(JSON.parse(texto(f, campo) ?? "[]"));
  } catch {
    return [];
  }
}

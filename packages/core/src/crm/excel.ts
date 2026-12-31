// Excel del resumen por segmento (crm.md, sección 6): los mismos números que la pantalla y
// sin datos personales (ni nombres ni teléfonos).
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import type { SegmentoFicha } from "./reglas";
import type { ResumenSegmentos } from "./servicio-crm";

export const NOMBRE_SEGMENTO_CRM: Record<SegmentoFicha, string> = {
  en_riesgo: "En riesgo",
  dormido: "Dormido",
  nuevo: "Nuevo",
  frecuente: "Frecuente",
  ocasional: "Ocasional",
  sin_compras: "Sin compras",
};

export const ORDEN_SEGMENTOS: readonly SegmentoFicha[] = [
  "en_riesgo",
  "dormido",
  "nuevo",
  "frecuente",
  "ocasional",
  "sin_compras",
];

const NOMBRE_CANAL: Record<string, string> = {
  tienda: "Tienda",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  telefono: "Teléfono",
  web: "Web",
};

export function hojasResumenSegmentos(r: ResumenSegmentos, corte: Date): HojaReporte[] {
  const columnas = ORDEN_SEGMENTOS.map((s) => NOMBRE_SEGMENTO_CRM[s]);
  const fila = (nombre: string, por: Record<SegmentoFicha, number>): CeldaReporte[] => [
    nombre,
    ...ORDEN_SEGMENTOS.map((s) => por[s]),
  ];
  return [
    {
      nombre: "Segmentos",
      filas: [
        [{ fecha: corte }],
        ["Segmento", "Clientes", "Comprado en 12 meses (con IGV)"],
        ...ORDEN_SEGMENTOS.map((s) => [
          NOMBRE_SEGMENTO_CRM[s],
          r.porSegmento[s].clientes,
          { soles: r.porSegmento[s].compradoUltimoAnio },
        ]),
        ["Total", r.total, null],
      ],
    },
    {
      nombre: "Por tienda",
      filas: [
        ["Tienda principal", ...columnas],
        ...r.porLocal.map((l) => fila(l.nombre, l.porSegmento)),
      ],
    },
    {
      nombre: "Por canal",
      filas: [
        ["Canal principal", ...columnas],
        ...r.porCanal.map((c) => fila(NOMBRE_CANAL[c.canal] ?? c.canal, c.porSegmento)),
      ],
    },
  ];
}

/** «1,5 %» a partir de «1.5»; con `decimales`, fijo («99,99 %»). */
export function textoPorcentaje(valor: string, decimales?: number): string {
  const n = Number(valor);
  const t =
    decimales === undefined
      ? n.toLocaleString("es-PE", { maximumFractionDigits: 4 })
      : n.toLocaleString("es-PE", {
          minimumFractionDigits: decimales,
          maximumFractionDigits: decimales,
        });
  return `${t} %`;
}

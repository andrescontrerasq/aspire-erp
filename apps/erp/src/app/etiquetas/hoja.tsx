import type { Etiqueta, TamanoEtiqueta } from "@aspire/core";
import { headers } from "next/headers";
import { svgCodigoBarras } from "@/servidor/codigo-barras";

/**
 * Estilos de impresión: una página por etiqueta, del tamaño exacto del rollo y sin márgenes.
 * El tamaño viene de Empresa, por eso va en un <style> con el nonce de la CSP.
 */
function estilos({ anchoMm, altoMm }: TamanoEtiqueta): string {
  const dosLineas = altoMm >= 25;
  return `
@page { size: ${String(anchoMm)}mm ${String(altoMm)}mm; margin: 0; }
.etiqueta {
  width: ${String(anchoMm)}mm; height: ${String(altoMm)}mm; box-sizing: border-box;
  padding: 1.2mm 1.6mm; overflow: hidden; display: flex; flex-direction: column;
  background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; line-height: 1.1;
  break-after: page; page-break-after: always;
}
.etiqueta:last-child { break-after: auto; page-break-after: auto; }
.etiqueta .nombre { font-size: 7pt; font-weight: 700; }
.etiqueta .fila { display: flex; justify-content: space-between; align-items: baseline; gap: 1mm; }
.etiqueta .detalle { font-size: 7pt; white-space: nowrap; overflow: hidden; }
.etiqueta .precio { font-size: ${dosLineas ? "11pt" : "9pt"}; font-weight: 700; white-space: nowrap; }
.etiqueta .codigo { flex: 1; min-height: 0; margin-top: 0.6mm; display: flex; justify-content: center; }
.etiqueta .codigo svg { width: 100%; height: 100%; }
.etiqueta.marco { outline: 0.3mm solid #000; outline-offset: -0.6mm; }
@media screen {
  .hoja { display: flex; flex-wrap: wrap; gap: 4mm; padding: 6mm; }
  .etiqueta { box-shadow: 0 0 0 1px #9ca3af; }
}
@media print {
  .no-imprimir { display: none !important; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .hoja { display: block; }
}
`;
}

export async function HojaEtiquetas({
  etiquetas,
  tamano,
  marco = false,
}: {
  etiquetas: Etiqueta[];
  tamano: TamanoEtiqueta;
  marco?: boolean;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // El mismo SKU se repite en sus copias: el SVG se arma una vez por código.
  const svgs = new Map<string, string>();
  for (const e of etiquetas) {
    if (!svgs.has(e.codigoBarras)) {
      svgs.set(e.codigoBarras, svgCodigoBarras(e.codigoBarras, e.simbologia));
    }
  }

  return (
    <>
      <style nonce={nonce}>{estilos(tamano)}</style>
      <div className="hoja">
        {etiquetas.map((e, i) => (
          <div
            key={`${e.skuId}-${String(i)}`}
            className={marco ? "etiqueta marco" : "etiqueta"}
            data-testid={`etiqueta-${e.codigoSku}`}
          >
            {e.nombre.map((linea, j) => (
              <div key={j} className="nombre">
                {linea}
              </div>
            ))}
            <div className="fila">
              <span className="detalle">{e.detalle}</span>
              <span className="precio">{e.precio}</span>
            </div>
            <div
              className="codigo"
              // SVG generado en el servidor por bwip-js a partir del código de la base.
              dangerouslySetInnerHTML={{ __html: svgs.get(e.codigoBarras) ?? "" }}
            />
          </div>
        ))}
      </div>
    </>
  );
}

import { anchoFila, distribuirEnFilas, type Etiqueta, type FormatoEtiqueta } from "@aspire/core";
import { headers } from "next/headers";
import { svgCodigoBarras } from "@/servidor/codigo-barras";

/**
 * Estilos de impresión: una página por **fila del rollo**, de su tamaño exacto y sin márgenes
 * de página; dentro, las etiquetas van en columnas con el margen y la separación de Empresa.
 * El formato viene de la base, por eso va en un <style> con el nonce de la CSP.
 */
function estilos(f: FormatoEtiqueta): string {
  const mm = (x: number) => `${String(x)}mm`;
  const dosLineas = f.altoMm >= 25;
  return `
@page { size: ${mm(anchoFila(f))} ${mm(f.altoMm)}; margin: 0; }
.fila-rollo {
  width: ${mm(anchoFila(f))}; height: ${mm(f.altoMm)}; box-sizing: border-box;
  padding-left: ${mm(f.margenMm)}; display: flex; gap: ${mm(f.separacionMm)};
  break-after: page; page-break-after: always; overflow: hidden;
}
.fila-rollo:last-child { break-after: auto; page-break-after: auto; }
.etiqueta {
  width: ${mm(f.anchoMm)}; height: ${mm(f.altoMm)}; flex: none; box-sizing: border-box;
  padding: 1.2mm 1.6mm; overflow: hidden; display: flex; flex-direction: column;
  background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; line-height: 1.1;
}
.etiqueta.vacia { visibility: hidden; }
.etiqueta .nombre { font-size: 7pt; font-weight: 700; }
.etiqueta .fila { display: flex; justify-content: space-between; align-items: baseline; gap: 1mm; }
.etiqueta .detalle { font-size: 7pt; white-space: nowrap; overflow: hidden; }
.etiqueta .precio { font-size: ${dosLineas ? "11pt" : "9pt"}; font-weight: 700; white-space: nowrap; }
.etiqueta .codigo { flex: 1; min-height: 0; margin-top: 0.6mm; display: flex; justify-content: center; }
.etiqueta .codigo svg { width: 100%; height: 100%; }
.etiqueta.marco { outline: 0.3mm solid #000; outline-offset: -0.6mm; }
@media screen {
  .hoja { display: flex; flex-direction: column; gap: 4mm; padding: 6mm; }
  .fila-rollo { background: #e5e7eb; }
  .etiqueta { box-shadow: 0 0 0 1px #9ca3af; }
}
@media print {
  .no-imprimir { display: none !important; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .hoja { display: block; }
}
`;
}

function VistaEtiqueta({ e, svg, marco }: { e: Etiqueta; svg: string; marco: boolean }) {
  return (
    <div className={marco ? "etiqueta marco" : "etiqueta"} data-testid={`etiqueta-${e.codigoSku}`}>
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
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}

export async function HojaEtiquetas({
  etiquetas,
  formato,
  marco = false,
}: {
  etiquetas: Etiqueta[];
  formato: FormatoEtiqueta;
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
  const filas = distribuirEnFilas(etiquetas, formato.columnas);

  return (
    <>
      <style nonce={nonce}>{estilos(formato)}</style>
      <div className="hoja">
        {filas.map((fila, i) => (
          <div key={i} className="fila-rollo" data-testid="fila-rollo">
            {fila.map((e, j) =>
              e ? (
                <VistaEtiqueta key={j} e={e} svg={svgs.get(e.codigoBarras) ?? ""} marco={marco} />
              ) : (
                <div key={j} className="etiqueta vacia" aria-hidden />
              ),
            )}
          </div>
        ))}
      </div>
    </>
  );
}

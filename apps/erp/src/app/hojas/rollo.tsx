// Estilos de las hojas de la ticketera de 80 mm: el ticket y la nota de crédito (pos.md, secciones
// 6 y 9) y el reporte de cierre (sección 10).

/**
 * Rollo de 80 mm: unos 72 mm imprimibles, página del alto del contenido y sin márgenes.
 * Estático, pero va en un <style> con el nonce de la CSP porque `@page` no sale de Tailwind.
 */
export const ESTILOS_ROLLO = `
@page { size: 80mm auto; margin: 0; }
.ticket {
  width: 72mm; margin: 0 auto; padding: 3mm 0 6mm; box-sizing: border-box;
  background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif;
  font-size: 8.5pt; line-height: 1.25;
}
.ticket .centro { text-align: center; }
.ticket .fuerte { font-weight: 700; }
.ticket .grande { font-size: 11pt; font-weight: 700; }
.ticket .separador { border-top: 1px dashed #000; margin: 2mm 0; }
.ticket .fila { display: flex; justify-content: space-between; gap: 2mm; }
.ticket .fila > :last-child { text-align: right; white-space: nowrap; }
.ticket .marca { border: 1.5px solid #000; padding: 1mm; margin: 2mm 0; text-align: center; font-weight: 700; }
.ticket .politica { font-size: 7pt; }
.ticket .politica li { margin-bottom: 0.8mm; }
.ticket .codigo { width: 52mm; margin: 2mm auto 1mm; }
.ticket .codigo svg { display: block; width: 100%; height: auto; }
.ticket .marca .detalle { font-weight: 400; }
.ticket .qr { width: 25mm; margin: 2mm auto 1mm; }
.ticket .qr svg { display: block; width: 100%; height: auto; }
.ticket .hash { text-align: center; word-break: break-all; }
.ticket .firma { margin-top: 10mm; }
@media screen {
  .ticket { box-shadow: 0 0 0 1px #d1d5db; padding: 4mm; width: 80mm; }
}
@media print {
  .no-imprimir { display: none !important; }
  html, body { margin: 0; padding: 0; background: #fff; }
}
`;

/** Tipo de documento de identidad (catálogo SUNAT 06) como se imprime. */
export const NOMBRE_DOCUMENTO: Record<string, string> = {
  "1": "DNI",
  "4": "Carné de extranjería",
  "6": "RUC",
  "7": "Pasaporte",
};

/** Una fila «texto … monto» del rollo. */
export function Fila({
  izquierda,
  derecha,
  testId,
}: {
  izquierda: string;
  derecha: string;
  testId?: string;
}) {
  return (
    <div className="fila" data-testid={testId}>
      <span>{izquierda}</span>
      <span>{derecha}</span>
    </div>
  );
}

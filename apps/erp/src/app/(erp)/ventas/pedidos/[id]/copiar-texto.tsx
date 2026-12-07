"use client";

import { Button } from "@aspire/ui/button";
import { useState } from "react";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

/** El mensaje de pago listo para pegar en el chat, con un botón que lo copia. */
export function CopiarTexto({ texto }: { texto: string }) {
  const lista = usePaginaLista();
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="space-y-3">
      <pre
        className="rounded-xl border bg-muted/40 p-3 text-sm whitespace-pre-wrap"
        data-testid="texto-pago"
      >
        {texto}
      </pre>
      <Button
        type="button"
        variant="outline"
        disabled={!lista}
        data-testid="copiar-texto-pago"
        onClick={() => {
          void navigator.clipboard.writeText(texto).then(() => {
            setCopiado(true);
            setTimeout(() => {
              setCopiado(false);
            }, 2000);
          });
        }}
      >
        {copiado ? "Copiado" : "Copiar mensaje"}
      </Button>
    </div>
  );
}

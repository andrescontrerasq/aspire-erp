"use client";

import { Button } from "@aspire/ui/button";

export function BotonImprimir({ texto = "Imprimir" }: { texto?: string }) {
  return (
    <Button type="button" onClick={() => window.print()}>
      {texto}
    </Button>
  );
}

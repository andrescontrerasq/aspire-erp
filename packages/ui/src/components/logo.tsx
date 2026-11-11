import type { CSSProperties } from "react";
import isotipo from "../../assets/isotipo-negro.png";
import logoCompleto from "../../assets/logo-negro.png";
import { cn } from "../lib/utils";

/**
 * Logo de Aspire. La forma sale del PNG oficial y el color lo pone CSS (máscara),
 * así se usa solo con los tonos que permite el manual de marca (docs/marca/marca.md).
 * Nunca se deforma: el ancho sale de la altura y de la proporción original.
 */
const imagenes = { completo: logoCompleto, isotipo } as const;

const tonos = {
  azul: "bg-aspire-azul",
  verde: "bg-aspire-verde",
  blanco: "bg-white",
  negro: "bg-black",
} as const;

export interface LogoProps {
  variante?: keyof typeof imagenes;
  tono?: keyof typeof tonos;
  /** Usar una clase de altura (h-8, h-10…); el ancho se calcula solo. */
  className?: string;
}

export function Logo({ variante = "completo", tono = "azul", className }: LogoProps) {
  const imagen = imagenes[variante];
  const mascara = `url(${imagen.src})`;
  const estilo: CSSProperties = {
    aspectRatio: `${imagen.width} / ${imagen.height}`,
    maskImage: mascara,
    WebkitMaskImage: mascara,
    maskSize: "contain",
    WebkitMaskSize: "contain",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
  };

  return (
    <span
      role="img"
      aria-label="Aspire"
      data-slot="logo"
      className={cn("inline-block h-8 shrink-0", tonos[tono], className)}
      style={estilo}
    />
  );
}

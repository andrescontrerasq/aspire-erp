import { Label } from "@aspire/ui/label";
import { cn } from "@aspire/ui/utils";
import type { ComponentProps, ReactNode } from "react";

/** Etiqueta + control + ayuda opcional. */
export function Campo({
  id,
  etiqueta,
  ayuda,
  children,
}: {
  id: string;
  etiqueta: string;
  ayuda?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="block">
        {etiqueta}
      </Label>
      {children}
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

/** `<select>` nativo con el estilo de Input. */
export function Selector({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    />
  );
}

export function Tarjeta({
  titulo,
  children,
  className,
}: {
  titulo?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-6", className)}>
      {titulo && <h2 className="mb-4 font-display text-lg font-bold text-aspire-azul">{titulo}</h2>}
      {children}
    </section>
  );
}

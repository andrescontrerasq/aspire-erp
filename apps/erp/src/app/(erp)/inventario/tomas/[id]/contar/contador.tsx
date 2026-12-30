"use client";

import { MAX_CANTIDAD_LECTURA } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import { EscanerCamara } from "@/componentes/escaner-camara";
import { useRef, useState, useTransition } from "react";
import {
  accionBorrarUltima,
  accionMarcarZona,
  accionRegistrarLectura,
  type ResultadoLectura,
} from "../../acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

/** Pitido corto: agudo si la lectura entró, grave si no. Sin archivos ni librerías. */
function pitar(ok: boolean) {
  try {
    const contexto = new AudioContext();
    const oscilador = contexto.createOscillator();
    const volumen = contexto.createGain();
    oscilador.frequency.value = ok ? 1200 : 300;
    volumen.gain.value = 0.15;
    oscilador.connect(volumen).connect(contexto.destination);
    oscilador.start();
    oscilador.stop(contexto.currentTime + (ok ? 0.08 : 0.35));
    oscilador.onended = () => void contexto.close();
  } catch {
    // Sin audio (permisos del navegador): el mensaje en pantalla basta.
  }
}

export function Contador({
  tomaId,
  zonaId,
  ronda,
  contado,
  ultima,
}: {
  tomaId: string;
  zonaId: string | null;
  ronda: "conteo" | "recuento";
  contado: { skuId: string; codigoSku: string; producto: string; cantidad: number }[];
  ultima: { codigoSku: string; producto: string; cantidad: number } | null;
}) {
  const lista = usePaginaLista();
  const router = useRouter();
  const [codigo, setCodigo] = useState("");
  const [cantidad, setCantidad] = useState("1");
  /** Producto con serie elegido: cada lectura siguiente es una de sus series y cuenta 1. */
  const [conSerie, setConSerie] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoLectura | null>(null);
  const [enviando, empezar] = useTransition();
  const campo = useRef<HTMLInputElement>(null);
  const unidades = contado.reduce((t, c) => t + c.cantidad, 0);

  /** Suma una lectura. Desde la cámara no se enfoca el campo (abriría el teclado del celular). */
  function leer(texto: string, desdeCamara = false) {
    const limpio = texto.trim();
    if (limpio === "") return;
    const n = conSerie ? 1 : Number(cantidad);
    empezar(async () => {
      const r = await accionRegistrarLectura(
        conSerie
          ? { tomaId, zonaId, codigo: conSerie, cantidad: 1, serie: limpio }
          : { tomaId, zonaId, codigo: limpio, cantidad: n },
      );
      setResultado(r);
      if (r.pideSerie) setConSerie(limpio);
      pitar(r.ok || r.pideSerie === true);
      if (!desdeCamara) setCodigo("");
      // Después de una cantidad escrita a mano se vuelve a 1 (lo normal es escanear de a uno).
      setCantidad("1");
      router.refresh();
      if (!desdeCamara) campo.current?.focus();
    });
  }

  return (
    <div className="space-y-4">
      <form
        className="space-y-3 rounded-xl border bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault();
          leer(codigo);
        }}
        aria-label="Escanear"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{conSerie ? `Serie de ${conSerie}` : "Código"}</span>
          <Input
            ref={campo}
            value={codigo}
            onChange={(e) => setCodigo(e.currentTarget.value)}
            placeholder={conSerie ? "Escanea la serie de la unidad" : "Escanea o escribe el código"}
            autoFocus
            autoComplete="off"
            enterKeyHint="send"
            className="h-14 text-lg"
          />
        </label>
        <div className="flex items-end gap-3">
          {conSerie ? (
            <Button
              type="button"
              variant="outline"
              className="h-12"
              onClick={() => {
                setConSerie(null);
                setResultado(null);
                campo.current?.focus();
              }}
            >
              Otro producto
            </Button>
          ) : (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Cantidad</span>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_CANTIDAD_LECTURA}
                value={cantidad}
                onChange={(e) => setCantidad(e.currentTarget.value)}
                className="h-12 w-24 text-lg"
              />
            </label>
          )}
          <Button type="submit" className="h-12 flex-1 text-base" disabled={!lista || enviando}>
            {enviando ? "Sumando…" : "Sumar"}
          </Button>
        </div>
      </form>

      <EscanerCamara alLeer={(c) => leer(c, true)} />

      {resultado && (
        <p
          role={resultado.ok || resultado.pideSerie ? "status" : "alert"}
          data-testid={
            resultado.ok ? "lectura-ok" : resultado.pideSerie ? "lectura-serie" : "lectura-error"
          }
          className={cn(
            "rounded-xl px-4 py-3 text-base font-semibold",
            resultado.ok
              ? "bg-success text-success-foreground"
              : resultado.pideSerie
                ? "bg-muted text-foreground"
                : "bg-destructive text-destructive-foreground",
          )}
        >
          {resultado.mensaje}
        </p>
      )}

      <section className="rounded-xl border bg-card p-4" aria-labelledby="titulo-contado">
        <h2 id="titulo-contado" className="mb-2 flex justify-between font-semibold">
          <span>{ronda === "recuento" ? "Recontado por ti y otros" : "Contado en la zona"}</span>
          <span className="tabular-nums" data-testid="total-contado">
            {unidades === 1 ? "1 unidad" : `${String(unidades)} unidades`}
          </span>
        </h2>
        <ul className="divide-y text-sm">
          {contado.map((c) => (
            <li
              key={c.skuId}
              className="flex justify-between gap-3 py-2"
              data-testid={`contado-${c.codigoSku}`}
            >
              <span>
                <span className="font-medium">{c.codigoSku}</span>{" "}
                <span className="text-muted-foreground">{c.producto}</span>
              </span>
              <span className="font-semibold tabular-nums">{c.cantidad}</span>
            </li>
          ))}
          {contado.length === 0 && (
            <li className="py-4 text-center text-muted-foreground">Todavía no hay lecturas.</li>
          )}
        </ul>
      </section>

      <div className="flex flex-wrap gap-3">
        {ultima && (
          <Button
            type="button"
            variant="outline"
            disabled={enviando}
            onClick={() =>
              empezar(async () => {
                const r = await accionBorrarUltima({ tomaId, zonaId });
                setResultado(r);
                router.refresh();
              })
            }
          >
            Borrar mi última ({ultima.codigoSku} · {ultima.cantidad})
          </Button>
        )}
        {ronda === "conteo" && zonaId && (
          <Button
            type="button"
            variant="outline"
            disabled={enviando}
            onClick={() => {
              if (!window.confirm("¿Terminaste de contar esta zona? Ya no se podrá sumar.")) return;
              empezar(async () => {
                const r = await accionMarcarZona(tomaId, zonaId);
                if (r.error) setResultado({ ok: false, mensaje: r.error });
                router.push(`/inventario/tomas/${tomaId}`);
              });
            }}
          >
            Terminé esta zona
          </Button>
        )}
      </div>
    </div>
  );
}

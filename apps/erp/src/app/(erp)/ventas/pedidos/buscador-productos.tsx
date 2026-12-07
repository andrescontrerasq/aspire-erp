"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState, useTransition } from "react";
import { EscanerCamara } from "@/componentes/escaner-camara";
import type { SkuDePedido } from "./acciones";

export function descripcionDeSku(e: SkuDePedido): string {
  return [e.producto, e.talla, e.color].filter((x): x is string => Boolean(x)).join(" · ");
}

/** Pitido corto: agudo si entró, grave si no. */
function pitar(ok: boolean) {
  try {
    const contexto = new AudioContext();
    const oscilador = contexto.createOscillator();
    oscilador.frequency.value = ok ? 1200 : 300;
    oscilador.connect(contexto.destination);
    oscilador.start();
    oscilador.stop(contexto.currentTime + (ok ? 0.08 : 0.3));
    oscilador.onended = () => void contexto.close();
  } catch {
    // Sin audio: el mensaje en pantalla basta.
  }
}

/**
 * Busca productos por nombre o código, o escanea (lector o cámara). Un código de barras que da un
 * solo SKU se agrega directo; si no, se elige de la lista. `buscar` es la Server Action de la
 * pantalla, que verifica su propio permiso.
 */
export function BuscadorProductos({
  buscar: buscarEnServidor,
  alAgregar,
}: {
  buscar: (texto: string) => Promise<SkuDePedido[]>;
  alAgregar: (sku: SkuDePedido) => void;
}) {
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<SkuDePedido[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [buscando, empezar] = useTransition();

  function buscar(valor: string, desdeCamara = false) {
    const t = valor.trim();
    if (t === "") return;
    empezar(async () => {
      const encontrados = await buscarEnServidor(t);
      const [unico] = encontrados;
      if ((desdeCamara || /^\d{8,14}$/.test(t)) && encontrados.length === 1 && unico) {
        alAgregar(unico);
        pitar(true);
        setAviso(`${unico.codigoSku} +1`);
        setTexto("");
        setResultados(null);
        return;
      }
      if (desdeCamara) {
        pitar(false);
        setAviso(`El código ${t} no es de ningún producto.`);
        return;
      }
      setAviso(null);
      setResultados(encontrados);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex max-w-xl flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-semibold">Agregar producto</span>
          <Input
            value={texto}
            onChange={(e) => {
              setTexto(e.currentTarget.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                buscar(texto);
              }
            }}
            placeholder="Escanea o escribe nombre o código"
            autoComplete="off"
            data-testid="buscar-producto"
          />
        </label>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            buscar(texto);
          }}
          disabled={buscando}
        >
          {buscando ? "Buscando…" : "Buscar"}
        </Button>
      </div>
      <EscanerCamara
        alLeer={(codigo) => {
          buscar(codigo, true);
        }}
      />
      {aviso && (
        <p className="text-sm font-semibold" role="status" data-testid="aviso-escaneo">
          {aviso}
        </p>
      )}
      {resultados && (
        <div data-testid="resultados-productos">
          {resultados.length === 0 ? (
            <p className="text-sm text-muted-foreground">No se encontró ningún producto activo.</p>
          ) : (
            <ul className="divide-y text-sm">
              {resultados.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <span className="font-medium">{r.codigoSku}</span>{" "}
                    <span className="text-muted-foreground">{descripcionDeSku(r)}</span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      alAgregar(r);
                      setResultados(null);
                      setTexto("");
                    }}
                    aria-label={`Agregar ${r.codigoSku}`}
                  >
                    Agregar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

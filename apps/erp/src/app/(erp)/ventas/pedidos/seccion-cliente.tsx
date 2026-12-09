"use client";

import {
  problemaDocumento,
  tipoDocumentoProbable,
  TIPOS_DOCUMENTO_CLIENTE,
  type TipoDocumentoCliente,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState, useTransition } from "react";
import { Selector } from "@/componentes/campos";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import {
  accionBuscarClientePedido,
  accionBuscarClientePedidoPorTexto,
  accionRegistrarClientePedido,
} from "./acciones";

/** Lo que el formulario guarda de la cliente elegida. */
export interface ClienteDelPedido {
  id: string;
  tipoDocumento: string | null;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
  telefono: string | null;
}

/**
 * Elige a la cliente por su documento exacto (DNI, RUC, carné o pasaporte). Si no existe, la
 * registra ahí mismo con lo mínimo (Ley 29733); la ficha completa es del módulo de clientes.
 */
export function SeccionCliente({
  cliente,
  alElegir,
}: {
  cliente: ClienteDelPedido | null;
  alElegir: (c: ClienteDelPedido | null) => void;
}) {
  const [numero, setNumero] = useState("");
  const [encontrados, setEncontrados] = useState<ClienteDelPedido[] | null>(null);
  const [buscando, buscar] = useTransition();
  const [registrando, registrar] = useTransition();
  const [aviso, setAviso] = useState<string | null>(null);
  // Búsqueda por nombre o teléfono, cuando no se sabe el documento.
  const [texto, setTexto] = useState("");
  const [porTexto, setPorTexto] = useState<ClienteDelPedido[] | null>(null);
  const [errorTexto, setErrorTexto] = useState<string | null>(null);
  const [buscandoTexto, buscarTexto] = useTransition();

  // Registro de una cliente nueva.
  const [tipo, setTipo] = useState<TipoDocumentoCliente>("1");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [direccion, setDireccion] = useState("");

  function buscarCliente() {
    const n = numero.trim();
    if (n === "") return;
    setAviso(null);
    buscar(async () => {
      const lista = await accionBuscarClientePedido(n);
      setEncontrados(lista);
      const probable = tipoDocumentoProbable(n);
      if (probable) setTipo(probable);
    });
  }

  function buscarPorTexto() {
    if (texto.trim() === "") return;
    setErrorTexto(null);
    buscarTexto(async () => {
      const r = await accionBuscarClientePedidoPorTexto(texto);
      setPorTexto(r.error ? null : r.clientes);
      setErrorTexto(r.error ?? null);
    });
  }

  function registrarCliente() {
    const problema = problemaDocumento(tipo, numero);
    if (problema) {
      setAviso(problema);
      return;
    }
    setAviso(null);
    registrar(async () => {
      const r = await accionRegistrarClientePedido({
        tipoDocumento: tipo,
        numeroDocumento: numero,
        nombre,
        telefono,
        direccion,
        email: null,
        aceptaMarketing: false,
      });
      if (r.error || !r.cliente) {
        setAviso(r.error ?? "No se pudo registrar a la cliente.");
        return;
      }
      alElegir(r.cliente);
      setEncontrados(null);
      setNumero("");
      setNombre("");
      setTelefono("");
      setDireccion("");
    });
  }

  if (cliente) {
    return (
      <div
        className="flex flex-wrap items-center justify-between gap-3"
        data-testid="cliente-elegida"
      >
        <p className="text-sm">
          <span className="font-semibold">{cliente.nombre}</span>{" "}
          <span className="text-muted-foreground">
            {cliente.tipoDocumento
              ? `${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[cliente.tipoDocumento as keyof typeof NOMBRE_TIPO_DOCUMENTO_IDENTIDAD]} `
              : ""}
            {cliente.numeroDocumento}
          </span>
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            alElegir(null);
          }}
        >
          Cambiar
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex max-w-xl flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-semibold">Documento de la cliente</span>
          <Input
            value={numero}
            onChange={(e) => {
              setNumero(e.currentTarget.value);
              setEncontrados(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                buscarCliente();
              }
            }}
            inputMode="numeric"
            maxLength={15}
            placeholder="DNI, RUC, carné o pasaporte"
            autoComplete="off"
            data-testid="buscar-documento"
          />
        </label>
        <Button type="button" variant="outline" onClick={buscarCliente} disabled={buscando}>
          {buscando ? "Buscando…" : "Buscar"}
        </Button>
      </div>

      <div className="flex max-w-xl flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-semibold">O busca por nombre o teléfono</span>
          <Input
            value={texto}
            onChange={(e) => {
              setTexto(e.currentTarget.value);
              setPorTexto(null);
              setErrorTexto(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                buscarPorTexto();
              }
            }}
            maxLength={60}
            placeholder="Desde 3 letras o 6 dígitos"
            autoComplete="off"
            data-testid="buscar-texto"
          />
        </label>
        <Button type="button" variant="outline" onClick={buscarPorTexto} disabled={buscandoTexto}>
          {buscandoTexto ? "Buscando…" : "Buscar"}
        </Button>
      </div>
      {errorTexto && (
        <p
          className="text-sm font-semibold text-destructive"
          role="alert"
          data-testid="aviso-texto"
        >
          {errorTexto}
        </p>
      )}
      {porTexto && porTexto.length > 0 && (
        <ul className="divide-y text-sm" data-testid="clientes-por-texto">
          {porTexto.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <span className="font-medium">{c.nombre}</span>{" "}
                <span className="text-muted-foreground">
                  {c.numeroDocumento}
                  {c.telefono ? ` · ${c.telefono}` : ""}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  alElegir(c);
                  setPorTexto(null);
                  setTexto("");
                }}
              >
                Elegir
              </Button>
            </li>
          ))}
        </ul>
      )}
      {porTexto && porTexto.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="sin-clientes-por-texto">
          No hay clientes con eso. Si es nueva, búscala por su documento para registrarla.
        </p>
      )}

      {encontrados && encontrados.length > 0 && (
        <ul className="divide-y text-sm" data-testid="clientes-encontradas">
          {encontrados.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <span className="font-medium">{c.nombre}</span>{" "}
                <span className="text-muted-foreground">{c.numeroDocumento}</span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  alElegir(c);
                }}
              >
                Elegir
              </Button>
            </li>
          ))}
        </ul>
      )}

      {encontrados && encontrados.length === 0 && (
        <div className="space-y-3 rounded-xl border p-3" data-testid="registrar-cliente">
          <p className="text-sm font-semibold">No hay una cliente con ese documento: regístrala.</p>
          <div className="grid max-w-xl gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Tipo de documento</span>
              <Selector
                value={tipo}
                onChange={(e) => {
                  setTipo(e.currentTarget.value as TipoDocumentoCliente);
                }}
                aria-label="Tipo de documento"
              >
                {TIPOS_DOCUMENTO_CLIENTE.map((t) => (
                  <option key={t} value={t}>
                    {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[t]}
                  </option>
                ))}
              </Selector>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Nombre o razón social</span>
              <Input
                value={nombre}
                onChange={(e) => {
                  setNombre(e.currentTarget.value);
                }}
                maxLength={200}
                data-testid="cliente-nombre"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Teléfono</span>
              <Input
                value={telefono}
                onChange={(e) => {
                  setTelefono(e.currentTarget.value);
                }}
                inputMode="tel"
                maxLength={30}
                data-testid="cliente-telefono"
              />
            </label>
            {tipo === "6" && (
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Dirección fiscal</span>
                <Input
                  value={direccion}
                  onChange={(e) => {
                    setDireccion(e.currentTarget.value);
                  }}
                  maxLength={300}
                />
              </label>
            )}
          </div>
          <Button type="button" onClick={registrarCliente} disabled={registrando}>
            {registrando ? "Registrando…" : "Registrar y elegir"}
          </Button>
        </div>
      )}

      {aviso && (
        <p
          className="text-sm font-semibold text-destructive"
          role="alert"
          data-testid="aviso-cliente"
        >
          {aviso}
        </p>
      )}
    </div>
  );
}

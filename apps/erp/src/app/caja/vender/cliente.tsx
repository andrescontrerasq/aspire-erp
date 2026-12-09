"use client";

import type { ClienteEnCaja } from "@aspire/core";
import {
  esquemaClienteRapido,
  tipoDocumentoProbable,
  type TipoDocumentoCliente,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useId, useState, type FormEvent } from "react";
import { Selector } from "@/componentes/campos";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { accionBuscarClientes, accionRegistrarCliente } from "./acciones";
import type { Revisar } from "./descuento";
import { Dialogo } from "./dialogo";

/** En el orden en que se ven en la caja. */
const TIPOS: readonly TipoDocumentoCliente[] = ["1", "6", "4", "7"];

type Fase =
  | { tipo: "buscar" }
  | { tipo: "encontrados"; numero: string; clientes: ClienteEnCaja[] }
  | { tipo: "registrar"; numero: string };

/** Documento y número como se leen en la caja: «DNI 45678912». */
export function documentoDe(c: Pick<ClienteEnCaja, "tipoDocumento" | "numeroDocumento">): string {
  return `${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[c.tipoDocumento]} ${c.numeroDocumento}`;
}

/**
 * Cliente de la venta (F2, sección 5): se busca por el número de documento exacto; si no está,
 * registro rápido en el mismo diálogo. Un cliente que ya existe no se edita aquí (punto 38).
 */
export function DialogoCliente({
  actual,
  motivo,
  revisar,
  onElegir,
  onCerrar,
}: {
  actual: ClienteEnCaja | null;
  /** Por qué se abrió (boleta desde S/ 700, factura sin RUC…), si fue la caja la que lo abrió. */
  motivo: string | null;
  revisar: Revisar;
  /** `null` = VARIOS. */
  onElegir: (c: ClienteEnCaja | null) => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const [numero, setNumero] = useState("");
  const [fase, setFase] = useState<Fase>({ tipo: "buscar" });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function buscar(e: FormEvent) {
    e.preventDefault();
    const n = numero.trim().toUpperCase();
    if (n === "" || ocupado) return;
    setOcupado(true);
    setError(null);
    const r = await accionBuscarClientes(n);
    setOcupado(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setError(r.error);
      return;
    }
    setFase(
      r.datos.length === 0
        ? { tipo: "registrar", numero: n }
        : { tipo: "encontrados", numero: n, clientes: r.datos },
    );
  }

  return (
    <Dialogo
      titulo="Cliente"
      testId="dialogo-cliente"
      ocupado={ocupado}
      ancho="max-w-xl"
      onCerrar={onCerrar}
    >
      {motivo && (
        <p className="rounded-lg bg-secondary px-3 py-2 text-sm font-semibold" role="status">
          {motivo}
        </p>
      )}
      <form onSubmit={(e) => void buscar(e)} className="space-y-1">
        <label htmlFor={`${base}-numero`} className="block text-sm font-semibold">
          Número de documento
        </label>
        <div className="flex gap-2">
          <Input
            id={`${base}-numero`}
            data-autofocus
            autoComplete="off"
            inputMode="text"
            maxLength={15}
            value={numero}
            onChange={(e) => {
              setNumero(e.target.value);
              if (fase.tipo !== "buscar") setFase({ tipo: "buscar" });
              setError(null);
            }}
            placeholder="DNI, RUC, carné o pasaporte"
            className="h-11 text-lg"
            data-testid="cliente-numero"
          />
          <Button type="submit" className="h-11" disabled={ocupado || numero.trim() === ""}>
            Buscar
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Se busca el número exacto. Si no está registrado, se registra aquí.
        </p>
      </form>

      {error && (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      {fase.tipo === "encontrados" && (
        <ul className="space-y-2" data-testid="clientes-encontrados">
          {fase.clientes.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                // El primero queda listo: Enter lo usa (sin mouse).
                autoFocus={i === 0}
                onClick={() => onElegir(c)}
                className="w-full rounded-lg border px-4 py-3 text-left hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                data-testid="cliente-encontrado"
              >
                <span className="block font-semibold">{c.nombre}</span>
                <span className="block text-sm text-muted-foreground">{documentoDe(c)}</span>
                {c.listaNombre && (
                  <span
                    className="block text-sm font-semibold text-aspire-indigo"
                    data-testid="cliente-encontrado-lista"
                  >
                    Lista de precios: {c.listaNombre}
                  </span>
                )}
                {c.direccion && (
                  <span className="block text-sm text-muted-foreground">{c.direccion}</span>
                )}
                <span className="mt-1 block text-xs font-semibold text-aspire-indigo">
                  Usar este cliente
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {fase.tipo === "registrar" && (
        <RegistroRapido
          key={fase.numero}
          numero={fase.numero}
          revisar={revisar}
          ocupado={ocupado}
          setOcupado={setOcupado}
          onRegistrado={onElegir}
        />
      )}

      <div className="flex flex-wrap justify-end gap-3 border-t pt-4">
        {actual && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onElegir(null)}
            disabled={ocupado}
            data-testid="cliente-varios"
          >
            Quitar cliente (VARIOS)
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onCerrar} disabled={ocupado}>
          Volver al carrito
        </Button>
      </div>
    </Dialogo>
  );
}

type Errores = Partial<
  Record<
    "tipoDocumento" | "numeroDocumento" | "nombre" | "direccion" | "telefono" | "email",
    string
  >
>;

/**
 * Registro rápido (sección 5, Ley 29733): documento y nombre; con RUC, la dirección fiscal.
 * Teléfono, correo y promociones solo si el cliente quiere.
 */
function RegistroRapido({
  numero,
  revisar,
  ocupado,
  setOcupado,
  onRegistrado,
}: {
  numero: string;
  revisar: Revisar;
  ocupado: boolean;
  setOcupado: (v: boolean) => void;
  onRegistrado: (c: ClienteEnCaja) => void;
}) {
  const base = useId();
  const [tipo, setTipo] = useState<TipoDocumentoCliente>(tipoDocumentoProbable(numero) ?? "4");
  const [documento, setDocumento] = useState(numero);
  const [nombre, setNombre] = useState("");
  const [direccion, setDireccion] = useState("");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  const [marketing, setMarketing] = useState(false);
  const [errores, setErrores] = useState<Errores>({});
  const [errorServidor, setErrorServidor] = useState<string | null>(null);
  const conRuc = tipo === "6";

  async function registrar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    const datos = {
      tipoDocumento: tipo,
      numeroDocumento: documento,
      nombre,
      direccion: conRuc ? direccion : null,
      telefono,
      email,
      aceptaMarketing: marketing,
    };
    const leido = esquemaClienteRapido.safeParse(datos);
    if (!leido.success) {
      const nuevos: Errores = {};
      for (const i of leido.error.issues) {
        const campo = i.path[0] as keyof Errores;
        nuevos[campo] ??= i.message;
      }
      setErrores(nuevos);
      return;
    }
    setErrores({});
    setErrorServidor(null);
    setOcupado(true);
    const r = await accionRegistrarCliente(datos);
    setOcupado(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setErrorServidor(r.error);
      return;
    }
    onRegistrado(r.datos);
  }

  const error = (campo: keyof Errores) =>
    errores[campo] && (
      <p className="text-xs font-semibold text-destructive" data-testid={`error-${campo}`}>
        {errores[campo]}
      </p>
    );

  return (
    <form
      onSubmit={(e) => void registrar(e)}
      className="space-y-4 rounded-lg border p-4"
      data-testid="registro-cliente"
    >
      <p className="text-sm font-semibold">No hay un cliente con el número {numero}. Regístralo:</p>
      <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
        <div className="space-y-1">
          <label htmlFor={`${base}-tipo`} className="block text-xs font-semibold">
            Documento
          </label>
          <Selector
            id={`${base}-tipo`}
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoDocumentoCliente)}
            data-testid="registro-tipo"
          >
            {TIPOS.map((t) => (
              <option key={t} value={t}>
                {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[t]}
              </option>
            ))}
          </Selector>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${base}-documento`} className="block text-xs font-semibold">
            Número
          </label>
          <Input
            id={`${base}-documento`}
            autoComplete="off"
            maxLength={15}
            value={documento}
            onChange={(e) => setDocumento(e.target.value)}
          />
          {error("numeroDocumento")}
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${base}-nombre`} className="block text-xs font-semibold">
          {conRuc ? "Razón social" : "Nombre y apellidos"}
        </label>
        <Input
          id={`${base}-nombre`}
          autoFocus
          autoComplete="off"
          maxLength={200}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          data-testid="registro-nombre"
        />
        {error("nombre")}
      </div>
      {conRuc && (
        <div className="space-y-1">
          <label htmlFor={`${base}-direccion`} className="block text-xs font-semibold">
            Dirección fiscal
          </label>
          <Input
            id={`${base}-direccion`}
            autoComplete="off"
            maxLength={300}
            value={direccion}
            onChange={(e) => setDireccion(e.target.value)}
            data-testid="registro-direccion"
          />
          {error("direccion")}
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
          Teléfono, correo y promociones (solo si el cliente quiere)
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${base}-telefono`} className="block text-xs font-semibold">
              Teléfono
            </label>
            <Input
              id={`${base}-telefono`}
              type="tel"
              autoComplete="off"
              maxLength={30}
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
            />
            {error("telefono")}
          </div>
          <div className="space-y-1">
            <label htmlFor={`${base}-email`} className="block text-xs font-semibold">
              Correo
            </label>
            <Input
              id={`${base}-email`}
              type="email"
              autoComplete="off"
              maxLength={200}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {error("email")}
          </div>
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={marketing}
            onChange={(e) => setMarketing(e.target.checked)}
            className="mt-1"
          />
          <span>
            El cliente acepta recibir promociones de la tienda (se guarda la fecha de su
            consentimiento).
          </span>
        </label>
      </details>
      {errorServidor && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive"
          data-testid="registro-error"
        >
          {errorServidor}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={ocupado} data-testid="registrar-cliente">
          {ocupado ? "Registrando…" : "Registrar y usar"}
        </Button>
      </div>
    </form>
  );
}

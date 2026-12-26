"use client";

import { Button } from "@aspire/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { accionEntregarPedido } from "../acciones";
import { pagosParaEnviar, Pagos, resumenPagos, type FilaPago } from "../pagos";

export function Entrega({ pedidoId, saldo }: { pedidoId: string; saldo: string }) {
  const router = useRouter();
  const sinSaldo = saldo === "0.00";
  const [pagos, setPagos] = useState<FilaPago[]>([
    { medio: "efectivo", monto: "", numeroOperacion: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { falta } = resumenPagos(saldo, sinSaldo ? [] : pagos);

  async function entregar() {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    const r = await accionEntregarPedido(pedidoId, sinSaldo ? [] : pagosParaEnviar(pagos));
    setOcupado(false);
    if (!r.ok) {
      if (r.sesionVencida) {
        router.push(`/ingresar?desde=${encodeURIComponent(`/caja/personalizacion/${pedidoId}`)}`);
      } else setError(r.error);
      return;
    }
    // Carga completa: el ticket trae sus estilos con el nonce de la CSP de su propia página.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a propósito.
    window.location.assign(`/hojas/ticket/${r.datos.ventaId}?imprimir=1`);
  }

  return (
    <Tarjeta titulo={sinSaldo ? "Entregar (adelanto del 100 %)" : "Cobrar el saldo"}>
      <div className="space-y-4">
        {!sinSaldo && <Pagos total={saldo} filas={pagos} onCambiar={setPagos} />}
        {error && (
          <p
            className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
            role="alert"
          >
            {error}
          </p>
        )}
        <Button
          type="button"
          disabled={falta !== "0.00" || ocupado}
          onClick={() => void entregar()}
        >
          {sinSaldo ? "Entregar" : `Cobrar ${formatoSoles(saldo)} y entregar`}
        </Button>
      </div>
    </Tarjeta>
  );
}

// Una tienda falsa para las pruebas de integración del publicador (solo pruebas; no se usa en
// producción). Hace lo que la spec le pide a `Aspire-Shop` en `POST /api/eventos`
// (docs/modulos/tienda.md, secciones 4.3 y 4.4): comprueba la firma, valida el lote contra el
// contrato, ignora los `id` ya vistos y las `version` menores o iguales, y contesta un resultado
// por evento. Se levanta en un puerto libre de localhost.
import { solicitudEventos, verificarFirma, type RespuestaEventos } from "@aspire/contratos";
import { createServer, type Server } from "node:http";

type Resultado = RespuestaEventos["resultados"][number];

export interface TiendaFalsa {
  /** `http://localhost:<puerto>/api/eventos`. */
  url: string;
  /** Los secretos con que acepta firmas (el actual y, durante una rotación, el anterior). */
  secretos: string[];
  /** Responde con este estado a todo, sin mirar el lote (`null`: contesta normal). */
  forzarEstado: number | null;
  /** Motivo por el que rechaza un evento (`null`: lo acepta). */
  rechazar: (evento: { tipo: string; entidad_id: string }) => string | null;
  /** Lo que la tienda guardó: `tipo:entidad_id` → última version y datos. */
  copia: Map<string, { version: bigint; datos: unknown }>;
  /** Los `id` de evento que ya procesó. */
  idsVistos: Set<string>;
  /** Cuántas solicitudes llegaron, cuántas con firma mala y el orden en que llegaron los eventos. */
  solicitudes: number;
  firmasRechazadas: number;
  ordenDeLlegada: string[];
  cerrar: () => Promise<void>;
}

function leerCuerpo(peticion: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const partes: Buffer[] = [];
    peticion.on("data", (p: Buffer) => partes.push(p));
    peticion.on("end", () => resolver(Buffer.concat(partes).toString("utf8")));
    peticion.on("error", rechazar);
  });
}

export async function levantarTiendaFalsa(secretos: string[]): Promise<TiendaFalsa> {
  const tienda: TiendaFalsa = {
    url: "",
    secretos,
    forzarEstado: null,
    rechazar: () => null,
    copia: new Map(),
    idsVistos: new Set(),
    solicitudes: 0,
    firmasRechazadas: 0,
    ordenDeLlegada: [],
    cerrar: () => Promise.resolve(),
  };

  const servidor: Server = createServer((peticion, respuesta) => {
    void (async () => {
      const cuerpo = await leerCuerpo(peticion);
      tienda.solicitudes += 1;
      const contestar = (estado: number, json: unknown) => {
        respuesta.writeHead(estado, { "content-type": "application/json" });
        respuesta.end(JSON.stringify(json));
      };

      if (tienda.forzarEstado !== null) {
        contestar(tienda.forzarEstado, { error: "forzado por la prueba" });
        return;
      }
      const firma = verificarFirma({
        cabecera: peticion.headers["aspire-firma"] as string | undefined,
        cuerpo,
        secretos: tienda.secretos,
        segundos: Math.floor(Date.now() / 1000),
      });
      if (!firma.ok) {
        tienda.firmasRechazadas += 1;
        contestar(401, { error: `firma: ${firma.motivo}` });
        return;
      }

      let lote;
      try {
        lote = solicitudEventos.parse(JSON.parse(cuerpo));
      } catch {
        contestar(422, { error: "el lote no pasa el esquema" });
        return;
      }

      const resultados: Resultado[] = lote.eventos.map((e): Resultado => {
        tienda.ordenDeLlegada.push(e.id);
        if (tienda.idsVistos.has(e.id)) return { id: e.id, resultado: "duplicado" };
        const motivo = tienda.rechazar(e);
        if (motivo !== null) return { id: e.id, resultado: "rechazado", motivo };

        tienda.idsVistos.add(e.id);
        const clave = `${e.tipo}:${e.entidad_id}`;
        const version = BigInt(e.version);
        const actual = tienda.copia.get(clave);
        if (actual && version <= actual.version) return { id: e.id, resultado: "ignorado" };
        tienda.copia.set(clave, { version, datos: e.datos });
        return { id: e.id, resultado: "aplicado" };
      });
      contestar(200, { resultados });
    })();
  });

  await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
  const direccion = servidor.address();
  const puerto = typeof direccion === "object" && direccion ? direccion.port : 0;
  tienda.url = `http://localhost:${String(puerto)}/api/eventos`;
  tienda.cerrar = () =>
    new Promise<void>((listo) => {
      servidor.closeAllConnections();
      servidor.close(() => listo());
    });
  return tienda;
}

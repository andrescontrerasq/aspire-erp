"use client";

// Escanear códigos de barras con la cámara del celular (ADR 0011). Usa la API nativa
// `BarcodeDetector` si el navegador la trae (Chrome en Android); si no (Safari en iPhone),
// carga `barcode-detector` con el lector WebAssembly que sirve el propio ERP.
import { procesarDeteccion, type UltimaDeteccion } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { useEffect, useRef, useState } from "react";

const FORMATOS = ["ean_13", "code_128"] as const;
const RUTA_WASM = "/zxing/zxing_reader.wasm";
const INTERVALO_MS = 150;

interface Detector {
  detect(fuente: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

interface ClaseDetector {
  new (opciones: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<readonly string[]>;
}

/** El detector nativo si sirve para nuestros formatos; si no, el de la librería. */
async function crearDetector(): Promise<Detector> {
  const nativo = (globalThis as { BarcodeDetector?: ClaseDetector }).BarcodeDetector;
  if (nativo) {
    const soportados = await nativo.getSupportedFormats();
    if (FORMATOS.every((f) => soportados.includes(f)))
      return new nativo({ formats: [...FORMATOS] });
  }
  const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
  // Por defecto la librería baja el .wasm de un CDN; aquí lo sirve el ERP.
  prepareZXingModule({
    overrides: {
      locateFile: (archivo: string, prefijo: string) =>
        archivo.endsWith(".wasm") ? RUTA_WASM : prefijo + archivo,
    },
  });
  return new BarcodeDetector({ formats: [...FORMATOS] });
}

function mensajeDeError(error: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "La cámara solo funciona con HTTPS.";
  }
  const nombre = error instanceof DOMException ? error.name : "";
  if (nombre === "NotAllowedError") {
    return "No hay permiso para usar la cámara. Actívalo en los ajustes del navegador.";
  }
  if (nombre === "NotFoundError" || nombre === "OverconstrainedError") {
    return "No se encontró una cámara en este equipo.";
  }
  return "No se pudo abrir la cámara. Usa el lector o escribe el código.";
}

/**
 * Botón «Usar cámara». Mientras está abierta, cada código nuevo llama a `alLeer`. El mismo
 * código no se repite mientras siga en cuadro (ver `procesarDeteccion`).
 */
export function EscanerCamara({
  alLeer,
  deshabilitado = false,
}: {
  alLeer: (codigo: string) => void;
  deshabilitado?: boolean;
}) {
  const [abierta, setAbierta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  // La última versión de alLeer, sin reiniciar la cámara cuando cambia.
  const alLeerActual = useRef(alLeer);
  useEffect(() => {
    alLeerActual.current = alLeer;
  }, [alLeer]);

  useEffect(() => {
    if (!abierta) return;
    let activo = true;
    let flujo: MediaStream | null = null;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    let ultima: UltimaDeteccion | null = null;

    async function iniciar() {
      setCargando(true);
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("sin mediaDevices");
        flujo = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        const elemento = video.current;
        if (!activo || !elemento) return;
        elemento.srcObject = flujo;
        await elemento.play();
        const detector = await crearDetector();
        setCargando(false);

        const ciclo = async () => {
          if (!activo) return;
          try {
            if (elemento.readyState >= 2) {
              for (const { rawValue } of await detector.detect(elemento)) {
                const r = procesarDeteccion(ultima, rawValue, performance.now());
                ultima = r.ultima;
                if (r.suma) alLeerActual.current(r.ultima.codigo);
              }
            }
          } catch {
            // Un cuadro que no se pudo leer no detiene el escaneo.
          }
          temporizador = setTimeout(() => void ciclo(), INTERVALO_MS);
        };
        void ciclo();
      } catch (e) {
        if (activo) {
          setError(mensajeDeError(e));
          setAbierta(false);
          setCargando(false);
        }
      }
    }
    void iniciar();

    return () => {
      activo = false;
      clearTimeout(temporizador);
      for (const pista of flujo?.getTracks() ?? []) pista.stop();
    };
  }, [abierta]);

  return (
    <div className="space-y-2">
      {abierta ? (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video
              ref={video}
              playsInline
              muted
              className="aspect-video w-full object-cover"
              aria-label="Vista de la cámara"
            />
            <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-aspire-verde/80" />
            {cargando && (
              <p className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white">
                Abriendo la cámara…
              </p>
            )}
          </div>
          <Button type="button" variant="outline" onClick={() => setAbierta(false)}>
            Cerrar cámara
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={deshabilitado}
          onClick={() => {
            setError(null);
            setAbierta(true);
          }}
        >
          Usar cámara
        </Button>
      )}
      {error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive"
          data-testid="error-camara"
        >
          {error}
        </p>
      )}
    </div>
  );
}

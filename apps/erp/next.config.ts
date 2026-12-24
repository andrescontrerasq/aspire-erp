import path from "node:path";
import type { NextConfig } from "next";

// Las variables de entorno viven en el .env de la raíz del monorepo (ver .env.example).
try {
  process.loadEnvFile(path.resolve(process.cwd(), "../../.env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

// HSTS lo pone Caddy en producción. La CSP con nonce la pone src/proxy.ts en cada solicitud.
const cabecerasSeguridad = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // La cámara solo para el propio ERP: escanear en las tomas (ADR 0011).
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

// Solo la imagen de Docker (infra/Dockerfile) pide `standalone`: `next start`, que usan las e2e, no
// funciona con esa salida.
const salidaDocker: NextConfig =
  process.env.ASPIRE_STANDALONE === "1"
    ? { output: "standalone", outputFileTracingRoot: path.resolve(process.cwd(), "../..") }
    : {};

const nextConfig: NextConfig = {
  ...salidaDocker,
  poweredByHeader: false,
  transpilePackages: ["@aspire/core", "@aspire/db", "@aspire/sunat", "@aspire/ui"],
  // Por Server Action llegan el Excel del catálogo (hasta 1 MB, ver servidor/excel.ts) y las fotos
  // de producto (hasta 5 MB, revisado en core; catalogo.md 13.8).
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: cabecerasSeguridad }]);
  },
};

export default nextConfig;

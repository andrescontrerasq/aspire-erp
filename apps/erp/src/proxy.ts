import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// CSP con nonce por solicitud (docs/modulos/acceso.md, sección 8) y redirección rápida a
// /ingresar cuando no hay cookie de sesión. La verificación real de la sesión, el rol y el
// local se hace en el servidor (requerirSesion y autorizar); esto solo evita un viaje.

// /marcar: la asistencia se marca sin sesión, solo en un equipo de caja vinculado (trabajador.md, 5.2).
const RUTAS_PUBLICAS = ["/ingresar", "/marcar"];

function politicaSeguridad(nonce: string): string {
  const desarrollo = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    // En desarrollo React usa eval para mostrar errores del servidor en el navegador.
    // 'wasm-unsafe-eval': compilar el lector de códigos de barras en WebAssembly (ADR 0011).
    // No habilita eval de JavaScript: los scripts siguen exigiendo nonce.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${desarrollo ? " 'unsafe-eval'" : ""}`,
    // En desarrollo Next inyecta <style> sin nonce para recargar en caliente; con nonce,
    // 'unsafe-inline' se ignora, así que en desarrollo va sin nonce. Producción: solo nonce.
    desarrollo ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // Atributos style="…" (los usa next/image). No ejecutan código; los scripts siguen con nonce.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(desarrollo ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const publica = RUTAS_PUBLICAS.some((r) => pathname === r || pathname.startsWith(`${r}/`));

  if (!publica && !getSessionCookie(request, { cookiePrefix: "aspire" })) {
    const destino = new URL("/ingresar", request.url);
    if (pathname !== "/") destino.searchParams.set("desde", `${pathname}${search}`);
    return NextResponse.redirect(destino);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = politicaSeguridad(nonce);

  const cabecerasSolicitud = new Headers(request.headers);
  cabecerasSolicitud.set("x-nonce", nonce);
  cabecerasSolicitud.set("Content-Security-Policy", csp);

  const respuesta = NextResponse.next({ request: { headers: cabecerasSolicitud } });
  respuesta.headers.set("Content-Security-Policy", csp);
  return respuesta;
}

export const config = {
  matcher: [
    {
      // zxing/: el lector WebAssembly (ADR 0011), código público de la librería.
      source: "/((?!_next/static|_next/image|icon.png|apple-icon.png|favicon.ico|zxing/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};

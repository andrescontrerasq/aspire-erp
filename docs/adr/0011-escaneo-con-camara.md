# 0011. Escaneo de códigos de barras con la cámara del celular

**Estado:** Aceptada (2026-11-12) · **Módulos:** inventario (tomas y, después, recepciones y POS) · **Toca:** CSP (ADR 0007) y `Permissions-Policy`

## Contexto

En las tomas de inventario (`docs/modulos/inventario.md`, sección 7) se cuenta escaneando. Con un lector USB o Bluetooth ya funciona: el lector escribe el código como un teclado (entrega C3a). Andrés quiere contar también con la cámara del celular, **en Android y en iPhone** (decisión 3 de la spec, 2026-11-12).

- **Android (Chrome)** trae la API del navegador `BarcodeDetector`, que lee EAN-13 y Code 128 (los formatos de las etiquetas, ADR 0006).
- **iPhone (Safari)** no la trae activada. Hace falta una librería que lea los códigos en el propio navegador.
- Hoy el ERP **bloquea la cámara**: `next.config.ts` envía `Permissions-Policy: camera=()`. La CSP (ADR 0007) tampoco permite compilar WebAssembly.
- El navegador solo da acceso a la cámara en un **contexto seguro** (HTTPS o `localhost`). En producción lo da Caddy; para probar en un celular contra la laptop de desarrollo hace falta HTTPS en local.

## Decisión

1. **Librería: `barcode-detector`** (3.2.3, MIT, una sola dependencia: `zxing-wasm` 3.1.6, MIT). Da la misma API `BarcodeDetector` que trae Chrome, implementada con ZXing-C++ compilado a WebAssembly. Se agrega solo a `apps/erp`.
2. **Nativa primero:** si el navegador trae `BarcodeDetector` y soporta `ean_13` y `code_128`, se usa la nativa. Si no, se carga la librería con un `import()` dinámico (subruta `barcode-detector/ponyfill`), así el JavaScript y el `.wasm` solo se descargan en los equipos que los necesitan.
3. **El `.wasm` lo sirve el ERP, nunca un CDN.** Por defecto la librería lo baja de jsDelivr; se cambia con `prepareZXingModule({ overrides: { locateFile } })` para servirlo desde `/zxing/zxing_reader.wasm` (unos 925 KB, con caché del navegador).
   - Un script copia el archivo de `node_modules/zxing-wasm/dist/reader/` a `apps/erp/public/zxing/` al instalar.
   - Una prueba unitaria compara el SHA-256 del archivo servido con `ZXING_WASM_SHA256`, que exporta la librería. Si alguien actualiza la versión y no vuelve a copiar el archivo, la CI falla.
4. **CSP:** se agrega `'wasm-unsafe-eval'` a `script-src`. Permite compilar WebAssembly, pero **no** habilita `eval` de JavaScript: los scripts siguen exigiendo nonce. `connect-src 'self'` ya cubre la descarga del `.wasm` desde el propio ERP. No hace falta `worker-src`, porque la librería no usa workers.
5. **`Permissions-Policy`:** `camera=()` pasa a `camera=(self)`. Solo el propio ERP puede pedir la cámara, nunca un iframe ni otro origen. Micrófono y ubicación siguen bloqueados.
6. **Privacidad:** las imágenes de la cámara se procesan en el celular y nunca se envían al servidor ni se guardan. Al ERP solo llega el código leído, igual que con el lector.
7. **Uso en pantalla:** en la pantalla de conteo, un botón «Usar cámara» abre la cámara trasera. Cada código leído se suma como una lectura del lector, con una pausa corta para no sumar dos veces el mismo código. El lector y el teclado siguen funcionando igual.
8. **HTTPS para probar en local:** se documenta en `CLAUDE.md` cómo exponer el servidor de desarrollo con HTTPS para un celular de la red local, con un certificado de desarrollo o un túnel. No cambia nada en producción.

## Alternativas descartadas

- **`@zxing/browser` con `@zxing/library` (JavaScript puro, sin WebAssembly):** no obligaría a tocar la CSP. Pero es un port de ZXing para Java que se actualiza poco (`@zxing/library` 0.23.0), es más lento en celulares de gama media y obliga a manejar la cámara con más código propio. Queda como plan B si la CSP con `'wasm-unsafe-eval'` no se aprueba.
- **`html5-qrcode`:** sin versión nueva desde abril de 2023.
- **Cargar el `.wasm` desde jsDelivr (lo que hace la librería por defecto):** habría que abrir la CSP a un tercero y el conteo dependería de un CDN externo.
- **Solo lector Bluetooth en iPhone:** funciona sin cambios, pero obliga a comprar un lector por cada persona que cuenta. Sigue siendo la opción más rápida para tomas grandes.
- **App nativa:** fuera del stack aprobado y del alcance de la V1.

## Consecuencias

- La CSP de todo el ERP permite compilar WebAssembly. El riesgo adicional es bajo: un atacante igual tendría que lograr ejecutar un script, y eso sigue bloqueado por el nonce.
- Una dependencia más en `apps/erp` (más su `.wasm` en `public/`), que entra en Dependabot y `pnpm audit`.
- La prueba e2e de CSP (sin bloqueos en la consola) debe seguir en verde. La lectura con cámara no se puede probar en Playwright sin cámara real: se prueba la lógica de sumar lecturas con códigos simulados y la cámara a mano en un Android y un iPhone.
- Recepciones de compra (paso 6) y el POS (paso 7) pueden reutilizar el mismo componente de escaneo.

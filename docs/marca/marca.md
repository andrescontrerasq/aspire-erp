# Marca Aspire

Resumen del manual de marca de FEMPIRA Studio (2024) para uso en el ERP y la tienda virtual.
El original (`docs/marca/marca.pdf`, 416 MB) queda solo en local: no se sube al repositorio por su tamaño.

## Esencia

- **Slogan:** Desafía los límites.
- **Concepto:** transformamos la manera de ver el deporte; cada movimiento tiene un propósito y cada paso es una victoria.
- **Personalidad:** impetuosos, positivos y dinámicos. Escucha activa, empatía, confianza.
- **Valores emocionales:** dinamismo, empatía, energía. **Racionales:** versatilidad, rendimiento, innovación.
- **Público:** mujeres y hombres de 18 a 35 años; deportistas aficionados o calificados, apasionados por el movimiento y la salud.

## Tono de comunicación

- Trato de **tú**, horizontal. Nunca "usted", "señor(a)" ni "señorita".
- Directo, amable y al punto; textos cortos.
- Positivo y enérgico, sin lenguaje vulgar. Puede usar jerga deportiva ("pichanga", "gym rat") en redes, no en el ERP.

**En el ERP** (uso interno): mensajes cortos, claros y en tú. Ejemplos: "Venta registrada", "No hay stock suficiente de este SKU", "Abre la caja para empezar a vender".

## Colores

### Principales

| Nombre       | HEX       | RGB         | Uso                                                     |
| ------------ | --------- | ----------- | ------------------------------------------------------- |
| Azul Aspire  | `#000970` | 0/9/112     | Color principal: marca, encabezados, botón primario     |
| Verde Aspire | `#90EFC1` | 144/239/193 | Color principal: acentos, estados positivos, resaltados |

### Secundarios

| Nombre        | HEX       | RGB         |
| ------------- | --------- | ----------- |
| Índigo        | `#3F40D6` | 63/64/214   |
| Lavanda claro | `#EDEFFD` | 237/239/253 |

### Detalle (uso mínimo, no reemplaza a los principales)

| Nombre     | HEX       | RGB         |
| ---------- | --------- | ----------- |
| Azul noche | `#14153F` | 20/21/63    |
| Blanco     | `#FFFFFF` | 255/255/255 |

Negro puro `#000000` y blanco puro se permiten (versiones en negativo del logo), pero no reemplazan a los colores principales.

### Variaciones (ilustraciones, fondos, gráficos)

De más oscuro a más claro:

| Escala     | 1         | 2         | 3         | 4         |
| ---------- | --------- | --------- | --------- | --------- |
| Azul       | `#0A177A` | `#192989` | `#2D429E` | `#4059B5` |
| Verde      | `#A0EFC6` | `#B8F2D3` | `#C9F4DB` | `#DCF4E6` |
| Índigo     | `#5259DD` | `#6C77E0` | `#8291E8` | `#9CACF2` |
| Azul noche | `#202251` | `#292E60` | `#343B70` | `#454D7F` |

Las variaciones no deben usarse en el logo.

## Tipografías

- **Montserrat** (Regular, Medium, Bold, Black): cuerpo de texto y párrafos largos.
- **Ubuntu** (Regular, Medium, Medium Italic, Bold, Bold Italic): detalles, titulares y frases cortas, sobre todo en grueso o itálica.
- Ambas están en Google Fonts (licencia OFL / Ubuntu Font Licence). El estudio recomienda revisar las licencias.

## Logo

- Logotipo con letras rectas y detalles en punta, con ángulos ligeramente redondeados. El isotipo son escalones triangulados ("avanzar al siguiente nivel").
- Versiones: principal, solo isotipo, solo tipográfica, en negativo (blanco / negro).
- Solo puede alternar entre los colores principales, o usarse en blanco sobre cualquier superficie.
- **Prohibido:** girarlo, cambiar la distribución, usar colores no permitidos o ajenos a la marca, afectar su visibilidad, ponerle un tagline invasivo, alterar el isotipo y deformarlo (estirar, ensanchar, inclinar).
- Área de seguridad y tamaño mínimo: ver el PDF (página 20).
- Archivos: `packages/ui/assets/` (PNG recortados). En el ERP se usa el componente `Logo` (`@aspire/ui/logo`): azul sobre fondos claros, blanco sobre fondos azules u oscuros. Si el estudio entrega SVG, reemplazan a los PNG.

## Elementos gráficos

- **Iconografía:** íconos por disciplina deportiva.
- **Tramas:** patrón hecho con el triángulo del isotipo, usado de forma sutil en fondos o bordes.
- **Fotografía:** profesional, con predominio de tonos azulados; fondos planos (blanco, negro, azul) o texturas deportivas (grass, piscina, líneas de cancha); personas diversas y siempre en movimiento.

## Aplicación en el ERP (propuesta, pendiente de aprobación)

Ver `packages/ui/src/tokens.css`.

- Fondo `#FFFFFF`; superficies suaves en `#EDEFFD`.
- Texto principal `#14153F`; primario `#000970` con texto blanco.
- Verde `#90EFC1` solo como fondo o acento, **nunca como color de texto sobre blanco** (contraste insuficiente). Encima, el texto va en `#14153F`.
- Enlaces y foco: `#3F40D6`.
- Gráficos (Recharts): `#000970`, `#3F40D6`, `#90EFC1`, `#4059B5`, `#9CACF2`, `#454D7F`.
- Tipografía de la interfaz: Montserrat; Ubuntu Bold para títulos y cifras destacadas del dashboard.
- Rojo y ámbar para errores y alertas no están en la paleta; se definen aparte con contraste accesible.

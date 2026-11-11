// Importar una imagen devuelve sus datos (así lo resuelve Next.js en las apps).
declare module "*.png" {
  const imagen: { src: string; width: number; height: number };
  export default imagen;
}

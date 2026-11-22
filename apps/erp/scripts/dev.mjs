// Arranca `next dev` en el puerto de PORT (por defecto 3000). Un worktree en paralelo define PORT
// en su .env (ADR 0012). No se usa `node --env-file` porque Next lo pasa a NODE_OPTIONS al
// relanzarse y Node lo rechaza allí.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

try {
  process.loadEnvFile(path.resolve(import.meta.dirname, "../../../.env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const puerto = process.env.PORT ?? "3000";
const hijo = spawn(process.execPath, [next, "dev", "--port", puerto, ...process.argv.slice(2)], {
  stdio: "inherit",
});
hijo.on("exit", (codigo) => process.exit(codigo ?? 1));
for (const senal of ["SIGINT", "SIGTERM"]) process.on(senal, () => hijo.kill(senal));

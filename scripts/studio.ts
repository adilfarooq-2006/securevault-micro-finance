/**
 * SecureVault — Docker-Friendly Prisma 7 Studio Launcher
 *
 * Prisma 7 Studio binds strictly to localhost (127.0.0.1) inside a container.
 * This helper launches Prisma Studio on 127.0.0.1:5556 and forwards
 * 0.0.0.0:5555 -> 127.0.0.1:5556 so Docker's `-p 127.0.0.1:5555:5555`
 * exposes Studio cleanly on http://127.0.0.1:5555 without opening Postgres 5432.
 */

import { spawn } from "node:child_process";
import net from "node:net";

const LISTEN_PORT = 5555;
const STUDIO_PORT = 5556;

const studio = spawn(
  "npx",
  ["prisma", "studio", "--port", String(STUDIO_PORT), "--browser", "none"],
  { stdio: "inherit" }
);

const proxy = net.createServer((client) => {
  const upstream = net.connect(STUDIO_PORT, "127.0.0.1");
  client.pipe(upstream);
  upstream.pipe(client);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
});

proxy.listen(LISTEN_PORT, "0.0.0.0", () => {
  console.log(
    `[studio] Forwarding http://127.0.0.1:${LISTEN_PORT} -> container localhost:${STUDIO_PORT}`
  );
});

function shutdown() {
  proxy.close();
  studio.kill("SIGTERM");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
studio.on("exit", (code) => {
  proxy.close();
  process.exit(code ?? 0);
});

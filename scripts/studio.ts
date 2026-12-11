/**
 * SecureVault — Docker-Friendly Prisma 7 Studio Launcher
 *
 * Prisma 7 Studio binds strictly to localhost (127.0.0.1) and checks that the
 * browser's Origin/Host port matches Studio's listening port (5555).
 * This helper launches Prisma Studio on 127.0.0.1:5555 and forwards
 * 0.0.0.0:5556 -> 127.0.0.1:5555 so Docker's `-p 127.0.0.1:5555:5556`
 * exposes Studio cleanly on http://127.0.0.1:5555 without opening Postgres 5432.
 */

import { spawn } from "node:child_process";
import net from "node:net";

const LISTEN_PORT = 5556;
const STUDIO_PORT = 5555;

const studio = spawn(
  "./node_modules/.bin/prisma",
  ["studio", "--port", String(STUDIO_PORT), "--browser", "none"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      CHECKPOINT_DISABLE: "1",
      PRISMA_HIDE_UPDATE_MESSAGE: "1",
    },
  }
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
    `[studio] Forwarding 0.0.0.0:${LISTEN_PORT} -> 127.0.0.1:${STUDIO_PORT} (host http://127.0.0.1:5555)`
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

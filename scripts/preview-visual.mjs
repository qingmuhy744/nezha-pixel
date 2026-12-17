import { preview } from "astro";

const server = await preview({ server: { host: "127.0.0.1", port: 0 } });
try {
  process.env.VISUAL_BASE_URL = `http://127.0.0.1:${server.port}`;
  await import("./visual-check.mjs");
} finally {
  await server.stop();
}

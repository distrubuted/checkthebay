import { createApp } from "./app.js";
import { getConditions } from "./services/conditions.js";

const PORT = Number(process.env.PORT) || 8787;
const WARM_INTERVAL_MS = 5 * 60 * 1000;

async function warm() {
  const started = Date.now();
  try {
    await getConditions();
    console.log(`[warm] caches refreshed in ${Date.now() - started}ms`);
  } catch (err) {
    console.error("[warm] failed:", err.message);
  }
}

const server = createApp().listen(PORT, () => {
  console.log(`CheckTheBay API listening on :${PORT}`);
  warm();
  setInterval(warm, WARM_INTERVAL_MS).unref();
});

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => server.close(() => process.exit(0)));
}

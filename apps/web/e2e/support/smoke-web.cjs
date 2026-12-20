// Match the standalone layout in the deployment image, including the static browser chunks.
const { cpSync } = require("node:fs");
if (process.env.WOM_SMOKE !== "1" || process.env.HOSTNAME !== "127.0.0.1") throw new Error("Expected local smoke profile");
cpSync(".next/static", ".next/standalone/apps/web/.next/static", { recursive: true });
require("../../.next/standalone/apps/web/server.js");

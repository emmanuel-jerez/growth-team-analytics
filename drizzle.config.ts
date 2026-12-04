import { defineConfig } from "drizzle-kit";
import { getServerEnv } from "./app/lib/env/env.server";

export default defineConfig({
  schema: "./app/lib/db/schema.ts",
  out: "./app/lib/db/migrations",
  dialect: "postgresql",
  dbCredentials: { url: getServerEnv().DATABASE_URL },
  strict: true,
  verbose: true,
});

import type { z } from "zod";
import type { serverEnvSchema } from "./env.server";

export type ServerEnv = z.infer<typeof serverEnvSchema>;

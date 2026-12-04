import type { z } from "zod";
import type {
  intelligemsExperienceListItemSchema,
  intelligemsExperienceSchema,
  intelligemsRedirectSchema,
  intelligemsVariationSchema,
} from "./intelligems-client.server";

export type IntelligemsExperience = z.infer<typeof intelligemsExperienceSchema>;
export type IntelligemsExperienceListItem = z.infer<
  typeof intelligemsExperienceListItemSchema
>;
export type IntelligemsVariation = z.infer<typeof intelligemsVariationSchema>;
export type IntelligemsRedirect = z.infer<typeof intelligemsRedirectSchema>;

export type IntelligemsExperienceCategory = "experiment" | "personalization";
export type IntelligemsExperienceStatus =
  "pending" | "started" | "ended" | "paused";

export interface ResolvedIntelligemsEnv {
  baseUrl: string;
  accessToken: string;
}

export interface ListIntelligemsExperiencesInput {
  category?: IntelligemsExperienceCategory | undefined;
  status?: IntelligemsExperienceStatus | undefined;
  limit?: number | undefined;
  page?: number | undefined;
  random?: boolean | undefined;
}

export interface IntelligemsRetryEvent {
  path: string;
  status: number;
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  retryAfterHeader: string | null;
  rateLimitLimit: string | null;
  rateLimitRemaining: string | null;
  rateLimitReset: string | null;
}

export interface IntelligemsResponseEvent {
  path: string;
  status: number;
  retryAfterHeader: string | null;
  rateLimitLimit: string | null;
  rateLimitRemaining: string | null;
  rateLimitReset: string | null;
}

export interface IntelligemsRequestOptions {
  deadlineAtMs?: number | undefined;
  runtime?: IntelligemsRuntime | undefined;
  onRetry?: ((event: IntelligemsRetryEvent) => void) | undefined;
  onResponse?: ((event: IntelligemsResponseEvent) => void) | undefined;
}

export interface IntelligemsRuntime {
  fetch: (input: URL, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  now?: (() => number) | undefined;
}

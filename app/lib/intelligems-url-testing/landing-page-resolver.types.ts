import type { Response as UndiciResponse } from "undici";

import type {
  IntelligemsResolutionCaptureStatus,
  IntelligemsResolutionErrorCode,
} from "./resolution-state.types";

export interface LandingPageFetchInit {
  method: "GET";
  redirect: "manual";
  credentials: "omit";
  signal: AbortSignal;
  headers: Record<string, string>;
}

export interface LandingPageResolverRuntime {
  fetch(
    input: URL,
    init: LandingPageFetchInit,
    resolvedAddresses: readonly string[],
  ): Promise<UndiciResponse>;
  resolveHost(
    hostname: string,
    signal: AbortSignal,
  ): Promise<readonly string[]>;
}

export interface ResolveIntelligemsLandingPageInput {
  effectiveUrl: string;
  deadlineAtMs?: number | undefined;
  runtime?: LandingPageResolverRuntime | undefined;
  requestTimeoutMs?: number | undefined;
  maxBodyBytes?: number | undefined;
  maxRedirects?: number | undefined;
}

interface IntelligemsLandingPageResolutionBase {
  captureStatus: IntelligemsResolutionCaptureStatus;
  urlGeniusUrl: string | null;
  finalAllowedUrl: string | null;
  attributionTag: string | null;
  sanitizedEvidence: {
    landingStatus?: number;
    htmlBytes?: number;
    supportedLinkCount?: number;
    examinedLinkCount?: number;
    redirectCount?: number;
  };
  errorCode: IntelligemsResolutionErrorCode | null;
}

export interface CapturedIntelligemsLandingPageResolution extends IntelligemsLandingPageResolutionBase {
  captureStatus: "captured_tag";
  attributionTag: string;
  errorCode: null;
}

export interface UnsuccessfulIntelligemsLandingPageResolution extends IntelligemsLandingPageResolutionBase {
  captureStatus: "blocked" | "failed";
  errorCode: IntelligemsResolutionErrorCode;
}

export type IntelligemsLandingPageResolution =
  | CapturedIntelligemsLandingPageResolution
  | UnsuccessfulIntelligemsLandingPageResolution;

export type IntelligemsLandingPageResolver = (
  input: ResolveIntelligemsLandingPageInput,
) => Promise<IntelligemsLandingPageResolution>;

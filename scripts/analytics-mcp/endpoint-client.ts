import { z } from "zod";

const DEFAULT_BASE_URL = "http://127.0.0.1:5173";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_PUBLIC_ERROR_LENGTH = 300;

const failureEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.string().max(MAX_PUBLIC_ERROR_LENGTH),
});

export interface AgentToolsEndpointClient {
  get<T>(
    path: string,
    searchParams: URLSearchParams,
    dataSchema: z.ZodType<T>,
  ): Promise<T>;
}

export interface AgentToolsEndpointClientOptions {
  baseUrl?: string | undefined;
  token?: string | undefined;
  timeoutMs?: number | undefined;
  fetchImplementation?: typeof fetch | undefined;
}

export class AgentToolsRequestError extends Error {
  constructor(public readonly publicMessage: string) {
    super(publicMessage);
    this.name = "AgentToolsRequestError";
  }
}

export function createAgentToolsEndpointClient(
  options: AgentToolsEndpointClientOptions = {},
): AgentToolsEndpointClient {
  const baseUrl = parseBaseUrl(
    options.baseUrl ?? process.env["AGENT_TOOLS_BASE_URL"] ?? DEFAULT_BASE_URL,
  );
  const token =
    options.token ?? process.env["AGENT_TOOLS_TOKEN_CODEX"] ?? undefined;
  if (token === undefined || token.trim() === "") {
    throw new AgentToolsRequestError(
      "AGENT_TOOLS_TOKEN_CODEX is required for the analytics MCP adapter",
    );
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new AgentToolsRequestError("analytics endpoint timeout is invalid");
  }
  const fetchImplementation = options.fetchImplementation ?? fetch;

  return {
    async get<T>(
      path: string,
      searchParams: URLSearchParams,
      dataSchema: z.ZodType<T>,
    ): Promise<T> {
      const url = new URL(path, baseUrl);
      url.search = searchParams.toString();

      let response: Response;
      try {
        response = await fetchImplementation(url, {
          method: "GET",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${token}`,
          },
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new AgentToolsRequestError(
          "analytics endpoint request failed without exposing diagnostics",
        );
      }

      const bodyText = await readBoundedText(response);
      const body = parseJson(bodyText);
      if (!response.ok) {
        const failure = failureEnvelopeSchema.safeParse(body);
        const message = failure.success
          ? failure.data.error
          : "bounded endpoint failure";
        throw new AgentToolsRequestError(
          `analytics endpoint returned ${String(response.status)}: ${message}`,
        );
      }

      const successEnvelope = z
        .object({
          success: z.literal(true),
          data: dataSchema,
        })
        .safeParse(body);
      if (!successEnvelope.success) {
        throw new AgentToolsRequestError(
          "analytics endpoint returned an invalid bounded response",
        );
      }
      return successEnvelope.data.data;
    },
  };
}

function parseBaseUrl(value: string): URL {
  let baseUrl: URL;
  try {
    baseUrl = new URL(value);
  } catch {
    throw new AgentToolsRequestError(
      "AGENT_TOOLS_BASE_URL must be a valid URL",
    );
  }
  if (
    baseUrl.username !== "" ||
    baseUrl.password !== "" ||
    baseUrl.search !== "" ||
    baseUrl.hash !== ""
  ) {
    throw new AgentToolsRequestError(
      "AGENT_TOOLS_BASE_URL must not contain credentials, query, or fragment",
    );
  }
  const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
  const isSecure = baseUrl.protocol === "https:";
  const isLoopbackHttp =
    baseUrl.protocol === "http:" && loopbackHosts.has(baseUrl.hostname);
  if (!isSecure && !isLoopbackHttp) {
    throw new AgentToolsRequestError(
      "AGENT_TOOLS_BASE_URL must use HTTPS unless it targets loopback",
    );
  }
  baseUrl.pathname = `${baseUrl.pathname.replace(/\/+$/u, "")}/`;
  return baseUrl;
}

async function readBoundedText(response: Response): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (
    declaredLength !== null &&
    Number.parseInt(declaredLength, 10) > MAX_RESPONSE_BYTES
  ) {
    throw new AgentToolsRequestError(
      "analytics endpoint response exceeded the adapter bound",
    );
  }
  if (response.body === null) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    totalBytes += result.value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new AgentToolsRequestError(
        "analytics endpoint response exceeded the adapter bound",
      );
    }
    text += decoder.decode(result.value, { stream: true });
  }
  return text + decoder.decode();
}

function parseJson(value: string): unknown {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed;
  } catch {
    throw new AgentToolsRequestError(
      "analytics endpoint returned invalid JSON",
    );
  }
}

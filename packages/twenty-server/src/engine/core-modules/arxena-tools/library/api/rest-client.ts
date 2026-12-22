import { AsyncLocalStorage } from 'async_hooks';

import { chatSimulationHeaders } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const TIMEOUT_MS = 90_000; // 90s — query-generation pipeline can take ~30–40s across 4 LLM agents

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export type RestRequest = {
  method: HttpMethod;
  pathPrefix: string;
  endpoint: string;
  body?: Record<string, unknown>;
  queryParams?: Record<string, string>;
};

// When twenty-server loads this library it can answer a route itself, in
// process, instead of the library calling the server's own REST API. A route it
// does not answer (`handled: false`) still goes over HTTP, so routes move across
// one at a time.
export type RestTransport = (
  request: RestRequest,
) => Promise<{ handled: false } | { handled: true; data: unknown }>;

const restTransportStorage = new AsyncLocalStorage<RestTransport>();

export const runWithRestTransport = <TResult>(
  transport: RestTransport | undefined,
  run: () => Promise<TResult>,
): Promise<TResult> =>
  transport === undefined ? run() : restTransportStorage.run(transport, run);

const tryRestTransport = async (
  request: RestRequest,
): Promise<{ handled: false } | { handled: true; data: unknown }> => {
  const transport = restTransportStorage.getStore();

  return transport === undefined ? { handled: false } : transport(request);
};

/** Minimal logger wrapper so MCP server calls are visible in logs. */
function logMcpRestCall(
  method: HttpMethod,
  url: string,
  status: number | 'ERROR',
  extra?: {
    pathPrefix?: string;
    endpoint?: string;
    queryParams?: Record<string, string>;
    requestBodyPreview?: unknown;
    errorMessage?: string;
  },
): void {
  // Avoid logging full bodies; stringify a small, safe preview instead.
  const bodyPreview =
    extra?.requestBodyPreview != null
      ? JSON.stringify(extra.requestBodyPreview).slice(0, 500)
      : undefined;

  // stderr keeps request logs out of tool results
  // eslint-disable-next-line no-console
  console.error(
    JSON.stringify({
      source: 'mcp-rest-client',
      method,
      url,
      status,
      pathPrefix: extra?.pathPrefix,
      endpoint: extra?.endpoint,
      queryParams: extra?.queryParams,
      requestBodyPreview: bodyPreview,
      errorMessage: extra?.errorMessage,
    }),
  );
}

function buildUrl(
  baseUrl: string,
  pathPrefix: string,
  endpoint: string,
  queryParams?: Record<string, string>,
): string {
  let url = `${baseUrl}/${pathPrefix}/${endpoint}`;
  if (queryParams && Object.keys(queryParams).length > 0) {
    url += `?${new URLSearchParams(queryParams).toString()}`;
  }
  return url;
}

/** Header sent by MCP tools so the server can log and identify API calls from tools. */
export const MCP_REQUEST_SOURCE_HEADER = 'X-Request-Source';
export const MCP_REQUEST_SOURCE_VALUE = 'mcp';

/**
 * Call any REST API under the Arxena server with GET.
 * pathPrefix is the first segment (e.g. 'candidate-sourcing'), endpoint is the rest (e.g. 'upload-profiles-to-crm').
 */
export async function callRestAPIGet(
  baseUrl: string,
  apiToken: string,
  pathPrefix: string,
  endpoint: string,
  queryParams?: Record<string, string>,
): Promise<unknown> {
  const inProcess = await tryRestTransport({
    method: 'GET',
    pathPrefix,
    endpoint,
    queryParams,
  });

  if (inProcess.handled) {
    return inProcess.data;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const url = buildUrl(baseUrl, pathPrefix, endpoint, queryParams);
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
        [MCP_REQUEST_SOURCE_HEADER]: MCP_REQUEST_SOURCE_VALUE,
        ...chatSimulationHeaders(),
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      logMcpRestCall('GET', url, response.status, {
        pathPrefix,
        endpoint,
        queryParams,
        errorMessage: text,
      });
      throw new Error(
        `REST API call to /${pathPrefix}/${endpoint} failed: ${response.status} ${text}`,
      );
    }

    logMcpRestCall('GET', url, response.status, {
      pathPrefix,
      endpoint,
      queryParams,
    });

    return response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Call any REST API under the Arxena server with POST.
 * pathPrefix is the first segment (e.g. 'candidate-sourcing'), endpoint is the rest (e.g. 'upload-profiles-to-crm').
 * Optional queryParams are appended to the URL.
 */
export async function callRestAPI(
  baseUrl: string,
  apiToken: string,
  pathPrefix: string,
  endpoint: string,
  body: Record<string, unknown> = {},
  queryParams?: Record<string, string>,
  timeoutMs: number = TIMEOUT_MS,
): Promise<unknown> {
  const inProcess = await tryRestTransport({
    method: 'POST',
    pathPrefix,
    endpoint,
    body,
    queryParams,
  });

  if (inProcess.handled) {
    return inProcess.data;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = buildUrl(baseUrl, pathPrefix, endpoint, queryParams);
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
        [MCP_REQUEST_SOURCE_HEADER]: MCP_REQUEST_SOURCE_VALUE,
        ...chatSimulationHeaders(),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      logMcpRestCall('POST', url, response.status, {
        pathPrefix,
        endpoint,
        queryParams,
        requestBodyPreview: body,
        errorMessage: text,
      });
      throw new Error(
        `REST API call to /${pathPrefix}/${endpoint} failed: ${response.status} ${text}`,
      );
    }

    logMcpRestCall('POST', url, response.status, {
      pathPrefix,
      endpoint,
      queryParams,
      requestBodyPreview: body,
    });

    return response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Call any REST API with PATCH (e.g. update assistant thread with projectId).
 */
export async function callRestAPIPatch(
  baseUrl: string,
  apiToken: string,
  pathPrefix: string,
  endpoint: string,
  body: Record<string, unknown> = {},
): Promise<unknown> {
  const inProcess = await tryRestTransport({
    method: 'PATCH',
    pathPrefix,
    endpoint,
    body,
  });

  if (inProcess.handled) {
    return inProcess.data;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const url = buildUrl(baseUrl, pathPrefix, endpoint);
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
        [MCP_REQUEST_SOURCE_HEADER]: MCP_REQUEST_SOURCE_VALUE,
        ...chatSimulationHeaders(),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      logMcpRestCall('PATCH', url, response.status, {
        pathPrefix,
        endpoint,
        requestBodyPreview: body,
        errorMessage: text,
      });
      throw new Error(
        `REST API PATCH /${pathPrefix}/${endpoint} failed: ${response.status} ${text}`,
      );
    }

    logMcpRestCall('PATCH', url, response.status, {
      pathPrefix,
      endpoint,
      requestBodyPreview: body,
    });

    return response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Call any REST API with DELETE (e.g. disconnect Unipile account).
 */
export async function callRestAPIDelete(
  baseUrl: string,
  apiToken: string,
  pathPrefix: string,
  endpoint: string,
): Promise<unknown> {
  const inProcess = await tryRestTransport({
    method: 'DELETE',
    pathPrefix,
    endpoint,
  });

  if (inProcess.handled) {
    return inProcess.data;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const url = buildUrl(baseUrl, pathPrefix, endpoint);
    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
        [MCP_REQUEST_SOURCE_HEADER]: MCP_REQUEST_SOURCE_VALUE,
        ...chatSimulationHeaders(),
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      logMcpRestCall('DELETE', url, response.status, {
        pathPrefix,
        endpoint,
        errorMessage: text,
      });
      throw new Error(
        `REST API DELETE /${pathPrefix}/${endpoint} failed: ${response.status} ${text}`,
      );
    }

    logMcpRestCall('DELETE', url, response.status, {
      pathPrefix,
      endpoint,
    });

    const text = await response.text();
    if (!text.trim()) {
      return { success: true };
    }

    return JSON.parse(text) as unknown;
  } finally {
    clearTimeout(timeoutId);
  }
}

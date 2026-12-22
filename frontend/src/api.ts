export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
  options: Pick<RequestInit, "signal" | "keepalive"> = {},
): Promise<T> {
  const request: RequestInit = {
    ...options,
    method,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(method === "GET" || headers["Idempotency-Key"]
        ? {}
        : { "Idempotency-Key": crypto.randomUUID() }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
  let response: Response;
  try {
    const base = import.meta.env?.BASE_URL ?? "/";
    response = await fetch(base + "api/v2" + path, request);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw Object.assign(
      new Error(
        method === "GET"
          ? "网络连接中断，请稍后重试"
          : "未收到操作结果，请先刷新确认",
      ),
      { code: "NETWORK_ERROR", cause: error },
    );
  }
  return (await readAPI(response)) as T;
}

/**
 * Scope keys to one screen and identity. Only a deliberate retry of the
 * same payload reuses a key; no request is automatically retransmitted.
 */
export function createMutationClient() {
  const pending = new Map<string, { payload: string; id: string }>();
  return async function mutate<T = unknown>(
    path: string,
    body: unknown = {},
    method = "POST",
    headers: Record<string, string> = {},
  ): Promise<T> {
    const key = method + " " + path;
    const payload = JSON.stringify([body, headers]);
    const prior = pending.get(key);
    const request =
      prior?.payload === payload ? prior : { payload, id: crypto.randomUUID() };
    pending.set(key, request);
    const complete = () => {
      if (pending.get(key) === request) pending.delete(key);
    };
    try {
      const data = await api<T>(path, method, body, {
        ...headers,
        "Idempotency-Key": request.id,
      });
      complete();
      return data;
    } catch (error) {
      // A lost connection, proxy response, or server failure may follow a commit.
      const status = (error as { status?: number }).status;
      if (status && status >= 400 && status < 500 && status !== 408) complete();
      throw error;
    }
  };
}

/** A proxy may answer with HTML, or a successful status but no API envelope. */
export async function readAPI(r: Response): Promise<unknown> {
  const body: unknown = await r.json().catch((error) => {
    if (error?.name === "AbortError") throw error;
    return null;
  });
  if (body && typeof body === "object") {
    if (r.ok && "data" in body && !("error" in body)) return body.data;
    if ("error" in body && body.error && typeof body.error === "object") {
      const error = body.error;
      if ("message" in error && typeof error.message === "string") {
        throw Object.assign(new Error(error.message), {
          code: "code" in error ? error.code : undefined,
          status: r.status,
        });
      }
    }
  }
  throw Object.assign(
    new Error(
      r.status === 413 ? "文件太大，没能传上去" : "暂时无法连接，请稍后再试",
    ),
    {
      code: r.status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_RESPONSE",
      status: r.status,
    },
  );
}

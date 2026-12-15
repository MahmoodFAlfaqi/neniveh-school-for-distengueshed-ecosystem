import { QueryClient, QueryFunction } from "@tanstack/react-query";

/** Error from the API: `message` is the server's human-readable message, `status` the HTTP code */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    let message = text;
    try {
      const body = JSON.parse(text);
      if (body && typeof body.message === "string") message = body.message;
    } catch {
      // not JSON; keep the raw text
    }
    throw new ApiError(res.status, message);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const res = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  // Read the whole reply before returning. The server may finish saving the session only
  // after it starts sending, so the next request could otherwise arrive too early.
  const body = await res.text();
  return new Response(res.status === 204 || res.status === 304 ? null : body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * Send a sign-in request, then load the signed-in person before returning, so the next
 * page already knows who they are (otherwise it can bounce them back to the sign-in page).
 */
export async function signInAndLoadUser(url: string, data: unknown): Promise<unknown> {
  await apiRequest("POST", url, data);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (res.ok) {
      const me = await res.json();
      queryClient.setQueryData(["/api/auth/me"], me);
      return me;
    }
    await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
  }
  throw new Error("You were signed in, but the page could not load your account. Please try again.");
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});

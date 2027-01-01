import { useAuthStore } from "../auth/stores/authStore";
import { useProjectStore } from "../auth/stores/projectStore";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:3080";

// A request that may run after the user switched project must name its workspace.
export function projectApiPath(
  path: string,
  workspaceId = useProjectStore.getState().activeProject?.project_id,
): string {
  if (workspaceId == null) throw new Error("An active workspace is required for this request.");
  return `/v1/workspaces/${workspaceId}${path}`;
}

// An error answer from the server.
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type RequestOptions<TInput> = {
  method: HttpMethod;
  path: string;
  body?: TInput;
  signal?: AbortSignal;
};

async function request<TOutput, TInput = undefined>({
  method,
  path,
  body,
  signal,
}: RequestOptions<TInput>): Promise<TOutput> {
  const token = useAuthStore.getState().token ?? undefined;
  const activeProjectId = useProjectStore.getState().activeProject?.project_id;

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(activeProjectId != null ? { "X-Project-Id": String(activeProjectId) } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  if (response.status === 401) {
    useAuthStore.getState().clearSession();
    useProjectStore.getState().clearProject();
    window.location.href = "/login";
    throw new Error("Session expired. Please log in again.");
  }

  if (!response.ok) {
    const message = await response.text();
    throw new HttpError(response.status, message || `Request failed: ${response.status}`);
  }

  if (response.status === 204) {
    return undefined as TOutput;
  }

  return (await response.json()) as TOutput;
}

export const http = {
  get<TOutput>(path: string) {
    return request<TOutput>({ method: "GET", path });
  },
  post<TOutput, TInput>(path: string, body: TInput, signal?: AbortSignal) {
    return request<TOutput, TInput>({ method: "POST", path, body, signal });
  },
  put<TOutput, TInput>(path: string, body: TInput, signal?: AbortSignal) {
    return request<TOutput, TInput>({ method: "PUT", path, body, signal });
  },
  patch<TOutput, TInput>(path: string, body: TInput) {
    return request<TOutput, TInput>({ method: "PATCH", path, body });
  },
  delete<TOutput>(path: string) {
    return request<TOutput>({ method: "DELETE", path });
  },
};

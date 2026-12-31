import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformPort } from "@/shared/domain/Transform/TransformPort";
import type { TransformParam } from "@/shared/domain/Transform/TransformParam";
import type { CompositeGraphDefinition } from "@/shared/domain/Transform/CompositeGraphDefinition";
import { http, projectApiPath } from "@/shared/api/http";
import type { TransformSummary } from "@/shared/domain/Transform/TransformSummary";

// ─── API ─────────────────────────────────────────────────────────────────────

// Item of GET /v1/workspaces/{id}/transforms: every transform the caller may
// use, their own and others' (decision 0014). Only the owner may edit.
export interface WorkspaceTransformSummary extends TransformSummary {
  owner_user_id: number;
}

export interface TransformDefinitionsResponse {
  transforms: TransformDefinition[];
}

// A published transform to fetch: that `version`, or the latest without one.
export interface TransformSelector {
  id: number;
  version?: number;
}

// Body of POST /transforms/resolve and /transforms/binaries.
export interface TransformSelectionRequest {
  transforms: TransformSelector[];
}

export interface TransformBinaryEnvelope {
  transform_id: number;
  version: number | null;
  wasm_base64: string;
}

export interface TransformBinary {
  transform_id: number;
  version?: number;
  bytes: Uint8Array;
}

export interface TransformBinariesResponse {
  binaries: TransformBinaryEnvelope[];
}

// ─── metadata_json parsing ────────────────────────────────────────────────────
//
// Neither the draft-bucket DTOs (Services/transform-drafts/TransformDraftsService.ts's
// TransformDraftDefinition) nor the published DTO (TransformDto) carry
// structured `ports`/`params`/`graph_definition` fields anymore — everything
// a transform's authored/introspected shape needs is embedded as a JSON
// string in `metadata_json` (`{name, description, ports, params}`, plus
// `graph` for a composite). This mirrors
// backend/api/src/transform_drafts/processor/transform_metadata.rs's
// PortMetadataJson/ParamMetadataJson exactly on the wire (`order` not
// `port_order`/`param_order`, `default`/`min`/`max` not `default_value`/
// `min_value`/`max_value`, no id field at all — ports/params are derived
// on the fly at compile/validate time, never persisted with an id).
//
// TransformPort/TransformParam (domain/Transform/) intentionally keep their
// existing port_id/port_order/param_id/param_order/default_value/min_value/
// max_value shape unchanged here, since editor-agent's surface
// (GraphCompiler.ts, canvas-panel.tsx, node-details-modal.tsx,
// transform-details-modal.tsx) already depends on exactly that shape and
// this pass is Creator-surface-only. This function is the one place that
// bridges old shape / new wire format: port_id/param_id are synthesized as
// a stable-per-response array index. This is no less stable than what
// existed before — CompositeGraphDefinition.ts's own doc comment already
// documents port_id as "reassigned on every republish," so a consumer
// matching on it was never guaranteed cross-publish stability, only
// stability within one fetched snapshot, which this preserves. See this
// file's note in the final report for the cross-surface follow-up this
// implies (a real, persisted port_id has no HTTP path back to the frontend
// anymore on either controller).
interface PortMetadataJson {
  name: string;
  direction: "input" | "output";
  order: number;
  description?: string | null;
  kind: "program" | "sidechain";
  cardinality: "single" | "many";
}

interface ParamMetadataJson {
  name: string;
  order: number;
  default: number;
  min?: number | null;
  max?: number | null;
  description?: string | null;
}

interface TransformMetadataJson {
  name?: string;
  description?: string | null;
  ports?: PortMetadataJson[];
  params?: ParamMetadataJson[];
  graph?: CompositeGraphDefinition;
}

export function parseTransformMetadata(metadataJson: string | null | undefined): {
  ports: TransformPort[];
  params: TransformParam[];
  graph_definition?: CompositeGraphDefinition;
} {
  if (!metadataJson) return { ports: [], params: [] };
  try {
    const parsed = JSON.parse(metadataJson) as TransformMetadataJson;
    const ports: TransformPort[] = (parsed.ports ?? []).map((p, i) => ({
      port_id: i,
      name: p.name,
      direction: p.direction,
      port_order: p.order,
      description: p.description ?? undefined,
      kind: p.kind,
      cardinality: p.cardinality,
    }));
    const params: TransformParam[] = (parsed.params ?? []).map((p, i) => ({
      param_id: i,
      name: p.name,
      param_order: p.order,
      default_value: p.default,
      min_value: p.min ?? undefined,
      max_value: p.max ?? undefined,
      description: p.description ?? undefined,
    }));
    return { ports, params, graph_definition: parsed.graph };
  } catch {
    return { ports: [], params: [] };
  }
}

// Shape actually returned by GET /transforms/{id}, POST /transforms/resolve
// and publish (transforms_controller.rs's TransformDto) — no
// ports/params/graph_definition/is_validated at the top level; ports/params/
// graph derive from metadata_json. `published` isn't present either,
// pre-existing and unrelated to this reshape (see final report) — left as-is
// (always undefined at runtime), not introduced or fixed here.
export type TransformDefinitionResponse = Omit<
  TransformDefinition,
  "ports" | "params" | "graph_definition" | "version"
> & {
  metadata_json?: string | null;
  version?: number | null;
};

export function normalizeTransformDefinition(response: TransformDefinitionResponse): TransformDefinition {
  const { ports, params, graph_definition } = parseTransformMetadata(response.metadata_json);
  return { ...response, version: response.version ?? undefined, ports, params, graph_definition };
}

export async function apiGetTransformSummaries(): Promise<WorkspaceTransformSummary[]> {
  const response = await http.get<{ transforms: WorkspaceTransformSummary[] }>(projectApiPath("/transforms"));
  return response.transforms;
}

// "The store" — transforms that have actually been published at least once
// (GET /v1/workspaces/{id}/transforms/published), as opposed to every
// transform the caller can use (drafts included) from apiGetTransformSummaries
// above. This is what the composite canvas offers as draggable leaves — an
// unpublished draft has no resolvable artifact yet.
export async function apiGetPublishedTransformSummaries(): Promise<TransformSummary[]> {
  const response = await http.get<{ transforms: TransformSummary[] }>(projectApiPath("/transforms/published"));
  return response.transforms;
}

// The latest published definition, or the one at `version`.
export async function apiGetTransformDefinition(transform_id: number, version?: number): Promise<TransformDefinition> {
  const query = version == null ? "" : `?version=${version}`;
  const response = await http.get<TransformDefinitionResponse>(`/transforms/${transform_id}${query}`);
  return normalizeTransformDefinition(response);
}

export async function apiResolveTransformDefinitions(transform_ids: number[]): Promise<TransformDefinition[]> {
  const response = await http.post<TransformDefinitionsResponse, TransformSelectionRequest>(
    `/transforms/resolve`,
    { transforms: transform_ids.map((id) => ({ id })) }
  );
  return response.transforms.map(normalizeTransformDefinition);
}

export function decodeBase64Binary(encoded: string): Uint8Array {
  const decoded = atob(encoded);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) {
    bytes[i] = decoded.charCodeAt(i);
  }
  return bytes;
}

export async function apiFetchTransformBinaries(request: TransformSelectionRequest): Promise<TransformBinariesResponse> {
  return http.post<TransformBinariesResponse, TransformSelectionRequest>(
    `/transforms/binaries`,
    request
  );
}

// The pre-compiled .wasm of each requested transform that has one; the
// frontend never compiles. Composites have no binary and are omitted.
export async function apiGetTransformBinaries(transforms: TransformSelector[]): Promise<TransformBinary[]> {
  const response = await apiFetchTransformBinaries({ transforms });
  return response.binaries.map((binary) => ({
    transform_id: binary.transform_id,
    version: binary.version ?? undefined,
    bytes: decodeBase64Binary(binary.wasm_base64),
  }));
}

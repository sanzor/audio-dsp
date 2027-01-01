import { expect, type APIRequestContext } from "@playwright/test";
import { GAIN_SOURCE, sineWav } from "./audio";
import { signedInSession } from "./session";

// Test data made through the real API, as the signed-in user, so a spec can
// start from the state it tests instead of clicking its way there.

type FormDataParts = NonNullable<Parameters<APIRequestContext["post"]>[1]>["multipart"];
type Body = { data?: object; multipart?: FormDataParts };

async function send(request: APIRequestContext, method: "get" | "post" | "put" | "delete", url: string, body: Body = {}) {
  // Save compiles on the backend, which takes a while on a cold cargo cache.
  const response = await request[method](url, { headers: signedInSession().headers, timeout: 180_000, ...body });
  expect(response.ok(), `${method.toUpperCase()} ${url}: ${response.status()} ${await response.text()}`).toBeTruthy();
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

// ── Creator ──────────────────────────────────────────────────────────────

/** A primitive draft saved with the Gain source unless given another (Save compiles on the backend). */
export async function savedPrimitiveDraft(request: APIRequestContext, name: string, source = GAIN_SOURCE): Promise<number> {
  const draft = await send(request, "post", "/api/draft_transforms", { data: { name, kind: "primitive" } });
  await send(request, "put", `/api/draft_transforms/${draft.transform_id}/save`, { data: { source_code: source } });
  return draft.transform_id;
}

/** A composite draft wired Input -> each leaf in order -> Output (ports In/Out). */
export async function savedChainComposite(request: APIRequestContext, name: string, leafIds: number[]): Promise<number> {
  const draft = await send(request, "post", "/api/draft_transforms", { data: { name, kind: "composite" } });
  const leaves = leafIds.map((transform_id, i) => ({ node_id: i + 2, node_kind: "primitive", transform_id, position: { x: 200 * (i + 1), y: 150 } }));
  const outputId = leafIds.length + 2;
  const graph = {
    nodes: [
      { node_id: 1, node_kind: "input", name: "input_1", position: { x: 0, y: 150 } },
      ...leaves,
      { node_id: outputId, node_kind: "output", name: "output_1", position: { x: 200 * (leafIds.length + 1), y: 150 } },
    ],
    edges: [
      { from_node_id: 1, from_port: "signal", to_node_id: 2, to_port: "In" },
      ...leaves.slice(1).map((leaf) => ({ from_node_id: leaf.node_id - 1, from_port: "Out", to_node_id: leaf.node_id, to_port: "In" })),
      { from_node_id: outputId - 1, from_port: "Out", to_node_id: outputId, to_port: "signal" },
    ],
  };
  await send(request, "put", `/api/draft_transforms/${draft.transform_id}/save`, { data: { graph_definition: graph } });
  return draft.transform_id;
}

/** Saves a composite draft's graph. */
export async function saveDraftGraph(request: APIRequestContext, id: number, graph: object) {
  await send(request, "put", `/api/draft_transforms/${id}/save`, { data: { graph_definition: graph } });
}

/** A composite draft's stored graph. */
export async function draftGraph(request: APIRequestContext, id: number) {
  return JSON.parse((await send(request, "get", `/api/draft_transforms/${id}`)).metadata_json);
}

export async function draftSource(request: APIRequestContext, id: number): Promise<string> {
  return (await send(request, "get", `/api/draft_transforms/${id}`)).source_code;
}

export async function publish(request: APIRequestContext, id: number, kind: "primitive" | "composite") {
  await send(request, "post", `/api/draft_transforms/${id}/publish`, { data: { kind } });
}

/** A seeded catalog transform's id, looked up by name. */
export async function seededTransformId(request: APIRequestContext, name: string): Promise<number> {
  const { transforms } = await send(request, "get", `${signedInSession().workspaceUrl}/transforms`);
  const found = (transforms as { transform_id: number; name: string }[]).find((t) => t.name === name);
  expect(found, `seed data should provide the ${name} transform`).toBeTruthy();
  return found!.transform_id;
}

/** A published transform as the catalog returns it: the latest version, or the one asked for. */
export async function publishedTransform(request: APIRequestContext, id: number, version?: number) {
  return send(request, "get", `/api/transforms/${id}${version == null ? "" : `?version=${version}`}`);
}

export async function publishedBinary(request: APIRequestContext, id: number, version: number): Promise<string> {
  const { binaries } = await send(request, "post", "/api/transforms/binaries", { data: { transforms: [{ id, version }] } });
  expect(binaries).toHaveLength(1);
  expect(binaries[0].version).toBe(version);
  return binaries[0].wasm_base64;
}

// ── Editor ───────────────────────────────────────────────────────────────

/** A 20 s sine track with one region set, one full-length region and an empty graph. Returns the track id. */
export async function trackWithRegionGraph(request: APIRequestContext, trackName: string, regionName: string): Promise<number> {
  const url = signedInSession().workspaceUrl;
  const track = await send(request, "post", `${url}/tracks/add-track-multi`, {
    multipart: {
      name: trackName,
      extension: "wav",
      samples: { name: "samples.wav", mimeType: "audio/wav", buffer: sineWav(20) },
    },
  });
  const set = await send(request, "post", `${url}/region-sets/create`, { data: { name: `${regionName}-set`, trackId: track.track_id } });
  const withRegion = await send(request, "post", `${url}/regions/add`, {
    data: { regionSetId: set.id ?? set.regionSetId, startTime: 0, endTime: 20, name: regionName },
  });
  const region = withRegion.regions[0];
  await send(request, "post", `${url}/graphs/create`, {
    data: { name: `${regionName}-graph`, region_id: region.regionId ?? region.region_id },
  });
  return track.track_id;
}

/** Like trackWithRegionGraph, with one graph for each name, all in the region set `<trackName>-set`. */
export async function trackWithRegionGraphs(request: APIRequestContext, trackName: string, regionNames: string[]): Promise<number> {
  const url = signedInSession().workspaceUrl;
  const track = await send(request, "post", `${url}/tracks/add-track-multi`, {
    multipart: {
      name: trackName,
      extension: "wav",
      samples: { name: "samples.wav", mimeType: "audio/wav", buffer: sineWav(20) },
    },
  });
  const set = await send(request, "post", `${url}/region-sets/create`, { data: { name: `${trackName}-set`, trackId: track.track_id } });
  const length = 20 / regionNames.length;
  for (const [i, name] of regionNames.entries()) {
    const withRegion = await send(request, "post", `${url}/regions/add`, {
      data: { regionSetId: set.id ?? set.regionSetId, startTime: i * length, endTime: (i + 1) * length, name },
    });
    const region = withRegion.regions.find((r: { name: string }) => r.name === name);
    await send(request, "post", `${url}/graphs/create`, {
      data: { name: `${name}-graph`, region_id: region.regionId ?? region.region_id },
    });
  }
  return track.track_id;
}

export async function removeTrack(request: APIRequestContext, trackId: number) {
  await send(request, "delete", `${signedInSession().workspaceUrl}/tracks/remove?track_id=${trackId}`);
}

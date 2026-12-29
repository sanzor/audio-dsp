import { readFileSync } from "node:fs";

// The token and workspace the browser is signed in with, as saved by
// auth.setup.ts, so specs can call the API as the same user.
export function signedInSession() {
  const saved = JSON.parse(readFileSync(new URL("../.auth/user.json", import.meta.url), "utf8")) as {
    origins: { localStorage: { name: string; value: string }[] }[];
  };
  const entries = saved.origins.flatMap((origin) => origin.localStorage);
  const stored = (key: string) => JSON.parse(entries.find((entry) => entry.name === key)!.value).state;
  return {
    workspaceUrl: `/api/v1/workspaces/${stored("audio-dsp-project").activeProject.project_id}`,
    headers: { Authorization: `Bearer ${stored("audio-dsp-auth").token}` },
  };
}

// A name no earlier run used. Everything a spec creates starts with `e2e-`
// so `just db-clean-e2e` can remove it from a local database.
export const uniqueName = (what: string) => `e2e-${what}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

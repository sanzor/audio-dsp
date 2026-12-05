#!/usr/bin/env python3
import io
import json
import math
import struct
import subprocess
import wave
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PSQL = ROOT_DIR / "scripts" / "db_psql.sh"


TRACK_SEEDS = [
    # Default Project (admin)
    {
        "project_name": "Default Project",
        "name": "Kick Drum",
        "duration_seconds": 0.40,
        "frequency_hz": 60.0,
    },
    {
        "project_name": "Default Project",
        "name": "Snare Hit",
        "duration_seconds": 0.30,
        "frequency_hz": 200.0,
    },
    {
        "project_name": "Default Project",
        "name": "Hi-Hat",
        "duration_seconds": 0.20,
        "frequency_hz": 8000.0,
    },
    # Canonical Audio Lab (test user)
    {
        "project_name": "Canonical Audio Lab",
        "name": "A440 Reference",
        "duration_seconds": 0.35,
        "frequency_hz": 440.0,
        "seed_region_hierarchy": True,
    },
    {
        "project_name": "Canonical Audio Lab",
        "name": "A880 Reference",
        "duration_seconds": 0.35,
        "frequency_hz": 880.0,
    },
    {
        "project_name": "Canonical Audio Lab",
        "name": "Taylor Swift",
        "duration_seconds": 180.0,
        "source_path": "samples/Taylor Swift - The Fate of Ophelia (Official Music Video).mp3",
        "seed_region_hierarchy": True,
        "region_set_name": "Taylor Swift Region Set",
        "region_name": "Taylor Swift Region",
    },
    {
        "project_name": "Canonical Audio Lab",
        "name": "Leave No Man Behind",
        "duration_seconds": 180.0,
        "source_path": "samples/Black Hawk Down Soundtrack - Leave No Man Behind by Hans Zimmer.mp3",
        "seed_region_hierarchy": True,
        "region_set_name": "Leave No Man Behind Region Set",
        "region_name": "Leave No Man Behind Region",
    },
    {
        "project_name": "Canonical Audio Lab",
        "name": "Steel for Humans",
        "duration_seconds": 180.0,
        "source_path": "samples/The Witcher 3 Wild Hunt OST -Steel For Humans HQ Extended Lyrics.mp3",
        "seed_region_hierarchy": True,
        "region_set_name": "Steel for Humans Region Set",
        "region_name": "Steel for Humans Region",
    },
    # Mix Review Sandbox (test user)
    {
        "project_name": "Mix Review Sandbox",
        "name": "C4 Pad",
        "duration_seconds": 0.50,
        "frequency_hz": 261.63,
    },
    # Regression Pack (test user)
    {
        "project_name": "Regression Pack",
        "name": "Low E Pulse",
        "duration_seconds": 0.45,
        "frequency_hz": 82.41,
    },
]


def run_psql(*args: str, stdin: str | None = None) -> str:
    proc = subprocess.run(
        ["bash", str(DB_PSQL), *args],
        input=stdin,
        text=True,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or "psql command failed")
    return proc.stdout


def scalar(sql: str) -> str:
    return run_psql("-tAc", sql).strip()


def table_exists(table_name: str) -> bool:
    result = scalar(f"SELECT to_regclass('public.{table_name}') IS NOT NULL;")
    return result == "t"


def column_exists(table_name: str, column_name: str) -> bool:
    result = scalar(
        f"""
SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = '{table_name}'
      AND column_name = '{column_name}'
);
"""
    )
    return result == "t"


def generate_wav_bytes(frequency_hz: float, duration_seconds: float) -> bytes:
    sample_rate = 22050
    sample_count = int(sample_rate * duration_seconds)
    pcm = bytearray()

    for index in range(sample_count):
        t = index / sample_rate
        sample = int(0.35 * 32767 * math.sin(2 * math.pi * frequency_hz * t))
        pcm.extend(struct.pack("<h", sample))

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(bytes(pcm))

    return buffer.getvalue()


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def ensure_seed_users_exist() -> None:
    for email in ("admin@gmail.com", "test@gmail.com"):
        user_id = scalar(f"SELECT user_id::text FROM users WHERE email = '{email}' LIMIT 1;")
        if not user_id:
            raise RuntimeError(f"Seed user '{email}' was not found. Run users.sql first.")


def workspace_id_for(name: str) -> int:
    workspace_id = scalar(
        f"SELECT workspace_id::text FROM workspaces WHERE name = '{name}' ORDER BY workspace_id LIMIT 1;"
    )
    if not workspace_id:
        raise RuntimeError(f"Seed workspace '{name}' was not found. Run the workspace seed first.")
    return int(workspace_id)


def has_track_storage_table() -> bool:
    return table_exists("track_storage")


def default_graph_state_json() -> str:
    source_node: dict[str, object] = {
        "id": -1,
        "nodeType": "source",
        "transformId": None,
        "position": {"x": 0, "y": 140},
        "params": {},
    }

    middle_nodes: list[dict[str, object]] = []
    edges: list[dict[str, object]] = []

    if table_exists("transform") and table_exists("transform_port"):
        gain_id = scalar(
            """
SELECT transform_id::text
FROM transform
WHERE name = 'Gain'
ORDER BY transform_id
LIMIT 1;
"""
        )
        low_pass_id = scalar(
            """
SELECT transform_id::text
FROM transform
WHERE name = 'Low-Pass Filter'
ORDER BY transform_id
LIMIT 1;
"""
        )
        gain_out_port_id = scalar(
            """
SELECT tp.port_id::text
FROM transform_port tp
JOIN transform t ON t.transform_id = tp.transform_id
WHERE t.name = 'Gain'
  AND tp.direction = 'output'
ORDER BY tp.port_order
LIMIT 1;
"""
        )
        low_pass_in_port_id = scalar(
            """
SELECT tp.port_id::text
FROM transform_port tp
JOIN transform t ON t.transform_id = tp.transform_id
WHERE t.name = 'Low-Pass Filter'
  AND tp.direction = 'input'
ORDER BY tp.port_order
LIMIT 1;
"""
        )

        if gain_id and low_pass_id:
            middle_nodes = [
                {
                    "id": 1,
                    "nodeType": "default",
                    "transformId": int(gain_id),
                    "position": {"x": 200, "y": 140},
                    "params": {"gain": 1.0},
                },
                {
                    "id": 2,
                    "nodeType": "default",
                    "transformId": int(low_pass_id),
                    "position": {"x": 460, "y": 140},
                    "params": {"cutoffHz": 1200.0},
                },
            ]

            if gain_out_port_id and low_pass_in_port_id:
                edges = [
                    {
                        "id": 1,
                        "fromNodeId": 1,
                        "toNodeId": 2,
                        "fromPortId": int(gain_out_port_id),
                        "toPortId": int(low_pass_in_port_id),
                    }
                ]

    sink_x = 700 if middle_nodes else 400
    sink_node: dict[str, object] = {
        "id": -2,
        "nodeType": "sink",
        "transformId": None,
        "position": {"x": sink_x, "y": 140},
        "params": {},
    }

    return json.dumps(
        {
            "schemaVersion": 1,
            "nodes": [source_node, *middle_nodes, sink_node],
            "edges": edges,
        },
        separators=(",", ":"),
    )


def ensure_default_graph_for_region(region_id: int) -> None:
    if not table_exists("graphs"):
        return

    if column_exists("graphs", "graph_state"):
        graph_state = default_graph_state_json()
        graph_sql = f"""
INSERT INTO graphs (region_id, name, graph_state, version, updated_at)
VALUES (
  {region_id},
  'Seed Graph',
  $seed_graph${graph_state}$seed_graph$::jsonb,
  1,
  now()
)
ON CONFLICT (region_id) DO UPDATE
SET
  name = EXCLUDED.name,
  graph_state = EXCLUDED.graph_state,
  version = 1,
  updated_at = now();
"""
    else:
        graph_sql = f"""
INSERT INTO graphs (region_id, name)
VALUES ({region_id}, 'Seed Graph')
ON CONFLICT (region_id) DO UPDATE
SET name = EXCLUDED.name;
"""

    run_psql("-v", "ON_ERROR_STOP=1", "-c", graph_sql)


def ensure_region_hierarchy_for_track(
    track_id: int,
    region_set_name: str = "Seed Region Set",
    region_name: str = "Seed Region",
) -> None:
    region_set_name_sql = sql_literal(region_set_name)
    region_name_sql = sql_literal(region_name)
    region_set_sql = f"""
INSERT INTO region_sets (track_id, name, track_length_seconds)
SELECT
  t.track_id,
  {region_set_name_sql},
  t.length_seconds
FROM tracks t
WHERE t.track_id = {track_id}
  AND NOT EXISTS (
    SELECT 1
    FROM region_sets rs
    WHERE rs.track_id = t.track_id
      AND rs.name = {region_set_name_sql}
  );
"""
    run_psql("-v", "ON_ERROR_STOP=1", "-c", region_set_sql)

    region_set_id = scalar(
        f"""
SELECT region_set_id::text
FROM region_sets
WHERE track_id = {track_id}
  AND name = {region_set_name_sql}
ORDER BY region_set_id
LIMIT 1;
"""
    )
    if not region_set_id:
        raise RuntimeError(f"Failed to resolve seeded region set for track_id={track_id}.")

    region_sql = f"""
INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
SELECT
  {region_set_id},
  {region_name_sql},
  0.00,
  LEAST(
    COALESCE((SELECT track_length_seconds FROM region_sets WHERE region_set_id = {region_set_id}), 0.25),
    0.25
  )
WHERE NOT EXISTS (
  SELECT 1
  FROM regions r
  WHERE r.region_set_id = {region_set_id}
    AND r.name = {region_name_sql}
);
"""
    run_psql("-v", "ON_ERROR_STOP=1", "-c", region_sql)

    region_id = scalar(
        f"""
SELECT region_id::text
FROM regions
WHERE region_set_id = {region_set_id}
  AND name = {region_name_sql}
ORDER BY region_id
LIMIT 1;
"""
    )
    if region_id:
        ensure_default_graph_for_region(int(region_id))


def seed_is_available(seed: dict[str, object]) -> bool:
    # samples/ is untracked (local-only audio), so a fresh clone has none of
    # these files. Those seeds are skipped rather than failing the run.
    source_path = seed.get("source_path")
    if not source_path:
        return True
    if (ROOT_DIR / str(source_path)).is_file():
        return True
    print(f"Skipping seed '{seed['name']}': local sample not found at {source_path}")
    return False


def track_payload_for_seed(seed: dict[str, object]) -> tuple[bytes, str, float]:
    duration_seconds = float(seed["duration_seconds"])
    source_path = seed.get("source_path")
    if source_path:
        audio_path = ROOT_DIR / str(source_path)
        if not audio_path.is_file():
            raise RuntimeError(f"Seed audio file was not found: {audio_path}")

        extension = audio_path.suffix.lstrip(".").lower()
        if not extension:
            raise RuntimeError(f"Seed audio file has no extension: {audio_path}")

        return audio_path.read_bytes(), extension, duration_seconds

    return (
        generate_wav_bytes(
            float(seed["frequency_hz"]),
            duration_seconds,
        ),
        "wav",
        duration_seconds,
    )


def upsert_track(seed: dict[str, object], use_track_storage: bool) -> None:
    workspace_id = workspace_id_for(str(seed["project_name"]))
    audio_bytes, extension, duration_seconds = track_payload_for_seed(seed)
    audio_hex = audio_bytes.hex()
    track_name_sql = sql_literal(str(seed["name"]))
    extension_sql = sql_literal(extension)

    if use_track_storage:
        track_insert_sql = f"""
INSERT INTO tracks (name, extension, length_seconds, workspace_id)
SELECT
  {track_name_sql},
  {extension_sql},
  {duration_seconds:.2f},
  {workspace_id}
WHERE NOT EXISTS (
  SELECT 1 FROM tracks WHERE name = {track_name_sql} AND workspace_id = {workspace_id}
);
"""
        run_psql("-v", "ON_ERROR_STOP=1", "-c", track_insert_sql)
        track_id = scalar(
            f"SELECT track_id::text FROM tracks WHERE name = {track_name_sql} AND workspace_id = {workspace_id} LIMIT 1;"
        )
        if not track_id:
            raise RuntimeError(
                f"Failed to resolve track_id for seed '{seed['name']}' in project '{seed['project_name']}'."
            )

        storage_sql = f"""
INSERT INTO track_storage (track_id, data)
VALUES ({track_id}, decode('{audio_hex}', 'hex'))
ON CONFLICT (track_id) DO UPDATE SET data = EXCLUDED.data;
"""
        run_psql("-v", "ON_ERROR_STOP=1", stdin=storage_sql)
    else:
        # Legacy schema: canonical_audio lives directly on tracks
        legacy_track_sql = f"""
INSERT INTO tracks (name, extension, length_seconds, canonical_audio, workspace_id)
SELECT
  {track_name_sql},
  {extension_sql},
  {duration_seconds:.2f},
  decode('{audio_hex}', 'hex'),
  {workspace_id}
WHERE NOT EXISTS (
  SELECT 1 FROM tracks WHERE name = {track_name_sql} AND workspace_id = {workspace_id}
);
"""
        run_psql("-v", "ON_ERROR_STOP=1", stdin=legacy_track_sql)
        track_id = scalar(
            f"SELECT track_id::text FROM tracks WHERE name = {track_name_sql} AND workspace_id = {workspace_id} LIMIT 1;"
        )
        if not track_id:
            raise RuntimeError(
                f"Failed to resolve track_id for seed '{seed['name']}' in project '{seed['project_name']}'."
            )

    if seed.get("seed_region_hierarchy"):
        ensure_region_hierarchy_for_track(
            int(track_id),
            str(seed.get("region_set_name", "Seed Region Set")),
            str(seed.get("region_name", "Seed Region")),
        )


def main() -> None:
    ensure_seed_users_exist()
    use_track_storage = has_track_storage_table()
    seeds = [seed for seed in TRACK_SEEDS if seed_is_available(seed)]
    for track_seed in seeds:
        upsert_track(track_seed, use_track_storage)
    print(f"Seeded {len(seeds)} canonical tracks across all seed workspaces.")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Seed dev data for the `sources` / `source_storage` tables.

Mirrors db_seed_tracks.py's shape: a flat list of seed dicts, one row per
signal source, upserted by (name, owner_user_id). Sources belong to a user,
not a workspace (decision 0017). Reuses db_seed_tracks.py's
generic DB-seed helpers and its sine-wave WAV generator rather than
duplicating them, since importing it has no side effects (TRACK_SEEDS is
just a module-level list; nothing runs until main() is called under
`if __name__ == "__main__"`).
"""
from db_seed_tracks import (
    generate_wav_bytes,
    run_psql,
    scalar,
    sql_literal,
)
from sample_audio import stem_wav, wav_seconds


SOURCE_SEEDS = [
    # admin
    {
        "owner_email": "admin@gmail.com",
        "name": "Warm-Up Tone",
        "duration_seconds": 0.50,
        "frequency_hz": 220.0,
    },
    {
        "owner_email": "admin@gmail.com",
        "name": "Calibration Sweep",
        "duration_seconds": 0.30,
        "frequency_hz": 1000.0,
    },
    # test user: loops to try transforms on, then plain tones
    {
        "owner_email": "test@gmail.com",
        "name": "Drum Loop",
        "stem": ("night-drive", "drums"),
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Bass Loop",
        "stem": ("night-drive", "bass"),
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Chord Loop",
        "stem": ("slow-tide", "chords"),
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Lead Loop",
        "stem": ("slow-tide", "lead"),
    },
    {
        "owner_email": "test@gmail.com",
        "name": "A440 Source",
        "duration_seconds": 0.40,
        "frequency_hz": 440.0,
    },
    {
        "owner_email": "test@gmail.com",
        "name": "A220 Source",
        "duration_seconds": 0.40,
        "frequency_hz": 220.0,
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Mix Reference Tone",
        "duration_seconds": 0.50,
        "frequency_hz": 300.0,
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Mix Check Tone",
        "duration_seconds": 0.50,
        "frequency_hz": 600.0,
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Regression Tone Low",
        "duration_seconds": 0.40,
        "frequency_hz": 100.0,
    },
    {
        "owner_email": "test@gmail.com",
        "name": "Regression Tone High",
        "duration_seconds": 0.40,
        "frequency_hz": 5000.0,
    },
]


def user_id_for(email: str) -> int:
    user_id = scalar(f"SELECT user_id::text FROM users WHERE email = {sql_literal(email)};")
    if not user_id:
        raise RuntimeError(f"Seed user '{email}' was not found. Run the user seed first.")
    return int(user_id)


def upsert_source(seed: dict[str, object]) -> None:
    owner_user_id = user_id_for(str(seed["owner_email"]))
    if "stem" in seed:
        audio_bytes = stem_wav(*seed["stem"])
        duration_seconds = wav_seconds(audio_bytes)
    else:
        duration_seconds = float(seed["duration_seconds"])
        audio_bytes = generate_wav_bytes(float(seed["frequency_hz"]), duration_seconds)
    audio_hex = audio_bytes.hex()
    source_name_sql = sql_literal(str(seed["name"]))
    extension_sql = sql_literal("wav")

    source_insert_sql = f"""
INSERT INTO sources (name, extension, length_seconds, owner_user_id)
SELECT
  {source_name_sql},
  {extension_sql},
  {duration_seconds:.2f},
  {owner_user_id}
WHERE NOT EXISTS (
  SELECT 1 FROM sources WHERE name = {source_name_sql} AND owner_user_id = {owner_user_id}
);
"""
    run_psql("-v", "ON_ERROR_STOP=1", "-c", source_insert_sql)
    source_id = scalar(
        f"SELECT source_id::text FROM sources WHERE name = {source_name_sql} AND owner_user_id = {owner_user_id} LIMIT 1;"
    )
    if not source_id:
        raise RuntimeError(
            f"Failed to resolve source_id for seed '{seed['name']}' for '{seed['owner_email']}'."
        )

    storage_sql = f"""
INSERT INTO source_storage (source_id, storage_type, data)
VALUES ({source_id}, 'inline', decode('{audio_hex}', 'hex'))
ON CONFLICT (source_id) DO UPDATE SET data = EXCLUDED.data;
"""
    run_psql("-v", "ON_ERROR_STOP=1", stdin=storage_sql)


def main() -> None:
    for source_seed in SOURCE_SEEDS:
        upsert_source(source_seed)
    print(f"Seeded {len(SOURCE_SEEDS)} signal sources for the seed users.")


if __name__ == "__main__":
    main()

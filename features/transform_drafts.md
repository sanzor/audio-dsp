# Transform Drafts

A creator works on a transform as a draft and publishes it when it is ready for the editor surface. The full design is in `agents/transforms.md`; the rationale is in decisions 0002, 0010, 0011 and 0012.

## Lifecycle

- **Create** — starts a draft, primitive or composite.
- **Edit** — source in the Monaco editor for a primitive, a node graph for a composite. The draft's name and description are editable too.
- **Save** — a primitive is compiled in the same request; source, binary and metadata are stored together, or nothing is. A composite's graph is stored as is, without validation (KAN-13).
- **Try it** — runs the draft in the browser through the same worklet the editor uses, on a test tone, an uploaded source or the microphone.
- **Publish** — copies the saved draft into a new version of the transform. Never compiles. A composite's graph is validated here, and every leaf must be published.

## Rules

- Save never publishes; publish never compiles.
- Every publish adds a version (v1, v2, ...); earlier ones are kept unchanged and can be fetched by number. The name and description are the transform's, shared by all its versions.
- Nothing pins a version yet: composites and region graphs follow the latest, so a republish still changes what they play (KAN-29).
- Save overwrites the draft; there is no history, and concurrent edits are last-write-wins.
- A transform that was ever published can't be deleted.

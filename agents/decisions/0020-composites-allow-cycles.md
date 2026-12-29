# 0020: Composites may contain cycles (feedback)

- **Status:** Accepted
- **Date:** 2026-12-29
- **Answers:** the open question in roadmap item C6.

## Context

Validate-graph and publish accept a composite whose leaves form a cycle
(e.g. Mixer → Gain → back into Mixer). The compiler already runs such a
graph: the edge that closes the loop reads the previous block's output (a
one-block, 128-sample delay). It was open whether that is intended or a
validation gap. The user (single developer, 2026-12-29): complex transforms
will need feedback, so composites allow cycles.

## Decision

- A composite's leaf graph may contain cycles, including a leaf feeding
  itself. Validation and publish must keep accepting them; the Creator's
  Try it and the Editor's composite expansion run them with the one-block
  delay on the closing edge.
- C6's other checks stay: duplicate node ids, and leaves that are not on an
  Input → Output path, are still validation problems. Save should run the
  same checks as publish.

## Consequences

- No acyclic check is added; existing feedback tests stay.
- A feedback loop can grow without bound; output safety (finite-or-zero
  scrub and the output ceiling, invariants F2) is what keeps it from
  blowing up the speakers. Per-loop gain limits are not built.
- `docs/saas-roadmap.md` C6 updated.

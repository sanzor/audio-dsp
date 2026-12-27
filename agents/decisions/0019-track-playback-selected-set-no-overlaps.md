# 0019: Track playback uses the selected region set; regions in a set never overlap

- **Status:** Accepted
- **Date:** 2026-12-28
- **Answers:** roadmap item E4 (playing the track or a region set is dry), and
  the overlap part of E5.

## Context

A track has several region sets; each set has regions, each region has a
graph. Only the selected region's graph played; playing the track or a
region set played dry. What "play the track" means when there are several
sets, and what happens where regions overlap, were undefined. The user
(single developer, 2026-12-28) chose both answers below.

## Decision

- **Region sets are alternative versions (A/B).** Playing the track applies
  only the **selected** region set: each region's graph processes the track
  over that region's time range; time outside every region plays dry.
  Destructive apply (0018) renders the same thing: the selected set over the
  track.
- **Regions in one set never overlap.** Creating, resizing or pasting a
  region into a range another region of the same set already covers is
  rejected or moved to a free gap. Regions in different sets may overlap
  (only one set plays at a time).

## Consequences

- Editor playback schedules per-region graphs over the track timeline for
  the selected set (E4).
- Region create/update/paste enforce no-overlap within a set, in the backend
  as well as the UI (E5).
- Series or parallel stacking of region sets is not built.
- `docs/saas-roadmap.md` updated.

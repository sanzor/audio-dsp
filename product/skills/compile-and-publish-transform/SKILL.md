---
name: compile-and-publish-transform
description: Move a transform from source to a published, editor-usable artifact via save (which compiles) and publish.
---

# Skill: Creator / Compile And Publish Transform

Use this workflow when a transform should move from authored source to an editor-usable published artifact.

## Trigger

- creator source is ready to compile
- a transform version needs to be rebuilt or republished
- an AI-generated transform needs to go through the standard release path

## Checklist

1. Validate the transform input and metadata.
2. Save the draft; the backend compiles it in the same request.
3. Read the compiler errors if the save fails; nothing is stored in that case.
4. Fix source or metadata and save again.
5. Publish the saved draft.
6. Verify it becomes available in the editor-facing transform catalog.

## Repo touchpoints

- creator API flows
- backend draft save and publish (`backend/api/src/transform_drafts/`)
- transform metadata persistence
- editor transform catalog/discovery path

## Done when

- the transform compiles successfully
- the artifact is stored as a new immutable version (nothing pins one yet, so users of the transform follow the latest)
- the editor can discover the published transform

## Minimum verification

- the draft save succeeds
- published transform metadata is queryable
- editor-facing catalog includes the published transform

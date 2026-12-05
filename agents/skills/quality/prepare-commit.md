# Prepare a commit

Use immediately before creating a commit.

1. Review `git diff --check` and the staged/unstaged file list for unrelated changes.
2. Run `just quality-fast`; use `just quality` for release-affecting changes.
3. Do not add generated output, local environment files, credentials, or unrelated user changes to the commit.
4. State the gate result before committing.

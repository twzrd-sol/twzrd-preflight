# Releasing twzrd-preflight

Releases go through `.github/workflows/publish.yml`, started by hand on `main`.
It needs no one-time code per release: it publishes with npm Trusted Publishing
(OIDC), so no npm token needs to be stored anywhere.

Two jobs. `build` has no OIDC right: it checks the request, packs the tarball and
uploads it before any dependency or test code runs, then installs and tests.
`publish` runs after `build` passed, in the `npm-publish` environment, runs no
repository or dependency code, and publishes the uploaded tarball only if its
integrity is the one `build` recorded before the tests.

## One-time setup (the maintainer, once)

1. Create the `npm-publish` environment, limited to `main`:

   ```
   gh api -X PUT repos/twzrd-sol/twzrd-preflight/environments/npm-publish \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/twzrd-sol/twzrd-preflight/environments/npm-publish/deployment-branch-policies \
     -f name=main -f type=branch
   gh api repos/twzrd-sol/twzrd-preflight/environments/npm-publish/deployment-branch-policies --jq '.branch_policies[].name'
   ```

   The last line must print `main` and nothing else. Do this before the first run:
   `build` refuses unless the environment exists and allows `main` and nothing
   else, because a run that reached `publish` first would create the environment
   with no branch rule. That rule is the limit that also holds against a changed
   copy of the workflow on another branch.

   Optional: add a required reviewer to the environment (repository settings,
   Environments, npm-publish). Each publish then waits for one approval click in
   GitHub, which is not a one-time code.

2. On npmjs.com, signed in as a maintainer of `twzrd-preflight` (this step asks
   for the account's second factor once): package settings, Trusted Publisher,
   GitHub Actions, with organization `twzrd-sol`, repository `twzrd-preflight`,
   workflow `publish.yml`, environment `npm-publish`.

No repository-level or organization-level `NPM_TOKEN` should exist: one would be
readable from any branch, and the publish job would quietly use it instead of OIDC
(`secrets.NPM_TOKEN` falls back from the environment to the repository to the
organization). A token is only a fallback, and if used it belongs in the
`npm-publish` environment.

## Each release

1. Bump `version` in `package.json` and merge to `main`.
2. Start the workflow with the version and the full commit SHA of `main`:

   ```
   gh workflow run publish.yml -R twzrd-sol/twzrd-preflight --ref main \
     -f expected_version=X.Y.Z -f expected_commit=<40-character SHA>
   ```

   To ship exactly a tarball reviewed elsewhere, also pass
   `-f expected_content_sha256=<digest>`. The digest is the SHA-256 of the sorted
   `sha256sum` listing of every file in the unpacked tarball:

   ```
   mkdir x && tar -xzf twzrd-preflight-X.Y.Z.tgz -C x && cd x/package && \
     find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
   ```

   It does not depend on gzip, so it is the same for one set of files whichever
   npm packed them. The job prints it for every run.

`test/publish-workflow.test.mjs` pins the exact bytes of `publish.yml`: a change
to the workflow has to update `PUBLISH_YML_SHA256` in the same commit, after review.

The workflow refuses: a ref other than `main`, an `npm-publish` environment that
allows anything but `main`, a version or commit that differs
from the ones typed, a version npm already has or one below `latest`, a
tarball whose files differ from `package.json` `files` (plus `package.json` and
`LICENSE`, which npm always adds), and a content digest
other than the one typed. It installs without running install scripts, runs
`npm test` in `build` only, publishes the tarball `build` packed with
provenance, and then waits up to about ten minutes for the registry's integrity
to equal that tarball's and for `latest` to name the new version.

# Releasing twzrd-preflight

Releases go through `.github/workflows/publish.yml`, started by hand on `main`.
It needs no one-time code per release: it publishes with npm Trusted Publishing
(OIDC), so no npm token is stored anywhere.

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

   The last line must print `main` and nothing else.

2. On npmjs.com, signed in as a maintainer of `twzrd-preflight` (this step asks
   for the account's second factor once): package settings, Trusted Publisher,
   GitHub Actions, with organization `twzrd-sol`, repository `twzrd-preflight`,
   workflow `publish.yml`, environment `npm-publish`.

No repository-level `NPM_TOKEN` should exist: one would be readable from any branch.
A token is only a fallback, and if used it belongs in the `npm-publish` environment.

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

The job refuses: a ref other than `main`, a version or commit that differs
from the ones typed, a version npm already has or one below `latest`, a
tarball whose files differ from `package.json` `files`, and a content digest
other than the one typed. It installs without running install scripts, runs
`npm test`, publishes the tarball it packed with provenance, and then
requires the registry's integrity to equal that tarball's and `latest` to
name the new version.

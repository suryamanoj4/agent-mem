# Releasing Cairn

Cairn uses one version for the repository and all three published packages:
`@cairn-dev/core`, `@cairn-dev/opencode`, and `@cairn-dev/cli`. The current
release line is `0.1.0-alpha.2`.

The release workflow builds, checks, and packs artifacts. It never publishes on
a tag push. Publishing requires a manual `workflow_dispatch` run with
`publish: true` and the `NPM_TOKEN` repository secret.

## Before tagging

1. Update the version in:
   - `package.json`
   - `packages/core/package.json`
   - `packages/adapter-opencode/package.json`
   - `packages/adapter-cli/package.json`
   - the pinned `@cairn-dev/core` dependency in the two adapter packages
   - `CLI_VERSION` in `packages/adapter-cli/src/index.ts`
2. Update `CHANGELOG.md`.
3. Refresh the lockfile and verify the workspace:

   ```sh
   npm install --package-lock-only
   npm run check
   npm run pack:all
   ```

4. Inspect `dist-packages/` and confirm the tarballs contain `dist/`,
   `README.md`, and `LICENSE`, and that the CLI tarball includes `dist/bin.js`.
5. Run the smoke test in [README.md](../README.md#development) against a temp
   home:

   ```sh
   export CAIRN_HOME="$(mktemp -d)"
   node packages/adapter-cli/dist/bin.js status
   ```

6. Commit the release changes and push `main`:

   ```sh
   git add -A
   git commit -m "Release 0.1.0-alpha.2"
   git push origin main
   ```

## Tagging

Create the tag only when the release is ready. Do not create it as part of a
normal code change:

```sh
git tag -a v0.1.0-alpha.2 -m "cairn 0.1.0-alpha.2"
git push origin v0.1.0-alpha.2
```

The `Release` workflow runs on `v*` tags. It runs `npm ci`, `npm run check`, and
`npm run pack:all`, then uploads the tarballs as the `cairn-packages` artifact.
It does not publish.

## Publishing to npm

Publishing is deliberately manual:

1. Confirm the `NPM_TOKEN` secret exists in the repository and belongs to an
   account that can publish the `@cairn-dev` scope.
2. In GitHub Actions, open **Release**, choose **Run workflow**, select the
   release commit, set **publish** to `true`, and run it.
3. Approve the `npm-publish` environment if protection rules are configured.
4. The publish job verifies that `NPM_TOKEN` is present, then runs
   `npm run publish:all` in dependency order: core, opencode, cli. Each package
   is published with `--access public --tag next`, so the alpha does not become
   the `latest` dist-tag.

If the token is missing, the job fails before publishing anything. Tag pushes
can never publish.

### Manual fallback

If Actions is unavailable, publish from a clean checkout after `npm run check`
and `npm run pack:all`:

```sh
npm login
npm publish --workspace @cairn-dev/core --access public --tag next
npm publish --workspace @cairn-dev/opencode --access public --tag next
npm publish --workspace @cairn-dev/cli --access public --tag next
```

Publish core first: the adapters pin the exact core version. `--tag next` keeps
the alpha release off the `latest` dist-tag.

## After publishing

1. Verify the three versions on npm and install the CLI in a clean temporary
   directory.
2. Run `cairn --version` and `cairn status` with a temporary `CAIRN_HOME`.
3. Attach the `cairn-packages` artifact or paste the `CHANGELOG.md` section into
   the GitHub release.

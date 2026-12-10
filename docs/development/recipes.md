# Optional recipes

Recipes are opt-in source slices stored in the template's `recipes/` catalog. Initialization removes that catalog from
the derived project. The generic `scripts/recipes.mjs` command fetches only a selected recipe from the exact accepted
template alignment baseline, so unused recipe payloads do not remain in the project.

```sh
node scripts/recipes.mjs list
node scripts/recipes.mjs add RECIPE_ID
```

Commit the project before adding a recipe. The recipe command does not offer automatic removal; use Git to review and
revert additions if needed.

`list` and `add` use the template URL recorded in `.template/derivation.json` and the baseline in
`.template/alignment.json`. Pass `--source PATH_OR_URL` to use a local template checkout or HTTPS/SSH URL for that
command only. The local checkout must contain the exact baseline commit. Git uses the configured credential helper or
its native prompt; do not put credentials in URLs. If the usual source is unavailable, give the command an accessible
source explicitly.

The installed recipe index is `.template/recipes.json`. It records source revisions, copied-file hashes, Node dependency
declarations, Compose fragments, host service IDs, and the local guide path under `postInstall` when a recipe
provides one. Alignment may make newer recipes available but does not update installed recipes.

Adding a recipe refuses to overwrite an existing path or replace a conflicting Node dependency declaration. It adds
declared files, merges declared Node dependencies into existing `package.json` files, and renders optional service
fragments into marked sections in the selected stack Compose files. It does not run package managers or start services.
After adding, read the guide printed by the command for project-specific setup and checks.

Recipe additions are ordinary project changes. Review and commit them with Git; use Git to revert them if the project no
longer needs a recipe.

Recipe manifests use schema version 1. `recipes/catalog.json` lists each ID, description and manifest path. A manifest
lists `files` as `{ "source": "catalog path", "target": "project path" }` pairs, optional `nodeDependencies` entries
with a package manifest, dependency section, name and version, and an optional `compose` mapping from `dev`, `preview`
or `prod` to a target path declared in `files`. Write each Compose source as a YAML file with a top-level
`services:` mapping. The manager copies its services into the stack's marked section. Use paths relative to the
destination stack and keep any YAML anchors local to the service definitions. Optional runtime dependencies stay
outside the default workspace and its dependency-version table.

Use optional `devServices` to declare host services using the same entry format as
[the development service registry](../../deploy/dev/services.json). The installer appends them to
`deploy/dev/services.json` in manifest order and rejects IDs or window labels already in use. Developers can edit,
reorder, or remove those entries afterward. Run `pnpm exec oxfmt deploy/dev/services.json` before committing changes
to the registry.

Use the `@recipe/` prefix for scoped package names in the recipe workspace. Mark UTF-8 file entries with
`"projectScope": true` to replace that prefix in package manifests, imports, and guides when the recipe is added.
The installer also resolves that prefix in `nodeDependencies` names. The derived project's root package name
provides the scope, including when initialization used a custom `--scope`.

To ship one-time setup instructions, add their source and destination to `files` and set the optional `postInstall`
field to that same Markdown destination. Use `docs/development/recipe-setup/<recipe-id>.md`; describe the project
changes, choices, and checks needed after installation. Keep design and extension guidance in a separate
`docs/development/<recipe-id>.md` document, also included in `files`. The command prints the setup guide path after a
successful install. Developers and agents can apply its steps as needed.

Put TypeScript recipe packages under each recipe's `apps/` or `libs/` directory. They share a pnpm workspace,
lockfile, and TypeScript defaults under `recipes/`. The check runner stages that workspace in a temporary directory,
installs from its lock, and checks the selected package. The manager's tests cover file installation and Compose
rendering with local Git fixtures.

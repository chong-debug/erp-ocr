# Host development

- Run auth-server, core-server, their workers, and Vite from the checkout with automatic reload.
- Use an existing development MongoDB replica set or start the optional Docker replica set.
- Run from an initialized checkout so the project slug and port defaults are set.

## Start with Docker Infra

From the repository root:

```sh
scripts/dev.sh setup
deploy/dev/infra.sh up -d
# Alternative: (cd deploy/dev && docker compose up -d)
scripts/dev.sh run migrate status
scripts/dev.sh run migrate
scripts/dev.sh up
```

- Setup creates private service configs and a shared service key, preserves existing config values, and confirms before
  changing ownership of existing host config directories.
- `up` ensures the host services enabled in [services.json](services.json) and the `help` window exist in the tmux
  session, creating any that are missing. Use `Ctrl-b w` to switch windows and `Ctrl-b d` to detach.
- Tmux app windows remain open after a process exits. Press Enter at the prompt to restart that app; press Ctrl+C at the
  prompt to close its window. Run `scripts/dev.sh up` again to restore missing windows. `scripts/dev.sh run APP` runs
  directly in the current terminal and exits normally when stopped.
- `scripts/dev.sh down` closes the tmux session and reports the windows it stopped. It does not stop optional Docker
  infrastructure. Use `scripts/dev.sh run APP` to run an app in its own terminal.
- Vite proxies requests to the server ports in their configs.

## Register a host service

Add an entry under `services` in [services.json](services.json). Use a lowercase name with letters, digits, or
hyphens, starting with a letter. Use that name with `scripts/dev.sh run`.

| Field           | Behavior                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `command`       | Required array containing the executable and its arguments. `run` appends arguments supplied at the terminal. |
| `cwd`           | Working directory relative to the checkout. Defaults to the checkout root.                                    |
| `env`           | Environment values to set for this service. Use `${NAME}` to read an existing environment variable.           |
| `label`         | Optional tmux window name. Defaults to the service ID. Labels must be unique and `help` is reserved.          |
| `up`            | Set to `true` to include the service in `dev.sh up`. The first enabled entry opens a new tmux session.        |
| `requiresSetup` | Set to `true` if the service needs the files listed under `setupFiles`.                                       |
| `defaultArgs`   | Arguments to append when the caller passes none.                                                              |
| `task`          | Set to `true` for a command that only supports `run`, such as the migrator.                                   |

The launcher passes each argument directly to the command. Use a service-owned script if startup needs additional logic.
Run a registered service with `scripts/dev.sh run NAME` to verify it before adding it to the tmux session.

New sessions create windows in the order services appear in the file, followed by `help`. Reorder the entries to
change that order. An existing session keeps its current windows and only creates missing ones. Apply label, order, or
membership changes by restarting the development session, or update the open windows in tmux.

## Start with existing Infra

- Use an initialized checkout and run setup to create the host app configs:

  ```sh
  scripts/dev.sh setup
  ```

- Set matching MongoDB URLs and database names in the auth, core, and migrator configs. Ensure the host apps can reach
  the configured MongoDB URL.
- Check and apply migrations, then start the host apps:

  ```sh
  scripts/dev.sh run migrate status
  scripts/dev.sh run migrate
  scripts/dev.sh up
  ```

## Ports and environment

| Service     | Default port |
| ----------- | ------------ |
| Auth server | `3101`       |
| Core server | `3100`       |
| Vite        | `5180`       |
| MongoDB     | `27118`      |

- Copy `.env.example` to `.env` to override defaults; exported shell values take precedence.
- Set `CORE_PORT`, `AUTH_PORT`, and `MONGO_PORT` before setup. If changed later, update generated configs too.
- `WEB_DEV_PORT` is read when starting Vite.

## Data and linked worktrees

- From the main checkout, Compose stores configs and MongoDB data in `deploy/dev/volumes/`.
- For a linked worktree, use the wrapper so it resolves the shared volume directory:

  ```sh
  deploy/dev/infra.sh up -d
  deploy/dev/infra.sh down
  ```

- The wrapper supports a custom absolute `INFRA_DIR`, a distinct `PROJECT_NAME`, and free ports for a separate stack.
- `docker compose down` and the wrapper keep database files. Use `deploy/backup.sh dev` and
  `deploy/restore.sh dev deploy/dev/backups/<timestamp>` to back up or restore the shared replica set.
- From a worktree, backups are stored under the main checkout. Restore replaces every non-system database and requires
  explicit confirmation.

## Running apps independently

- Set `APP_VOLUMES_DIR` to the directory containing the app's `config.json`.
- Without it, apps use `./volumes` in their working directory.
- Set key and log paths explicitly in custom configs.

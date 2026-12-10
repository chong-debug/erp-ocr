# Authentication server instructions

Read root `AGENTS.md` and linked architecture, stack, conventions and development documentation.

- This app owns authentication accounts, credentials, provider links, sessions, refresh tokens and signing keys.
- Keep application user profiles, resource permissions and role assignments in core-server.
- Use the existing Koa, trest, DI, configuration, logging, lifecycle and SWC conventions.
- Liveness performs no dependency I/O; readiness checks MongoDB. Keep the migration startup guard.
- Never log or persist plaintext passwords or refresh tokens. Keep auth cookies HttpOnly and Secure by default.
- Follow root checks and run this app's applicable build and isolated integration tests.

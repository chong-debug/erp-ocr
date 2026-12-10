# API server instructions

Read root `AGENTS.md` and its linked architecture, stack, conventions and development documentation.

- Use Koa, trest and the agreed internal DI/config/logging/lifecycle packages. Keep controller wiring separate from
  application services. System probes are typed contracts and controllers, with shared handlers for root/API paths.
- Liveness performs no dependency I/O. Readiness checks MongoDB and returns 503 on dependency failure.
- Keep the database migration guard before application serving. Keep product-specific business collections outside
  this template skeleton.
- Share SWC decorator-metadata configuration across development, builds and tests. Verify production DI behavior
  when changing runtime build tooling; a successful declaration build is insufficient.
- Follow root checks and run the app's applicable build and real HTTP/Mongo tests.

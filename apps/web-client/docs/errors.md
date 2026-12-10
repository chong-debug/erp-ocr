# API error presentation

Follow the [API error policy](../../../docs/design/error-handling.md) and the shared
[error contracts](../../../libs/contract/src/shared/errors.ts). This guide covers the web client's presentation rules.

- Show mutation failures in a Sonner toast. Attach field-validation messages beside their inputs without also showing
  a generic toast.
- Show data-fetch failures in the affected UI element, with a retry action when useful. Query errors do not trigger a
  global toast.
- Localize known service codes with their message template and typed details. Otherwise select localized copy by HTTP
  status. Treat network failures as connection issues; treat request-preparation and response-parsing failures as
  implementation problems that direct users to their system administrator.
- Offer a copy action with localized text and safe diagnostics: category, pathname, HTTP status, service code and
  correlation ID. Exclude query parameters, response bodies and raw client exceptions.
- Do not display raw server messages as general UI text.

The client error parser and diagnostics live in [`api/errors.ts`](../src/api/errors.ts); mutation toast behavior lives
in [`apiErrors.tsx`](../src/notifications/apiErrors.tsx).

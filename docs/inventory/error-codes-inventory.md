# API error code inventory

Application codes are defined by their owning service in the contract schemas: auth-server in
[`libs/contract/src/auth/errors.ts`](../../libs/contract/src/auth/errors.ts) and core-server in
[`libs/contract/src/core/errors.ts`](../../libs/contract/src/core/errors.ts). Generic HTTP failures have no code.

Use a code only for a stable application condition requiring distinct client behavior or localized copy. Do not
change or reuse a published code. Details are typed per code and must not contain secrets.

| Service | Code                                    | Meaning                                                            |
| ------- | --------------------------------------- | ------------------------------------------------------------------ |
| Auth    | `auth.invalid_credentials`              | Local login failed, including an inactive or unlinked account      |
| Auth    | `auth.session_expired`                  | A supplied refresh session cannot be rotated                       |
| Auth    | `auth.local_account_exists`             | Internal local-account creation conflicts with an existing account |
| Auth    | `auth.provisioning_request_conflict`    | A provisioning request ID was reused with different details        |
| Core    | `core.username_already_exists`          | User creation conflicts with an existing username                  |
| Core    | `core.provisioning_request_conflict`    | Core translated an auth provisioning request conflict              |
| Core    | `core.profile_already_linked`           | An existing profile prevents provisioning                          |
| Core    | `core.last_active_global_administrator` | An operation would remove the final active global administrator    |
| Core    | `core.self_user_removal`                | The caller attempts to deactivate or delete their own user         |

# Project discovery

After initialization, use discovery to agree on the product direction and a first implementation unit.
Read the repository guidance first. Follow the knowledge ownership and handoff rules in [documentation standards](../documentation.md).
Discovery ends with a plan for user review. Do not implement product code, install dependencies, change the stack,
transfer production data or switch traffic as part of this workflow.

## Discussion process

- Inspect available material before asking questions that it can answer. Treat reference repositories as read-only.
- Explain the current understanding, distinguish evidence from assumptions, and identify conflicting requirements.
- Ask focused questions in small batches. Allow an incomplete idea; investigate only enough to support the next decision.
- Discuss users, core journeys, domain rules, first-release scope, exclusions and relevant operational constraints.
- Map needs onto the existing architecture. Identify gaps and propose options; additions or changes to libraries,
  supported majors and architecture require explicit agreement.
- Keep unresolved questions visible. Avoid inventing requirements or generating a large speculative backlog.

## Existing products

- Inventory source repositories, responsibilities, technologies, deployment relationships and external integrations.
  Existing repository boundaries are evidence, not a required target structure.
- Establish user-visible behavior, business rules, API consumers, data ownership and compatibility requirements.
  Separate observed behavior from documented intent and user-confirmed requirements.
- Agree on what to preserve, improve or retire. Map capabilities to the template rather than copying the old stack.
- Propose incremental migration units and explain how old and new systems would coexist.
- Assess production data separately: conversion, identifiers, validation, reconciliation, cutover and rollback.
  Feature migration does not authorize production data transfer or operational changes.
- Highlight capabilities outside the current topology and unresolved stack decisions before estimating implementation.

## New products

- Clarify intended users, their problem, the main journey and what would make a first release useful.
- Identify domain concepts, business rules and explicit exclusions.
- Discuss permissions, integrations, languages, deployment and other constraints when relevant to the product.
- Identify uncertainties needing investigation or a prototype; propose those as separate reviewable work.
- Recommend a small end-to-end feature with observable acceptance criteria.

## Review outcome

Prepare a concise plan containing:

- Product understanding: users, core journeys, domain rules, agreed scope and exclusions.
- Evidence, assumptions and unresolved questions, including decisions blocking implementation.
- Proposed architecture mapping and any additions needing agreement.
- For migration, capability mapping, compatibility needs, coexistence and data migration considerations.
- Proposed first implementation unit: scope, acceptance criteria, verification, dependencies and material risks.
- A short sequence of subsequent units where useful, without speculative task-level detail.

Record settled product knowledge in project documentation as it becomes clear; keep tentative proposals and the active
plan in the local handoff managed under [documentation standards](../documentation.md). Documentation must stand on its own without access to
reference repositories or supplied material. Reuse existing project documents rather than creating empty specifications.
Stop for review after presenting the plan. Start implementation only after the user instructs you to proceed with an
agreed unit; do not treat approval of a product direction as approval of every future migration or operational action.

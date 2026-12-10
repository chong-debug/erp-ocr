# Translation workflow

The client uses Lingui extraction and PO catalogs compiled by its Vite plugin. Define messages in the component or
page that owns them, using `t` from `@lingui/react/macro`. The persisted locale values are `en` and `zh`; the latter
sets the document language to `zh-HK` and uses the Traditional Chinese font stack.

Each source file that defines Lingui messages owns catalogs at the matching path below `locales/en/` and
`locales/zh/`. The configuration discovers TS and TSX files that import Lingui macros and excludes tests,
declarations and the generated route tree. Shared text should be extracted once and imported from its owner only
when genuinely reused. Add a semantic context when identical English wording needs different translations.

From the repository root:

```sh
pnpm --filter @erp-ocr/web-client extract:locales
pnpm --filter @erp-ocr/web-client check:locales
pnpm --filter @erp-ocr/web-client clean:locales --dry-run
pnpm --filter @erp-ocr/web-client test:scripts
```

After extraction, fill the Chinese translations and run `check:locales`. It checks catalog synchronization, missing
translations and consistency across files. `clean:locales` removes orphan catalogs and obsolete entries; inspect its
dry-run output first when removing or moving message-owning files. Extraction does not remove orphan catalogs.

The PO checker and cleanup tool use Lingui's official PO parser and extractor; they do not implement a separate
catalog format or compiler. Their script tests use disposable temporary directories and do not edit project catalogs.

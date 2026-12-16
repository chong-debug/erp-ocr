import 'reflect-metadata';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';

import { ApiError } from '@erp-ocr/contract/shared';
import { ServiceContractRepository } from '@erp-ocr/db/core';
import { container } from '@jig-software/mini-di';
import { isServerHttpException } from '@jig-software/trest-koa-server';
import { ObjectId } from 'bson';

import { appConfigProvider } from './config';
import { OpenRouterService } from './fs251/openRouter';
import { TenderExtractionHandler } from './jobs/tenderExtraction';
import { ContractualLocationProvider } from './providers/ContractualLocationProvider';
import { MigrationService } from './providers/MigrationService';
import { TenderJobProgressService } from './providers/TenderJobProgressService';
import { createApp } from './setup';
import { stopApp } from './shutdown';
import { evidenceText } from './tender/tenderAi';

const USAGE =
  'Usage: node dist/tender-ai.mjs [--volumes DIR] --contract JOB_NUMBER --user-id USER_ID\n' +
  '         [--discovery-model ID] [--extraction-model ID] FILE.pdf...\n' +
  '  Runs a Full AI extraction now, in this process, and saves it as a finished job of the contract: a model\n' +
  '  finds the schedule pages and reads every one of them.\n' +
  '  Models default to the tender models chosen on the website. The OpenRouter key comes from\n' +
  "  OPENROUTER_API_KEY or the .env file in the volumes directory. The contract's current locations are\n" +
  '  compared with the result afterwards; they are never sent to the model.';

/** Ported from the SAIF OCR PoC's `tender:ai` command. */
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      volumes: { type: 'string', default: process.env.APP_VOLUMES_DIR || './volumes' },
      contract: { type: 'string' },
      'user-id': { type: 'string' },
      'discovery-model': { type: 'string' },
      'extraction-model': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.info(USAGE);
    return;
  }
  if (!values.contract?.trim() || !positionals.length) throw new Error(USAGE);
  const userId = values['user-id'];
  if (!userId || !ObjectId.isValid(userId))
    throw new Error('Provide --user-id: the application user submitting the job.');
  const files = await Promise.all(
    positionals.map(async (path) => ({ path, name: basename(path), size: (await stat(path)).size })),
  );

  // The handler normally lives in the worker; this command runs it in its own process.
  const app = await createApp({ config: appConfigProvider(values.volumes), providers: [TenderExtractionHandler] });
  try {
    await (await container.resolve(MigrationService)).ensureMigrated();
    const contract = await (
      await container.resolve(ServiceContractRepository)
    ).findOne({
      jobNumber: values.contract.trim(),
    });
    if (!contract) throw new Error(`No service contract has job number ${values.contract.trim()}.`);
    const jobs = await container.resolve(TenderJobProgressService);
    const { jobId } = await jobs.submit(contract._id, files, 'ai', new ObjectId(userId), {
      queue: false,
      models: { discovery: values['discovery-model'], extraction: values['extraction-model'] },
    });
    console.info(`Job ${jobId}: running Full AI extraction…`);
    await (await container.resolve(TenderExtractionHandler)).run(jobId, { signal: new AbortController().signal });

    const job = await jobs.getJobProgress(jobId);
    if (job.status !== 'done' || !job.result) throw new Error(job.errorMessage ?? `The job ended ${job.status}.`);
    const { locations: drafts } = await jobs.getJobDraftLocations(jobId);
    // Compared only after inference; the existing list is never supplied to the model.
    const baseline = await (await container.resolve(ContractualLocationProvider)).find(contract._id);
    const byCode = new Map(baseline.map((l) => [l.contractualCode, l]));
    const extracted = new Set(drafts.map((d) => d.contractualCode ?? ''));
    const budget = await (await container.resolve(OpenRouterService)).budget();
    console.info(
      JSON.stringify(
        {
          jobId,
          status: job.result.status,
          rows: drafts.length,
          pages: job.result.selectedPages,
          paidRequests: job.result.requests,
          comparison: {
            reference: 'Current contract locations, not independently verified ground truth',
            baselineCount: baseline.length,
            missingBaselineItems: baseline
              .filter((l) => !extracted.has(l.contractualCode))
              .map((l) => l.contractualCode),
            additionalItems: drafts.filter((d) => !byCode.has(d.contractualCode ?? '')).map((d) => d.contractualCode),
            differingNames: drafts.flatMap((d) => {
              const known = byCode.get(d.contractualCode ?? '');
              return known && evidenceText(known.contractualName) !== evidenceText(d.contractualName)
                ? [{ item: d.contractualCode, current: known.contractualName, extracted: d.contractualName }]
                : [];
            }),
          },
          committedUsd: budget.committed,
        },
        null,
        2,
      ),
    );
  } finally {
    await stopApp(app);
  }
}

main().catch((error) => {
  const apiError = isServerHttpException(error) ? ApiError.safeParse(error.content) : undefined;
  console.error(
    apiError?.success ? apiError.data.message : error instanceof Error ? error.message : 'Tender extraction failed.',
  );
  process.exit(1);
});

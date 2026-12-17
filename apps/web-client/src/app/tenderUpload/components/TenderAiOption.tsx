import type { OpenRouterBudget, OpenRouterModelOption, TenderAiSettingsResult } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';

import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { buttonClass } from '../../../components/buttonStyles';
import { inputClass } from '../../../components/Field';

export const usd = (value: number | null) => (value === null ? '—' : `US$${value.toFixed(2)}`);

/** Whether a paid upload can run: the key and both models are set. */
export const aiAvailable = (settings: TenderAiSettingsResult | undefined) =>
  Boolean(settings?.configured && settings.discoveryModel && settings.extractionModel);

/**
 * The paid tender option, after the SAIF OCR PoC's model settings. The models are shared settings, so changing one
 * applies to everyone's later jobs; a job keeps the models it was submitted with.
 */
export function TenderAiOption({
  settings,
  checked,
  onCheckedChange,
  onModelsChange,
  onRefreshModels,
  onRefreshBudget,
  refreshing,
  disabled,
  error,
}: {
  settings: TenderAiSettingsResult | undefined;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  onModelsChange: (models: { discoveryModel?: string | null; extractionModel?: string | null }) => void;
  onRefreshModels: () => void;
  onRefreshBudget: () => void;
  refreshing: boolean;
  disabled: boolean;
  error: unknown;
}) {
  const { t } = useLingui();
  const available = aiAvailable(settings);
  return (
    <div className="mb-4 flex flex-col gap-2 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={checked && available}
          disabled={!available || disabled}
          onChange={(event) => onCheckedChange(event.target.checked)}
        />
        <span>
          {t`Use AI (paid)`}
          <span className="block text-xs text-fg-muted">
            {!settings?.configured
              ? t`Unavailable: no OpenRouter API key is configured on the server. Only the free table parser runs.`
              : available
                ? t`Full AI extraction: the discovery model finds the schedule pages and the extraction model reads every one of them; no table template is used. Unticked, the table templates read the tender as in the PoC.`
                : t`Choose a discovery and an extraction model to enable it. Only the free table parser runs.`}
          </span>
        </span>
      </label>
      {settings?.configured && (
        <details className="pl-6">
          <summary className="cursor-pointer font-500">{t`Tender AI models`}</summary>
          <div className="mt-2 flex flex-col gap-2">
            <ModelSelect
              label={t`Discovery model`}
              hint={t`Finds schedule pages from their text; a text-only model is enough.`}
              value={settings.discoveryModel}
              models={settings.discoveryModels}
              disabled={disabled}
              onChange={(discoveryModel) => onModelsChange({ discoveryModel })}
            />
            <ModelSelect
              label={t`Extraction model`}
              hint={t`Reads the rows from page images; it must accept images.`}
              value={settings.extractionModel}
              models={settings.extractionModels}
              disabled={disabled}
              onChange={(extractionModel) => onModelsChange({ extractionModel })}
            />
            {settings.allowedFamilies.length > 0 && (
              <span className="text-xs text-fg-muted">
                {t`Allowed model families: ${settings.allowedFamilies.join(', ')}`}
              </span>
            )}
            {settings.error && <span className="text-xs text-danger">{settings.error}</span>}
            <Funds budget={settings.budget} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={refreshing} onClick={onRefreshModels}>
                {t`Refresh model list`}
              </button>
              <button type="button" className={buttonClass} disabled={refreshing} onClick={onRefreshBudget}>
                {t`Refresh key budget`}
              </button>
            </div>
          </div>
        </details>
      )}
      <ApiErrorAlert error={error} />
    </div>
  );
}

function ModelSelect({
  label,
  hint,
  value,
  models,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: string | null;
  models: readonly OpenRouterModelOption[];
  disabled: boolean;
  onChange: (model: string | null) => void;
}) {
  const { t } = useLingui();
  // Keep a chosen model listed even when the provider no longer offers it, so the select shows the setting.
  const options =
    value && !models.some((model) => model.id === value)
      ? [{ id: value, name: value, promptPrice: null, completionPrice: null }, ...models]
      : models;
  const price = (model: OpenRouterModelOption) =>
    model.promptPrice === null || model.completionPrice === null
      ? model.name
      : t`${model.name} (${usd(model.promptPrice)} in, ${usd(model.completionPrice)} out per million tokens)`;
  return (
    <label className="flex flex-col gap-1">
      <span className="font-500">{label}</span>
      <select
        className={`${inputClass} w-auto max-w-full`}
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{t`None`}</option>
        {options.map((model) => (
          <option key={model.id} value={model.id}>
            {price(model)}
          </option>
        ))}
      </select>
      <span className="text-xs text-fg-muted">{hint}</span>
    </label>
  );
}

/** The OpenRouter key's funds, shown under the paid options of the tender and FS251 uploads. */
export function Funds({ budget }: { budget: OpenRouterBudget }) {
  const { t } = useLingui();
  if (budget.status !== 'ready') {
    return <span className="text-xs text-danger">{t`Funds unavailable: ${budget.error ?? '—'}`}</span>;
  }
  const reset = budget.limitReset ? t`Limit resets ${budget.limitReset}.` : t`The limit does not reset.`;
  return (
    <span className="text-xs text-fg-muted">
      {budget.limit === null
        ? t`Funds: the key has no limit. Spent ${usd(budget.settled)}; ${usd(budget.pending)} reserved by running calls.`
        : t`Funds: ${usd(budget.remaining)} remaining of ${usd(budget.limit)}. Spent ${usd(budget.settled)}; ${usd(budget.pending)} reserved by running calls.`}{' '}
      {reset}
    </span>
  );
}

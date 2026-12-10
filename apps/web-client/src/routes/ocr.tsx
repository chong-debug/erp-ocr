import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { OcrPage } from '../pages/OcrPage';

const OcrSearch = z.object({
  contract: z.string().min(1).optional().catch(undefined),
  tab: z.enum(['tender', 'fs251']).optional().catch(undefined),
});

export const Route = createFileRoute('/ocr')({
  validateSearch: OcrSearch,
  component: OcrRoute,
});

function OcrRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <OcrPage
      contractId={search.contract}
      tab={search.tab ?? 'tender'}
      onNavigate={(next) => void navigate({ search: next, replace: true })}
    />
  );
}

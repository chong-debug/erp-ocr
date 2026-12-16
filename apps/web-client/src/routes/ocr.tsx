import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';

const OcrSearch = z.object({
  contract: z.string().min(1).optional().catch(undefined),
});

// The former single OCR page; its links now open the contract pages.
export const Route = createFileRoute('/ocr')({
  validateSearch: OcrSearch,
  beforeLoad: ({ search }) => {
    if (!search.contract) throw redirect({ to: '/contracts', replace: true });
    throw redirect({
      to: '/contracts/$contractId/tender',
      params: { contractId: search.contract },
      replace: true,
    });
  },
});

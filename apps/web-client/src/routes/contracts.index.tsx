import { createFileRoute } from '@tanstack/react-router';

import { ContractListPage } from '../app/contract/ContractListPage';

export const Route = createFileRoute('/contracts/')({
  component: ContractListPage,
});

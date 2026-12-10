import { useLingui } from '@lingui/react/macro';
import { useAtomValue } from 'jotai';
import { Toaster } from 'sonner';

import { themeAtom } from '../stores/ui';

export function AppToaster() {
  const { t } = useLingui();
  const theme = useAtomValue(themeAtom);

  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      duration={8000}
      visibleToasts={3}
      offset={{ bottom: 16, left: 16, right: 16 }}
      containerAriaLabel={t`Notifications`}
    />
  );
}

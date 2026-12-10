import { expect, it, vi } from 'vitest';

import { Schedule } from '../src/config';

it('uses the host timezone for cron unless the schedule explicitly overrides it', () => {
  vi.stubEnv('TZ', 'Asia/Hong_Kong');
  try {
    expect(Schedule.parse({ kind: 'cron', expression: '0 0 * * *' })).toMatchObject({ timezone: 'Asia/Hong_Kong' });
    expect(Schedule.parse({ kind: 'cron', expression: '0 0 * * *', timezone: 'UTC' })).toMatchObject({
      timezone: 'UTC',
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

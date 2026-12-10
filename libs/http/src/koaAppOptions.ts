import { KoaAppOptions } from '@jig-software/koa-di';

export interface WebConfig {
  port: number;
  host: string;
  apiPrefix: string;
  /** Reverse proxies in front of the server; `0` ignores `X-Forwarded-For`. */
  trustedProxyCount: number;
}

/** Options for each app's `KoaDI.root` options factory. */
export const koaAppOptions = ({ port, host, apiPrefix, trustedProxyCount }: WebConfig): KoaAppOptions => ({
  port,
  host,
  prefix: apiPrefix,
  // Without `maxIpsCount`, Koa takes the LEFTMOST X-Forwarded-For entry, which any client can spoof.
  koaOptions: trustedProxyCount > 0 ? { proxy: true, maxIpsCount: trustedProxyCount } : { proxy: false },
});

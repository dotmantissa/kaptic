const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

function webUrl(value: string, field: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} must be a URL`);
  }
  if (url.username || url.password || !(url.protocol === 'https:' ||
    (url.protocol === 'http:' && loopbackHosts.has(url.hostname)))) {
    throw new Error(`${field} must use HTTPS, or HTTP on loopback`);
  }
  return url;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Invalid PORT');
  const onVercel = env.VERCEL === '1';
  const hostedDomain = env.VERCEL_ENV === 'production'
    ? env.VERCEL_PROJECT_PRODUCTION_URL ?? env.VERCEL_URL : env.VERCEL_URL;
  const origin = env.PUBLIC_ORIGIN ?? (onVercel && hostedDomain ? `https://${hostedDomain}` : undefined);
  if (onVercel && !origin) throw new Error('A public HTTPS origin is required on Vercel');
  const publicUrl = webUrl(origin ?? `http://localhost:${port}`, 'PUBLIC_ORIGIN');
  if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) {
    throw new Error('PUBLIC_ORIGIN must not include a path, query, or fragment');
  }
  const apkUrl = env.APK_DOWNLOAD_URL && webUrl(env.APK_DOWNLOAD_URL, 'APK_DOWNLOAD_URL');
  if (apkUrl && (apkUrl.protocol !== 'https:' || !apkUrl.pathname.endsWith('.apk') || apkUrl.search || apkUrl.hash)) {
    throw new Error('APK_DOWNLOAD_URL must be a direct public HTTPS .apk URL');
  }
  let databaseUrl: string | undefined;
  if (env.DATABASE_URL) {
    const url = URL.canParse(env.DATABASE_URL) ? new URL(env.DATABASE_URL) : null;
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.pathname.slice(1) || url.hash) {
      throw new Error('DATABASE_URL must be a PostgreSQL connection URL');
    }
    if (!loopbackHosts.has(url.hostname)) url.searchParams.set('sslmode', 'verify-full');
    databaseUrl = url.href;
  }
  if (onVercel && (!databaseUrl || publicUrl.protocol !== 'https:')) {
    throw new Error('Vercel requires a PostgreSQL DATABASE_URL and an HTTPS public origin');
  }
  return {
    host: env.HOST ?? '127.0.0.1',
    port,
    publicOrigin: publicUrl.origin,
    databaseUrl,
    databasePath: env.DATABASE_PATH || './data/kaptic.sqlite',
    coinGeckoKey: env.COINGECKO_PRO_API_KEY || undefined,
    jupiterKey: env.JUPITER_API_KEY || undefined,
    mainnetRpc: webUrl(env.SOLANA_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com', 'SOLANA_MAINNET_RPC_URL').href,
    devnetRpc: webUrl(env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com', 'SOLANA_DEVNET_RPC_URL').href,
    payoutMint: env.MARKET_PAYOUT_MINT || undefined,
    devnetUsdcMint: env.DEVNET_USDC_TEST_MINT || undefined,
    devnetPayoutMint: env.DEVNET_PAYOUT_TEST_MINT || undefined,
    apkDownloadUrl: apkUrl ? apkUrl.href : undefined,
  };
}

export type Config = ReturnType<typeof readConfig>;

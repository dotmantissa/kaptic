import { TOKEN_PROGRAM_ID, unpackMint } from '@solana/spl-token';
import { Connection, PublicKey } from '@solana/web3.js';
import { ProviderError } from './provider.js';

export const GENESIS = {
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
} as const;

export function validAddress(value: string, wallet = false): boolean {
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value && (!wallet || PublicKey.isOnCurve(key.toBytes()));
  } catch { return false; }
}

export class PinnedRpc {
  readonly connection: Connection;
  private confirmedCluster: Promise<void> | undefined;

  constructor(endpoint: string, private readonly cluster: keyof typeof GENESIS) {
    this.connection = new Connection(endpoint, {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8_000), redirect: 'error' }),
    });
  }

  async ready(): Promise<Connection> {
    this.confirmedCluster ??= this.connection.getGenesisHash().then((hash) => {
      if (hash !== GENESIS[this.cluster]) throw new ProviderError('wrong_cluster', `The configured ${this.cluster} RPC reported a different cluster.`);
    }).catch((error: unknown) => {
      this.confirmedCluster = undefined;
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('rpc_unavailable', `The configured ${this.cluster} RPC is unavailable.`);
    });
    await this.confirmedCluster;
    return this.connection;
  }

  async mintDecimals(address: string): Promise<number> {
    const rpc = await this.ready();
    const key = new PublicKey(address);
    const missing = () => new ProviderError('missing_mint', `Expected an initialized classic SPL mint on ${this.cluster}.`);
    const info = await rpc.getAccountInfo(key).catch(() => {
      throw new ProviderError('rpc_unavailable', `The configured ${this.cluster} RPC could not read mint metadata.`);
    });
    if (!info) throw missing();
    try {
      const mint = unpackMint(key, info, TOKEN_PROGRAM_ID);
      if (!mint.isInitialized) throw missing();
      return mint.decimals;
    } catch { throw missing(); }
  }
}

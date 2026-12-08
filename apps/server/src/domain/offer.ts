export type Original = {
  mint: string;
  tokenDecimals: number;
  tokenRaw: string;
};

export type OfferTerms = Original & {
  cashFloorRaw: string;
  combinedTargetRaw: string;
  recipient: string;
};

export type PayerCaps = { cashCapRaw: string; tokenCapRaw: string };

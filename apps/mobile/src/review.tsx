import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import type { Proposal, Review } from './api'
import { formatAmount } from './share'
import { Action, Card, Fact, Note } from './ui'

const time = (timestamp: number) => new Date(timestamp).toLocaleString()
const refusalMessage = (reason: string | null) =>
  reason === 'cash_floor_above_cap'
    ? 'The direct USDC cap is below the recipient’s minimum.'
    : reason === 'cash_floor_above_budget'
      ? 'The direct USDC minimum already exceeds the reference budget.'
      : 'No tested split meets both limits.'

export function MarketFacts({ review }: { review: Review }) {
  const [showEvidence, setShowEvidence] = useState(false)
  return (
    <>
      <Fact label="Original reference value" value={`$${review.originalReferenceUsd}`} />
      <Fact
        label="Estimated proceeds at original size"
        tone="estimate"
        value={
          review.originalQuote.quote
            ? `${formatAmount(review.originalQuote.quote.estimatedAmount)} USDC · not a promised fill`
            : `Unavailable · ${review.originalQuote.error?.replaceAll('_', ' ') ?? 'try again'}`
        }
      />
      <Note>
        Solana mainnet · CoinGecko API marks · Jupiter exact-size quotes. Observed {time(review.market.observedAt)}.
      </Note>
      <Action
        title={showEvidence ? 'Hide market evidence' : 'Show market evidence'}
        secondary
        onPress={() => setShowEvidence(!showEvidence)}
      />
      {showEvidence && (
        <>
          <Fact label="Token mark · CoinGecko API" value={`$${review.market.tokenPriceUsd}`} />
          <Fact label="USDC mark · CoinGecko API" value={`$${review.market.usdcPriceUsd}`} />
          <Fact label="CoinGecko pool" value={review.market.pool.address} />
          <Fact label="Latest trade" value={time(review.market.tradeAt)} />
        </>
      )}
    </>
  )
}

export function ProposalReview({
  proposal,
  decimals,
  historical,
  canApprove,
  busy,
  onApprove,
}: {
  proposal: Proposal
  decimals: number
  historical: boolean
  canApprove: boolean
  busy: boolean
  onApprove: () => void
}) {
  const { selected } = proposal
  const [checkedAt, setCheckedAt] = useState(() => Date.now())
  useEffect(() => {
    const refresh = () => setCheckedAt(Date.now())
    const timer = setTimeout(refresh, Math.max(0, proposal.expiresAt - Date.now()))
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh()
    })
    return () => {
      clearTimeout(timer)
      listener.remove()
    }
  }, [proposal.expiresAt])
  const stale = checkedAt >= proposal.expiresAt
  return (
    <Card title={historical ? 'Agreed split' : 'Proposed split'}>
      {selected ? (
        <>
          <Fact label="Direct USDC" value={`${formatAmount(selected.cashRaw)} USDC`} tone="direct" />
          {selected.kind === 'stable_only' ? (
            <Note>USDC-only comparison. No token leg.</Note>
          ) : (
            <Fact label="Token leg" value={`${formatAmount(selected.tokenRaw, decimals)} tokens`} />
          )}
          <Fact label="Extra USDC needed above minimum" value={`${formatAmount(selected.extraCashRaw)} USDC`} />
          <Fact
            label="Estimated combined proceeds"
            value={`${formatAmount(selected.combinedRaw)} USDC · not guaranteed`}
            tone="estimate"
          />
          <Fact label="Reference cost" value={`$${selected.referenceUsd}`} />
          <Fact label="Devnet payer" value={proposal.payer} />
        </>
      ) : (
        <Note error>{refusalMessage(proposal.refusal)}</Note>
      )}
      <MarketFacts review={proposal} />
      <Note>
        {historical
          ? 'Market estimates are historical. The invoice uses exact test token amounts.'
          : stale
            ? 'This estimate expired. Ask the payer to find a fresh split and review it again.'
            : `Review by ${time(proposal.expiresAt)}. ${canApprove ? 'Approval freezes terms; it does not move funds.' : 'Only the recipient can approve.'}`}
      </Note>
      {canApprove && selected && !historical && (
        <Action title="Approve exact terms" disabled={stale || busy} onPress={onApprove} />
      )}
    </Card>
  )
}

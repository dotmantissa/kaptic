import { useCallback, useEffect, useRef, useState } from 'react'
import { Linking, ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Transaction } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import * as Clipboard from 'expo-clipboard'
import { useLocalSearchParams } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import { clearSharedPayloads, getSharedPayloads } from 'expo-sharing'
import { toByteArray } from 'react-native-quick-base64'
import { publicOrigin, request } from '@/src/api'
import type { Invoice, Offer, Review } from '@/src/api'
import { MarketFacts, ProposalReview } from '@/src/review'
import { formatAmount, parseShare } from '@/src/share'
import { theme } from '@/src/theme'
import { Action, Card, Fact, Field, Note, typography } from '@/src/ui'

const lastOffer = 'kaptic.last-offer'
const approvalKey = (id: string) => `kaptic.approval.${id}`

export default function PayoutScreen() {
  const { share } = useLocalSearchParams<{ share?: string }>()
  const { account, connect, disconnect, signTransaction } = useMobileWallet()
  const [mint, setMint] = useState('')
  const [quantity, setQuantity] = useState('')
  const [cashFloor, setCashFloor] = useState('')
  const [combinedTarget, setCombinedTarget] = useState('')
  const [cashCap, setCashCap] = useState('')
  const [tokenCap, setTokenCap] = useState('')
  const [preview, setPreview] = useState<Review | null>(null)
  const [offer, setOffer] = useState<Offer | null>(null)
  const [approval, setApproval] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const inFlight = useRef(false)
  const initial = useRef(true)
  const wallet = account?.address.toBase58()
  const invoice = offer?.invoice

  const run = useCallback((label: string, action: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setNotice({ text: label, error: false })
    void action()
      .catch((error: unknown) => {
        setNotice({
          text: error instanceof Error ? error.message : 'The action did not complete. Try again.',
          error: true,
        })
      })
      .finally(() => {
        setBusy(false)
        inFlight.current = false
      })
  }, [])

  const openOffer = useCallback(async (id: string) => {
    const next = await request<Offer>(`/offers/${id}`)
    const capability = await SecureStore.getItemAsync(approvalKey(id))
    await SecureStore.setItemAsync(lastOffer, id)
    setOffer(next)
    setApproval(capability)
    setNotice(null)
  }, [])

  const applyShare = useCallback(
    async (text: string) => {
      const parsed = parseShare(text, publicOrigin)
      if (parsed.offerId) return openOffer(parsed.offerId)
      setOffer(null)
      setApproval(null)
      setPreview(null)
      setMint(parsed.mint ?? '')
      setQuantity(parsed.quantity ?? '')
      setNotice(
        parsed.mint && parsed.quantity
          ? { text: 'Offer details imported. Confirm the mint and quantity before quoting.', error: false }
          : { text: 'Enter the exact mint and quantity that are missing from the shared message.', error: false },
      )
      await SecureStore.deleteItemAsync(lastOffer)
    },
    [openOffer],
  )

  useEffect(() => {
    const payload = getSharedPayloads().find(({ shareType }) => shareType === 'text' || shareType === 'url')
    const restore = initial.current
    initial.current = false
    if (payload) {
      if (busy || inFlight.current) return
      clearSharedPayloads()
      run('Reading the shared offer…', () => applyShare(payload.value))
    } else if (restore && publicOrigin) {
      run('Restoring your last offer…', async () => {
        const id = await SecureStore.getItemAsync(lastOffer)
        if (id && /^[A-Za-z0-9_-]{24}$/.test(id)) await openOffer(id)
        else setNotice(null)
      })
    }
  }, [share, busy, applyShare, openOffer, run])

  async function createOffer() {
    if (!wallet) throw new Error('Connect the recipient’s devnet wallet first.')
    const created = await request<{ offerId: string; approvalToken: string }>('/offers', {
      body: {
        mint: mint.trim(),
        quantity: quantity.trim(),
        cashFloor: cashFloor.trim(),
        combinedTarget: combinedTarget.trim(),
        recipient: wallet,
      },
    })
    await SecureStore.setItemAsync(approvalKey(created.offerId), created.approvalToken)
    await openOffer(created.offerId)
  }

  async function propose() {
    if (!offer || !wallet || wallet === offer.original.recipient)
      throw new Error('Connect a different devnet payer wallet.')
    const proposal = await request<NonNullable<Offer['proposal']>>(`/offers/${offer.id}/proposals`, {
      body: { cashCap: cashCap.trim(), tokenCap: tokenCap.trim(), payer: wallet },
    })
    setOffer({ ...offer, proposal })
    setNotice(null)
  }

  async function approve() {
    if (!offer?.proposal || !approval) return
    const exactProposal = offer.proposal.id
    const nextInvoice = await request<Invoice>(`/proposals/${exactProposal}/approve`, { approval })
    setOffer({ ...offer, invoice: nextInvoice })
    setNotice(null)
  }

  async function checkReceipt(current: Invoice) {
    if (!current.signature) return
    const review = await request<{ invoice: Invoice; result: string; reason: string | null }>(
      `/invoices/${current.id}/verify`,
      {
        body: { signature: current.signature },
      },
    )
    setOffer((previous) => (previous?.invoice?.id === current.id ? { ...previous, invoice: review.invoice } : previous))
    setNotice(
      review.result === 'needs_review'
        ? {
            text: `Receipt needs review: ${review.reason?.replaceAll('_', ' ') ?? 'check the invoice status'}.`,
            error: true,
          }
        : null,
    )
  }

  async function pay() {
    if (!invoice || wallet !== invoice.payer || invoice.network !== 'solana:devnet')
      throw new Error('Connect the approved devnet payer wallet.')
    const issued = await request<{ network: string; transaction: string }>(`/invoices/${invoice.id}/transaction`, {
      body: { payer: wallet },
    })
    if (issued.network !== 'solana:devnet') throw new Error('Refusing a transaction outside Solana devnet.')
    const transaction = Transaction.from(toByteArray(issued.transaction))
    let signed: Transaction
    try {
      signed = await signTransaction(transaction)
    } catch {
      throw new Error('Wallet signing did not complete. No payment was submitted by Kaptic.')
    }
    const submitted = await request<{ invoice: Invoice }>(`/invoices/${invoice.id}/submit`, {
      body: { signedTransaction: signed.serialize().toString('base64') },
    })
    setOffer((previous) =>
      previous?.invoice?.id === invoice.id ? { ...previous, invoice: submitted.invoice } : previous,
    )
    await checkReceipt(submitted.invoice)
  }

  async function startNew() {
    await SecureStore.deleteItemAsync(lastOffer)
    setOffer(null)
    setApproval(null)
    setPreview(null)
    setMint('')
    setQuantity('')
    setCashFloor('')
    setCombinedTarget('')
    setCashCap('')
    setTokenCap('')
    setNotice(null)
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[typography.heading, styles.brand]}>
            kaptic
          </Text>
          <Text style={[typography.content, typography.muted]}>Devnet demo</Text>
        </View>
        <Text accessibilityRole="header" style={[typography.heading, styles.title]}>
          {offer ? 'Review payout.' : 'Know your take-home.'}
        </Text>
        <Note>
          {offer
            ? 'Review terms, approve the split, and verify the exact test payment.'
            : 'Import a token payout from chat. Compare the marked value with what you might receive at that size.'}
        </Note>
        {!publicOrigin && (
          <Note error>API unavailable. Configure the public Kaptic HTTPS origin and rebuild the app.</Note>
        )}
        {notice && <Note error={notice.error}>{notice.text}</Note>}
        {!offer ? (
          <>
            <Card title="Offer details">
              <Action
                title="Paste offer text or link"
                secondary
                disabled={busy}
                onPress={() =>
                  run('Reading clipboard…', async () => {
                    const text = await Clipboard.getStringAsync()
                    if (!text.trim()) throw new Error('Copy an offer message or payer link first.')
                    await applyShare(text)
                  })
                }
              />
              <Field
                label="Exact Solana mainnet mint"
                value={mint}
                onChangeText={(value) => {
                  setMint(value)
                  setPreview(null)
                }}
                editable={!busy}
                placeholder="Base58 mint address"
                maxLength={44}
              />
              <Field
                label="Original token quantity"
                value={quantity}
                onChangeText={(value) => {
                  setQuantity(value)
                  setPreview(null)
                }}
                editable={!busy}
                placeholder="100000"
                decimal
              />
              <Action
                title="Check market evidence"
                disabled={busy || !publicOrigin || !mint || !quantity}
                onPress={() =>
                  run('Checking the mark and exact-size route…', async () => {
                    setPreview(
                      await request<Review>('/market/preview', {
                        body: { mint: mint.trim(), quantity: quantity.trim() },
                      }),
                    )
                    setNotice(null)
                  })
                }
              />
              {preview && <MarketFacts review={preview} />}
            </Card>
            <Card title="Your limits">
              <Field
                label="Minimum direct USDC"
                value={cashFloor}
                onChangeText={setCashFloor}
                editable={!busy}
                placeholder="300"
                decimal
              />
              <Field
                label="Estimated combined target in USDC"
                value={combinedTarget}
                onChangeText={setCombinedTarget}
                editable={!busy}
                placeholder="450"
                decimal
              />
              <Note>Use decimal amounts without commas. Your wallet address becomes the devnet recipient.</Note>
              <Action
                title="Create shareable offer"
                disabled={busy || !publicOrigin || !wallet || !mint || !quantity || !cashFloor || !combinedTarget}
                onPress={() => run('Creating the offer…', createOffer)}
              />
            </Card>
          </>
        ) : (
          <>
            <Card title="Original offer">
              <Fact
                label="Token quantity"
                value={`${formatAmount(offer.original.tokenRaw, offer.original.tokenDecimals)} tokens`}
              />
              <Fact label="Mainnet pricing mint" value={offer.original.mint} />
              <Fact label="Devnet recipient" value={offer.original.recipient} />
              <Action
                title="Share payer link"
                disabled={busy}
                onPress={() =>
                  run('Opening Android share…', async () => {
                    await Share.share({
                      message: `Review this Kaptic payout on Solana devnet: ${publicOrigin}/p/${offer.id}`,
                    })
                    setNotice(null)
                  })
                }
              />
              <Action
                title="Refresh offer"
                secondary
                disabled={busy}
                onPress={() => run('Refreshing the offer…', () => openOffer(offer.id))}
              />
            </Card>
            {offer.proposal && (
              <ProposalReview
                proposal={offer.proposal}
                decimals={offer.original.tokenDecimals}
                historical={Boolean(invoice)}
                canApprove={Boolean(approval)}
                busy={busy}
                onApprove={() => run('Freezing the approved terms…', approve)}
              />
            )}
            {!invoice && wallet !== offer.original.recipient && (
              <Card title="Devnet payer limits">
                <Note>Use a different wallet from the recipient. The recipient must approve before you can sign.</Note>
                <Field label="Direct USDC cap" value={cashCap} onChangeText={setCashCap} editable={!busy} decimal />
                <Field
                  label="Token quantity cap"
                  value={tokenCap}
                  onChangeText={setTokenCap}
                  editable={!busy}
                  decimal
                />
                <Action
                  title="Find a split"
                  disabled={busy || !wallet || !cashCap || !tokenCap}
                  onPress={() => run('Checking the tested sizes…', propose)}
                />
              </Card>
            )}
          </>
        )}
        <Card title="Devnet wallet">
          {wallet ? (
            <>
              <Fact label="Connected address" value={wallet} />
              <Action
                title="Disconnect or switch wallet"
                secondary
                disabled={busy}
                onPress={() =>
                  run('Disconnecting wallet…', async () => {
                    await disconnect()
                    setNotice(null)
                  })
                }
              />
            </>
          ) : (
            <>
              <Note>Use an installed Solana Mobile Wallet Adapter wallet with a devnet account.</Note>
              <Action
                title="Connect devnet wallet"
                disabled={busy}
                onPress={() =>
                  run('Opening your devnet wallet…', async () => {
                    await connect()
                    setNotice(null)
                  })
                }
              />
            </>
          )}
        </Card>
        {invoice && (
          <Card title="Devnet invoice">
            <Note>Test tokens only. The wallet pays network fees separately.</Note>
            {invoice.legs.map((leg) => (
              <Fact
                key={leg.mint}
                label={leg.kind === 'usdc_test' ? 'Test USDC' : 'Test payout token'}
                value={`${formatAmount(leg.amountRaw, leg.decimals)} · ${leg.mint}`}
              />
            ))}
            <Fact label="Recipient" value={invoice.recipient} />
            <Fact label="Approved payer" value={invoice.payer} />
            <Fact label="Payment deadline" value={new Date(invoice.expiresAt).toLocaleString()} />
            <Fact label="Invoice reference" value={invoice.reference} />
            {invoice.state === 'ready' && (
              <>
                {wallet !== invoice.payer && <Note>Connect the approved payer wallet to sign.</Note>}
                <Action
                  title="Sign devnet payment"
                  disabled={busy || wallet !== invoice.payer}
                  onPress={() => run('Opening wallet for the exact test payment…', pay)}
                />
              </>
            )}
            {invoice.state === 'expired' && <Note error>Payment deadline passed. Create a new offer.</Note>}
            {invoice.state === 'pending' && (
              <Note>Pending verification. Do not create another payment for this invoice.</Note>
            )}
            {invoice.state === 'needs_review' && (
              <Note error>Needs review · {invoice.reviewReason?.replaceAll('_', ' ') ?? 'check the receipt'}.</Note>
            )}
            {invoice.signature && !invoice.receipt && (
              <Action
                title="Check receipt"
                disabled={busy}
                onPress={() => run('Checking confirmed devnet transfers…', () => checkReceipt(invoice))}
              />
            )}
            {invoice.state === 'pending' && (
              <Action
                title="Retry same signature"
                secondary
                disabled={busy}
                onPress={() =>
                  run('Rebroadcasting the same signed transaction…', async () => {
                    const retry = await request<{ invoice: Invoice }>(`/invoices/${invoice.id}/retry`, {})
                    await checkReceipt(retry.invoice)
                  })
                }
              />
            )}
            {invoice.receipt && (
              <>
                <Fact label="Paid · verified on Solana devnet" value={invoice.receipt.signature} tone="direct" />
                <Fact label="Confirmed slot" value={String(invoice.receipt.slot)} />
                {invoice.reviewReason && (
                  <Note error>An additional signature needs review. Only the displayed receipt was credited.</Note>
                )}
                <Action
                  title="View verified transaction"
                  secondary
                  onPress={() =>
                    run('Opening the Solana Explorer…', async () => {
                      await Linking.openURL(
                        `https://explorer.solana.com/tx/${encodeURIComponent(invoice.receipt!.signature)}?cluster=devnet`,
                      )
                      setNotice(null)
                    })
                  }
                />
              </>
            )}
          </Card>
        )}
        {offer && (
          <Action
            title="Start a new offer"
            secondary
            disabled={busy}
            onPress={() => run('Starting an offer…', startNew)}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.night },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', paddingHorizontal: 20, paddingVertical: 20, gap: 16 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  brand: { fontSize: 28, lineHeight: 34, letterSpacing: -0.9 },
  title: { fontSize: 34, lineHeight: 40, letterSpacing: -0.9 },
})

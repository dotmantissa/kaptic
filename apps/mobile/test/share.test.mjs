import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatAmount, parseShare } from '../src/share.ts'

const origin = 'https://kaptic.example'
const mint = '6XEE4YaxNArfMdh9KMqen9UgpwuMSCydY2mB5o31pump'
const id = 'a'.repeat(24)

test('only a link on the configured origin can open an existing offer', () => {
  assert.equal(parseShare(`Review: ${origin}/p/${id}.`, origin).offerId, id)
  for (const link of [
    `https://example.com/p/${id}`,
    `${origin}/p/${id}?payer=other`,
    `https://kaptic.example@example.com/p/${id}`,
  ]) {
    assert.equal(parseShare(link, origin).offerId, null)
  }
})

test('share intake extracts explicit fields and never infers a mint from a ticker', () => {
  assert.deepEqual(parseShare(`Mint: ${mint}\nQuantity: 100000.25`, origin), {
    offerId: null,
    mint,
    quantity: '100000.25',
  })
  assert.deepEqual(parseShare('Can you take 100k BONK?', origin), { offerId: null, mint: null, quantity: null })
  assert.equal(parseShare(`Mint: ${mint}\nQuantity: 1\nQuantity: 2`, origin).quantity, null)
  assert.equal(formatAmount('18446744073709551615'), '18,446,744,073,709.551615')
})

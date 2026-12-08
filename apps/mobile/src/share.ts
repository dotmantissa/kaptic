const offerId = /^[A-Za-z0-9_-]{24}$/
const mintField = /^mint\s*:\s*([1-9A-HJ-NP-Za-km-z]{32,44})\s*$/gim
const quantityField = /^quantity\s*:\s*((?:0|[1-9][0-9]*)(?:\.[0-9]+)?)\s*$/gim

export function parseShare(text: string, origin: string | null) {
  const message = text.slice(0, 8192)
  for (const link of message.matchAll(/https?:\/\/[^\s<>"()]+/g)) {
    try {
      const url = new URL(link[0].replace(/[.,]+$/, ''))
      const parts = url.pathname.split('/')
      if (
        url.origin === origin &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        parts.length === 3 &&
        parts[1] === 'p' &&
        offerId.test(parts[2])
      ) {
        return { offerId: parts[2], mint: null, quantity: null }
      }
    } catch {
      continue
    }
  }
  const mints = [...message.matchAll(mintField)]
  const quantities = [...message.matchAll(quantityField)]
  return {
    offerId: null,
    mint: mints.length === 1 ? mints[0][1] : null,
    quantity: quantities.length === 1 && quantities[0][1].length <= 277 ? quantities[0][1] : null,
  }
}

export function formatAmount(raw: string, decimals = 6) {
  const digits = raw.padStart(decimals + 1, '0')
  const whole = (decimals ? digits.slice(0, -decimals) : digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : ''
  return fraction ? `${whole}.${fraction}` : whole
}

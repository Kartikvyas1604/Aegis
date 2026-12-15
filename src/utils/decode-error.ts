/**
 * AEGIS error decoding — spec v2.1 §5B1: never show raw
 * "Transaction simulation failed: custom program error: 0x1772". Every error
 * maps to plain-English copy plus a concrete 1-tap recovery action.
 * User cancellations are NOT errors (kind: 'cancelled') — no toast, no alarm.
 */

export interface DecodedError {
  kind: 'error' | 'cancelled' | 'rate_limited' | 'network'
  title: string
  message: string
  action: { label: string; kind: ActionKind }
}

interface Rule {
  match: (message: string) => boolean
  decode: (message: string) => DecodedError
}

const RETRY = { label: 'Retry', kind: 'retry' } as const
const FAUCET = { label: 'Open faucet', kind: 'faucet' } as const
type ActionKind = 'retry' | 'faucet' | 'explorer' | 'policy' | 'none'

/** Anchor error codes and MWA/wallet substrings → plain English + recovery. */
const RULES: Rule[] = [
  {
    // MWA protocol: "-3/sign request declined" (code -3 = the sign prompt was
    // declined in the wallet app — by the user or by a cancel/timeout there).
    match: (m) => /sign\s*request\s*declined|^-3\//i.test(m),
    decode: () => ({
      kind: 'cancelled',
      title: 'Sign request declined in wallet',
      message:
        'Two usual causes: (1) the prompt was cancelled in the wallet — tap Deploy again and tap APPROVE; (2) the wallet is on the WRONG NETWORK — AEGIS deploys to DEVNET, so switch your wallet to devnet (wallet Settings → Developer/testnet mode), then Deploy again.',
      action: { label: 'Deploy again', kind: 'retry' },
    }),
  },
  {
    // MWA / wallet-adapter cancellation — a state change, not an error.
    match: (m) => /user\s*(declined|rejected|cancelled|canceled)|ERROR_USER_DECLINED|wallet.*denied/i.test(m),
    decode: () => ({
      kind: 'cancelled',
      title: 'Declined in wallet',
      message: 'You cancelled the request in your wallet. Nothing was sent.',
      action: { label: 'Try again', kind: 'retry' },
    }),
  },
  {
    match: (m) =>
      /\binsufficient.{0,24}(lamports?|balance|funds)\b|\b(account.?not.?rent.?exempt|funds.?for.?rent|rent.?exempt|rent.?paying|no record of a prior credit)\b/i.test(
        m,
      ),
    decode: () => ({
      kind: 'error',
      title: 'Not enough SOL',
      message:
        'Your wallet needs Devnet SOL for fees and rent. If AEGIS already shows SOL, make sure your wallet app (Phantom/Solflare) is also switched to Devnet in Settings.',
      action: FAUCET,
    }),
  },
  {
    match: (m) => /blockhash|block hash/i.test(m),
    decode: () => ({
      kind: 'network',
      title: 'Transaction expired',
      message: 'The network discarded the transaction before it landed. This is usually transient.',
      action: RETRY,
    }),
  },
  {
    match: (m) => /429|rate.?limit/i.test(m),
    decode: () => ({
      kind: 'rate_limited',
      title: 'Data rate-limited',
      message:
        'Market data providers are throttling requests. We show real data only — no placeholders — so give it a few seconds.',
      action: RETRY,
    }),
  },
  {
    match: (m) => /503|coingecko_unavailable/i.test(m),
    decode: () => ({
      kind: 'rate_limited',
      title: 'Risk data unavailable',
      message: 'CoinGecko could not be reached. The vault fails closed — swaps stay blocked until live data returns.',
      action: RETRY,
    }),
  },
  {
    match: (m) => /network|fetch|timeout|econnrefused|aborted|offline/i.test(m),
    decode: () => ({
      kind: 'network',
      title: 'Connection problem',
      message: 'We couldn’t reach the network. Check your connection and try again.',
      action: RETRY,
    }),
  },
  {
    match: (m) => /hardwarebiometricrequired/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Hardware approval required',
      message: 'The autonomous attempt was blocked onchain. Your fingerprint can co-sign it if you approve.',
      action: { label: 'Review request', kind: 'policy' },
    }),
  },
  {
    match: (m) => /invalidnonce|nonce/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Stale request',
      message: 'This exact request was already used. Replayed intents are rejected by the vault.',
      action: RETRY,
    }),
  },
  {
    match: (m) => /slippage|minimum|under.?filled|skim/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Swap protection triggered',
      message:
        'The transaction would have delivered less than the guaranteed minimum. It reverted atomically — funds stayed in the vault.',
      action: { label: 'Review policy', kind: 'policy' },
    }),
  },
  {
    match: (m) => /VaultClientPendingError|program client is pending/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Vault program client pending',
      message:
        'The AegisVault instruction builders are generated from the IDL in GATE 2 (anchor build + codama). Until then nothing can be signed or sent.',
      action: { label: 'Back', kind: 'none' },
    }),
  },
  {
    match: (m) => /AegisVault program address is not configured/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Vault program not linked',
      message:
        'This build has no AegisVault program address set. Deploy the program (GATE 2) and add EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID to your .env.',
      action: { label: 'Check setup', kind: 'none' },
    }),
  },
  {
    match: (m) => /Hardware signer is not available/i.test(m),
    decode: () => ({
      kind: 'error',
      title: 'Hardware chip unavailable',
      message:
        'This build is missing the Secp256r1Module (GATE 4). No signature was fabricated — the request stays pending until the native module ships.',
      action: { label: 'Back', kind: 'none' },
    }),
  },
]

/** Known Anchor program error numbers can be appended here as the program lands. */
const KNOWN_CODE_TITLES: Record<number, { title: string; message: string }> = {}

export function decodeError(error: unknown): DecodedError {
  const extracted = extractMessage(error)
  const raw = expandSolanaKitBase64(extracted)
  for (const rule of RULES) {
    if (rule.match(raw)) return rule.decode(raw)
  }
  const codeMatch = raw.match(/custom program error: 0x([0-9a-f]+)/i) ?? raw.match(/Error Code: (\d+)/i)
  if (codeMatch) {
    const code = codeMatch[1].length > 2 ? parseInt(codeMatch[1], 10) : parseInt(codeMatch[1], 16)
    const known = KNOWN_CODE_TITLES[code]
    if (known) return { kind: 'error', title: known.title, message: known.message, action: RETRY }
    return {
      kind: 'error',
      title: 'Transaction reverted onchain',
      message: `Program error code ${code}. The vault rejected the transaction and nothing moved.`,
      action: RETRY,
    }
  }
  const cleaned = raw.replace(/;\s*Decode this error by running `npx @solana\/errors decode[^`]*`/g, '').trim()
  return {
    kind: 'error',
    title: 'Something went wrong',
    message:
      cleaned.length > 0 && cleaned.length < 220
        ? cleaned
        : 'An unexpected error occurred. Nothing moved without your approval.',
    action: RETRY,
  }
}

function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  if (typeof error === 'string' && error.trim().length > 0) return error
  return ''
}

/**
 * Decodes `@solana/kit` serialized error payloads (`Solana error #-32002;
 * Decode this error by running ... '<base64>'`) so Anchor logs inside the
 * base64 URLSearchParams surface cleanly without shell tools.
 */
function expandSolanaKitBase64(raw: string): string {
  const match = raw.match(/npx\s+@solana\/errors\s+decode\s+--\s+-?\d+\s+['"]([A-Za-z0-9+/=]+)['"]/)
  if (!match?.[1]) return raw
  try {
    const decoded =
      typeof atob === 'function'
        ? atob(match[1])
        : typeof Buffer !== 'undefined'
          ? Buffer.from(match[1], 'base64').toString('utf8')
          : ''
    if (!decoded) return raw
    // Extract only `logs` and `err` so metadata fields like `replacementBlockhash=null`
    // do not falsely match the "Transaction expired" blockhash rule.
    const params = new URLSearchParams(decoded)
    const parts = [params.get('logs'), params.get('err')].filter((v): v is string => Boolean(v && v !== 'null'))
    return parts.length > 0 ? `${raw}\n${parts.join('\n')}` : `${raw}\n${decodeURIComponent(decoded)}`
  } catch {
    return raw
  }
}

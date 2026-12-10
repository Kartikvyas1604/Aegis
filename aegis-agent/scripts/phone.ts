/**
 * PHONE SIMULATOR — the co-sign approving side for CLI demos. Listens to the
 * relay like the app's CoSignModal, verifies the intent binds the right
 * vault, signs the 128-byte intent with the ENROLLED hardware key
 * (P-256 / SHA256withECDSA / DER→low-S), and submits via the proxy.
 *
 * Run alongside the agent relay worker:
 *   pnpm exec tsx scripts/phone.ts   (then trigger a trade from the app or CLI)
 */
import { readFileSync } from 'node:fs'
import WebSocket from 'ws'
import { PROXY_URL } from '../src/config'
import { loadPersistedHardwareKey } from './setup-hardware'
import { base58Encode } from '../src/precompiles'

function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match) out[match[1]] = match[2]
  }
  return out
}

async function main(): Promise<void> {
  const env = readEnvFile(new URL('../.env', import.meta.url).pathname)
  const vault = env.VAULT_PUBKEY
  if (!vault) throw new Error('VAULT_PUBKEY missing in aegis-agent/.env')
  const hardware = loadPersistedHardwareKey(env.DEMO_HARDWARE_SECRET ?? '')
  if (!hardware) throw new Error('DEMO_HARDWARE_SECRET missing/corrupt — re-run scripts/setup-devnet.ts')

  console.log(`[phone] listening for COSIGN_REQUIRED (vault ${vault.slice(0, 8)}…)`)
  let ws: WebSocket | null = null
  let backoff = 1_000
  let closedByUser = false
  const open = (): void => {
    if (closedByUser) return
    const socket = new WebSocket(`${PROXY_URL.replace(/^http/, 'ws')}/ws?vault=${encodeURIComponent(vault)}`)
    ws = socket
    socket.on('open', () => {
      backoff = 1_000
      console.log('[phone] relay connected')
    })
    socket.on('close', () => {
      ws = null
      if (!closedByUser) {
        console.log('[phone] relay dropped — reconnecting…')
        setTimeout(open, backoff)
        backoff = Math.min(backoff * 2, 15_000)
      }
    })
    socket.on('error', () => socket.close())
    socket.on('message', handler)
  }
  const handler = async (raw: unknown) => {
    try {
      const event = JSON.parse(String(raw)) as {
        type: string
        challenge?: { id: string; raw128BytesHex: string; riskReport?: { symbol?: string; flags?: Record<string, unknown> } }
        txSig?: string
      }
      if (event.type === 'COSIGN_REQUIRED' && event.challenge) {
        console.log(`[phone] 🔔 COSIGN_REQUIRED — bot blocked onchain (symbol ${event.challenge.riskReport?.symbol ?? '?'})`)
        const intent = new Uint8Array(Buffer.from(event.challenge.raw128BytesHex, 'hex'))
        if (intent.length !== 128) throw new Error('intent must be 128 bytes')
        if (base58Encode(intent.subarray(0, 32)) !== vault) {
          console.log('[phone] intent targets a different vault — REJECTING')
          await fetch(`${PROXY_URL}/api/cosign/reject`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: event.challenge.id }),
          })
          return
        }
        const signature = hardware.sign(intent)
        console.log('[phone] ✍️  hardware chip signed the 128-byte intent')
        const submit = await fetch(`${PROXY_URL}/api/cosign/submit`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: event.challenge.id,
            secp256r1SigHex: Buffer.from(signature).toString('hex'),
            hardwarePubkeyHex: Buffer.from(hardware.compressedPublicKey).toString('hex'),
          }),
        })
        console.log(`[phone] submitted: ${await submit.text()}`)
      } else if (event.type === 'COSIGN_EXECUTED' && event.txSig) {
        console.log(`[phone] 🎉 settled onchain: ${event.txSig}`)
        console.log(`[phone] https://explorer.solana.com/tx/${event.txSig}?cluster=devnet`)
      }
    } catch (error) {
      console.error(`[phone] error: ${error instanceof Error ? error.message : error}`)
    }
  }
  open()
}

main().catch((error) => {
  console.error(`[phone] fatal: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})

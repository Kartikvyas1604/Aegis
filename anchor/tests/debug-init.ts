/**
 * One-off debug harness: replicates the first failing setup instruction
 * (init_faucet_mint) against the running local validator and prints the
 * REAL program logs so the runtime failure is diagnosable.
 */
import {
  appendTransactionMessageInstruction,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getProgramDerivedAddress,
  getUtf8Encoder,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit'
import {
  getInitFaucetMintInstruction,
  getInitPoolInstruction,
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
} from '../src'
import { airdropFactory } from '@solana/kit'

const rpc = createSolanaRpc('http://localhost:8899')
const rpcSubscriptions = createSolanaRpcSubscriptions('ws://localhost:8900')

async function fund(address: string, amount = 50_000_000_000n) {
  const airdrop = airdropFactory({ rpc, rpcSubscriptions })
  await airdrop({ commitment: 'confirmed', lamports: lamports(amount), recipientAddress: address })
}

async function simulate(message: Parameters<typeof signTransactionMessageWithSigners>[0]) {
  const tx = await signTransactionMessageWithSigners(message)
  const bytes = getCompiledTx(tx)
  return rpc.simulateTransaction(bytes, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }).send()
}

function getCompiledTx(tx: Awaited<ReturnType<typeof signTransactionMessageWithSigners>>) {
  const { getBase64EncodedWireTransaction } = require('@solana/kit') as typeof import('@solana/kit')
  return getBase64EncodedWireTransaction(tx)
}

async function main() {
  const payer = await generateKeyPairSigner()
  await fund(payer.address)

  const safeMint = await generateKeyPairSigner()
  const [safeFaucetPda] = await getProgramDerivedAddress({
    programAddress: 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe' as never,
    seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([0])],
  })
  const ix = getInitFaucetMintInstruction({ payer, faucetAuthority: safeFaucetPda, mint: safeMint, kind: 0, decimals: 6, cap: 1_000_000_000_000n })
  console.log('account metas:', JSON.stringify(ix.accounts, null, 2))

  const { value: bh } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstruction(ix, m),
  )
  const sim = await simulate(message)
  console.log('LOGS:', JSON.stringify(sim.value.logs, null, 2))
  console.log('ERR:', JSON.stringify(sim.value.err))
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  if (e instanceof Error && 'context' in e) console.error('context:', JSON.stringify((e as { context: unknown }).context))
  process.exit(1)
})

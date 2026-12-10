#!/usr/bin/env node
import { resolve } from 'node:path'
import 'dotenv/config'
import { AMM_PROGRAM_ID, PROXY_URL, SOLANA_RPC, TRADE_AMOUNT, loadAgentKeypair, proxy } from './config'
import { agentSigner, createKit, transferSol, airdropTo } from './swap'
import { createBot } from './bot'

/**
 * aegis-agent CLI:
 *   pnpm trade --kind risky   fire ONE real autonomous run now
 *   pnpm bot                  run the relay worker daemon (AGENT_RUN + co-sign)
 *   pnpm fund --sol 1         devnet airdrop to the agent wallet
 *   pnpm status               vault + agent + relay health check
 */

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function cmdStatus(): Promise<void> {
  const agent = await agentSigner(loadAgentKeypair())
  const kit = createKit(SOLANA_RPC)
  console.log('aegis-agent status')
  console.log(`  proxy:     ${PROXY_URL}`)
  console.log(`  rpc:       ${SOLANA_RPC}`)
  console.log(`  agent:     ${agent.address}`)
  const balanceInfo = await kit.rpc.getBalance(agent.address as never, { commitment: 'confirmed' }).send()
  const lamports = typeof balanceInfo === 'object' && balanceInfo !== null && 'value' in balanceInfo
    ? (balanceInfo as { value: bigint }).value
    : (balanceInfo as bigint)
  console.log(`  agent SOL: ${Number(lamports) / 1_000_000_000}`)
  const vault = process.env.VAULT_PUBKEY
  if (vault) {
    const summary = (await proxy.vaultSummary(vault)) as {
      quoteBalanceRaw?: string
      vaultUsd?: number
      nonce?: number
      hardCapPerHourRaw?: string
      spentInWindowRaw?: string
      blockedCount?: number
    }
    console.log(`  vault:     ${vault}`)
    console.log(`  quote:     ${summary.quoteBalanceRaw} raw (~$${summary.vaultUsd?.toFixed(2)})`)
    console.log(`  nonce:     ${summary.nonce}  hard cap window spent ${summary.spentInWindowRaw}/${summary.hardCapPerHourRaw}`)
    console.log(`  blocked:   ${summary.blockedCount} attacks blocked onchain`)
  } else {
    console.log('  vault:     (VAULT_PUBKEY unset — set it after onboarding)')
  }
  try {
    const health = await proxy.health()
    console.log(`  relay:     ${health.ok ? 'online' : 'unhealthy'}`)
  } catch (error) {
    console.log(`  relay:     OFFLINE (${error instanceof Error ? error.message : error})`)
  }
}

async function cmdTrade(): Promise<void> {
  const kind = (argValue('--kind') ?? 'risky') as 'safe' | 'risky'
  const bot = createBot(loadAgentKeypair())
  const outcome = await bot.runOnce(kind)
  console.log(`outcome: ${outcome}`)
}

async function cmdBot(): Promise<void> {
  const bot = createBot(loadAgentKeypair())
  const handle = bot.connect()
  console.log(`aegis-agent daemon running — proxy ${PROXY_URL}, rpc ${SOLANA_RPC}`)
  console.log('press Ctrl+C to stop')
  const shutdown = (): void => {
    handle.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

async function cmdFund(): Promise<void> {
  const amount = Number(argValue('--sol') ?? '0.3')
  const fromPath = argValue('--from')
  const agent = await agentSigner(loadAgentKeypair())
  if (fromPath) {
    // Real transfer from a funded payer (devnet RPC faucet is closed).
    const { readFileSync } = await import('node:fs')
    const payerSecret = new Uint8Array(JSON.parse(readFileSync(resolve(fromPath), 'utf8')) as number[])
    const { createKeyPairSignerFromPrivateKeyBytes } = await import('@solana/kit')
    const payer = await createKeyPairSignerFromPrivateKeyBytes(payerSecret.subarray(0, 32))
    console.log(`transferring ${amount} SOL from ${payer.address} to ${agent.address} …`)
    const sig = await transferSol(SOLANA_RPC, payer, agent.address, amount)
    console.log(`done — sig ${sig.slice(0, 24)}…`)
  } else {
    console.log(`airdropping ${amount} SOL to ${agent.address} … (devnet RPC faucet is closed — pass --from <payer-keypair.json> for a real transfer)`)
    await airdropTo(SOLANA_RPC, agent.address, amount)
    console.log('done')
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'status'
  try {
    if (command === 'trade') return void (await cmdTrade())
    if (command === 'bot') return void (await cmdBot())
    if (command === 'fund') return void (await cmdFund())
    if (command === 'status') return void (await cmdStatus())
    console.log('unknown command — use trade | bot | fund | status')
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}

void main().catch((error) => {
  console.error(`fatal: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})

void AMM_PROGRAM_ID
void TRADE_AMOUNT

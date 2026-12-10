#!/usr/bin/env node
import nacl from 'tweetnacl'
import 'dotenv/config'
import { AMM_PROGRAM_ID, PROXY_URL, SOLANA_RPC, TRADE_AMOUNT, loadAgentKeypair, proxy } from './config'
import { agentSigner, createKit, deriveVaultPda, airdropTo } from './swap'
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
  const balance = await kit.rpc.getBalance(agent.address as never).send()
  console.log(`  agent SOL: ${Number(balance) / 1_000_000_000}`)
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
  const amount = Number(argValue('--sol') ?? '1')
  const agent = await agentSigner(loadAgentKeypair())
  console.log(`airdropping ${amount} SOL to ${agent.address} …`)
  await airdropTo(SOLANA_RPC, agent.address, amount)
  console.log('done (devnet faucet)')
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
void deriveVaultPda
void nacl

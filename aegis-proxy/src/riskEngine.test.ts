import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
import * as bs58 from './base58'
import { CoingeckoClient, type PoolEntry, type TokenInfo, type TopHolder } from './coingecko'
import { CoSignRelay, type PushSender } from './coSignRelay'
import { openDatabase } from './db'
import { createRateLimiter } from './rateLimiter'
import {
  ATTESTATION_LEN,
  CoingeckoDataError,
  RiskEngine,
  buildAttestation,
  buildMainnetToDevnetMap,
  deriveLevel,
  holdersConcentration,
} from './riskEngine'
import { createRoutes } from './routes'
import type { SolanaReader } from './solanaReader'

const VAULT = '65Kv9PxE7x5e6G5c9pT1xG8v1mN2bQ3rS4tU5vW6xY7z'
const TOKEN_A = 'So11111111111111111111111111111111111111112'
const TOKEN_B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

describe('riskEngine pure helpers', () => {
  it('serializes the exact 94-byte RiskAttestation little-endian layout', () => {
    const buf = buildAttestation({
      vault: VAULT,
      tokenMint: TOKEN_A,
      quotePriceUsdE6: 1_234_567n,
      poolLiquidityUsdE6: 500_000_000_000n,
      top10Bps: 4_034,
      riskFlags: 0b010,
      expiresAtTs: 1_765_800_000,
    })

    expect(buf.length).toBe(ATTESTATION_LEN)
    expect(buf.subarray(0, 32)).toEqual(bs58.decode(VAULT))
    expect(buf.subarray(32, 64)).toEqual(bs58.decode(TOKEN_A))

    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    expect(view.getBigUint64(64, true)).toBe(1_234_567n)
    expect(view.getBigUint64(72, true)).toBe(500_000_000_000n)
    expect(view.getUint16(80, true)).toBe(4_034)
    expect(view.getUint8(82)).toBe(2)
    expect(view.getBigInt64(83, true)).toBe(1_765_800_000n)
    expect([...buf.subarray(91, 94)]).toEqual([0, 0, 0])
  })

  it('computes holdersConcentration over top 10 holders capped at 100%', () => {
    const holders: TopHolder[] = Array.from({ length: 12 }, (_, idx) => ({
      address: `holder-${idx}`,
      percentage: idx < 10 ? '9.5' : '50',
    }))
    expect(holdersConcentration(holders)).toBeCloseTo(95, 6)
    expect(holdersConcentration([{ address: 'whale', percentage: '140' }])).toBe(100)
  })

  it('derives blocked, review, and safe levels conservatively', () => {
    expect(
      deriveLevel({
        flags: { mintable: false, freezable: false, honeypot: true },
        top10Bps: 1000,
        liquidityUsd: 1_000_000,
        gtScore: 90,
      }),
    ).toBe('blocked')

    expect(
      deriveLevel({
        flags: { mintable: true, freezable: false, honeypot: false },
        top10Bps: 1000,
        liquidityUsd: 1_000_000,
        gtScore: 55,
      }),
    ).toBe('blocked')

    expect(
      deriveLevel({
        flags: { mintable: false, freezable: false, honeypot: false },
        top10Bps: 7500,
        liquidityUsd: 100_000,
        gtScore: 80,
      }),
    ).toBe('review')

    expect(
      deriveLevel({
        flags: { mintable: false, freezable: false, honeypot: false },
        top10Bps: 3500,
        liquidityUsd: 250_000,
        gtScore: 85,
      }),
    ).toBe('safe')
  })

  it('builds a reverse mainnet-to-devnet map for WS PRICE_UPDATE fan-out', () => {
    const reverse = buildMainnetToDevnetMap({
      mainnetSafeMint: 'mainnet-safe',
      devnetSafeMint: 'devnet-safe',
      mainnetRiskyMint: 'mainnet-risky',
      devnetRiskyMint: 'devnet-risky',
      mainnetSafeTargetMint: 'mainnet-wif',
      devnetSafeTargetMint: 'devnet-wif',
    })

    expect(reverse.get('mainnet-safe')).toEqual(['devnet-safe'])
    expect(reverse.get('mainnet-risky')).toEqual(['devnet-risky'])
    expect(reverse.get('mainnet-wif')).toEqual(['devnet-wif'])
  })

  it('parses h24 string deltas and fails closed to 10_000 bps when topHolders rejects', async () => {
    const kp = nacl.sign.keyPair()
    const cgMock = {
      tokenInfo: async (): Promise<TokenInfo> => ({
        address: TOKEN_B,
        symbol: 'WIF',
        mint_authority: 'no',
        freeze_authority: 'no',
        is_honeypot: 'no',
        gt_score: 72.5,
      }),
      tokenPools: async (): Promise<PoolEntry[]> => [
        {
          address: 'pool-small',
          reserve_in_usd: '12000',
          price_change_percentage: { h24: '99.0' as unknown as number },
        },
        {
          address: 'pool-deepest',
          reserve_in_usd: '3160000',
          price_change_percentage: { h24: '-4.29' as unknown as number },
        },
      ],
      topHolders: async () => {
        throw new Error('upstream 503')
      },
      tokenPrices: async () => ({ [TOKEN_B]: { usd: 2.15 } }),
    } as unknown as CoingeckoClient

    const engine = new RiskEngine(cgMock, kp.secretKey, {
      mainnetSafeMint: TOKEN_B,
      devnetSafeMint: TOKEN_A,
    })
    const report = await engine.analyze(TOKEN_A)
    expect(report.tokenMint).toBe(TOKEN_A)
    expect(report.priceChange24hPct).toBeCloseTo(-4.29, 6)
    expect(report.poolLiquidityUsd).toBe(3_160_000)
    expect(report.top10Bps).toBe(10_000)
    expect(report.level).toBe('review')
  })
})

describe('co-sign routes and health status', () => {
  let tmpDir: string
  let wss: WebSocketServer
  let app: Hono

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'aegis-proxy-test-'))
    openDatabase(join(tmpDir, 'test.sqlite'))

    wss = new WebSocketServer({ noServer: true })
    const noopPush: PushSender = {
      pushCosignRequired: async () => {},
      registerToken: async () => {},
    }
    const relay = new CoSignRelay(wss, noopPush)
    const kp = nacl.sign.keyPair()
    const cgMock = {
      tokenPrices: async () => ({ [TOKEN_B]: { usd: 1 } }),
    } as unknown as CoingeckoClient
    const riskEngine = new RiskEngine(cgMock, kp.secretKey, { mainnetSafeMint: TOKEN_B })
    const solana = { getSlot: async () => 123 } as unknown as SolanaReader

    app = new Hono()
    createRoutes(app, {
      cg: cgMock,
      riskEngine,
      relay,
      solana,
      rateLimiter: createRateLimiter({ maxPerMinute: 1_000 }),
    })
  })

  afterAll(() => {
    wss.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('serves /health and /api/agent/status cleanly', async () => {
    const health = await app.request('/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true, agentOnline: false })

    const agentStatus = await app.request('/api/agent/status')
    expect(agentStatus.status).toBe(200)
    expect(await agentStatus.json()).toEqual({ online: false })
  })

  it('routes /api/cosign/pending before /api/cosign/:id and completes lifecycle', async () => {
    const reqRes = await app.request('/api/cosign/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        vaultPubkey: VAULT,
        targetMint: TOKEN_A,
        quoteMint: TOKEN_B,
        amountInRaw: '1000000',
        minOutRaw: '1',
        nonce: '10',
        expiresAtTs: Math.floor(Date.now() / 1000) + 60,
        raw128BytesHex: 'ab'.repeat(128),
        failedTxSig: '5'.repeat(88),
      }),
    })
    expect(reqRes.status).toBe(201)
    const created = (await reqRes.json()) as { id: string; status: string }
    expect(created.status).toBe('PENDING')

    const pendingRes = await app.request(`/api/cosign/pending?vault=${VAULT}`)
    expect(pendingRes.status).toBe(200)
    const pending = (await pendingRes.json()) as Array<{ id: string; status: string }>
    expect(pending).toHaveLength(1)
    expect(pending[0]?.id).toBe(created.id)

    const submitRes = await app.request('/api/cosign/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: created.id,
        secp256r1SigHex: 'cd'.repeat(64),
        hardwarePubkeyHex: `02${'ef'.repeat(32)}`,
      }),
    })
    expect(submitRes.status).toBe(200)
    expect(await submitRes.json()).toEqual({ status: 'SIGNED' })

    const recRes = await app.request('/api/agent/record', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challengeId: created.id,
        vaultPubkey: VAULT,
        mode: 'cosigned',
        txSig: '4'.repeat(88),
        status: 'confirmed',
      }),
    })
    expect(recRes.status).toBe(200)

    const byIdRes = await app.request(`/api/cosign/${created.id}`)
    expect(byIdRes.status).toBe(200)
    const after = (await byIdRes.json()) as { status: string }
    expect(after.status).toBe('EXECUTED')
  })
})

describe('CoingeckoClient.tokenPrices null & fallback handling', () => {
  it('ignores null onchain prices and falls back to /simple/token_price/solana', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/onchain/simple/networks/solana/token_price/')) {
        return new Response(
          JSON.stringify({
            data: { attributes: { token_prices: { [TOKEN_B]: null, [TOKEN_A]: '55.5' } } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/simple/token_price/solana')) {
        return new Response(JSON.stringify({ [TOKEN_B]: { usd: 0.9997 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    })

    try {
      const cg = new CoingeckoClient({ baseUrl: 'https://example.test/api/v3' })
      const prices = await cg.tokenPrices([TOKEN_B, TOKEN_A])
      expect(prices[TOKEN_A]).toEqual({ usd: 55.5 })
      expect(prices[TOKEN_B]).toEqual({ usd: 0.9997 })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('fails closed in RiskEngine.analyze when upstream returns 0 price', async () => {
    const kp = nacl.sign.keyPair()
    const cgMock = {
      tokenInfo: async (): Promise<TokenInfo> => ({
        address: TOKEN_B,
        symbol: 'USDC',
        mint_authority: 'yes',
        freeze_authority: 'yes',
        is_honeypot: 'unknown',
        gt_score: 79,
      }),
      tokenPools: async (): Promise<PoolEntry[]> => [{ address: 'pool-usdc', reserve_in_usd: '10000000' }],
      topHolders: async (): Promise<TopHolder[]> => [{ percentage: '38' }],
      tokenPrices: async () => ({ [TOKEN_B]: { usd: 0 } }),
    } as unknown as CoingeckoClient

    const engine = new RiskEngine(cgMock, kp.secretKey, { mainnetSafeMint: TOKEN_B })
    await expect(engine.analyze(TOKEN_B)).rejects.toThrow(CoingeckoDataError)
  })
})

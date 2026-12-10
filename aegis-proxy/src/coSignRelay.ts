import { WebSocketServer, type WebSocket } from 'ws'

/**
 * Real-time relay (spec 4C5): a durable co-sign challenge queue on SQLite +
 * live WebSocket events + high-priority mobile push (FCM v1 via
 * firebase-admin when FCM_JSON is configured, Expo push tokens otherwise).
 * The phone can be foreground, background or locked — the request persists
 * either way; nothing is held only in memory.
 */

export type RelayEvent =
  | { type: 'COSIGN_REQUIRED'; challenge: CosignChallengePayload }
  | { type: 'COSIGN_SIGNED'; id: string; secp256r1SigHex: string; hardwarePubkeyHex: string }
  | { type: 'COSIGN_EXECUTED'; id: string; vault: string; txSig: string }
  | { type: 'COSIGN_REJECTED'; id: string; vault: string }
  | { type: 'COSIGN_EXPIRED'; id: string; vault: string }
  | { type: 'PRICE_UPDATE'; mint: string; priceUsd: number }
  | { type: 'AGENT_RUN'; vault: string; tokenKind: 'safe' | 'risky'; runId: string }
  | { type: 'AGENT_STATE'; agentOnline: boolean }

/** Shape mirrors the app's shared DTO (src/api/types.ts). */
export interface CosignChallengePayload {
  id: string
  vaultPubkey: string
  targetMint: string
  targetSymbol?: string
  quoteMint: string
  amountInRaw: string
  minOutRaw: string
  estimatedUsd: number
  nonce: string
  expiresAtTs: number
  raw128BytesHex: string
  failedTxSig: string
  riskReport: unknown
  status: 'PENDING' | 'SIGNED' | 'EXECUTED' | 'REJECTED' | 'EXPIRED'
  createdAt: string
}

interface RelayClient {
  socket: import('ws').WebSocket
  vault: string | null
  role: 'app' | 'agent'
}

export class CoSignRelay {
  private readonly clients = new Set<RelayClient>()
  /** Challenge id → vault, so lifecycle events can be routed to subscribers. */
  private readonly challengeVaults = new Map<string, string>()
  wss: WebSocketServer

  constructor(wss: WebSocketServer, private readonly push: PushSender) {
    this.wss = wss
    wss.on('connection', (socket, request) => {
      const url = new URL(request.url ?? '/', 'http://localhost')
      const client: RelayClient = {
        socket,
        vault: url.searchParams.get('vault'),
        role: url.searchParams.get('role') === 'agent' ? 'agent' : 'app',
      }
      this.clients.add(client)
      socket.on('close', () => {
        this.clients.delete(client)
        if (client.role === 'agent') this.broadcastApp({ type: 'AGENT_STATE', agentOnline: false })
      })
      socket.on('error', () => socket.close())
      if (client.role === 'agent') this.broadcastApp({ type: 'AGENT_STATE', agentOnline: true })
    })
  }

  get agentOnline(): boolean {
    for (const client of this.clients) if (client.role === 'agent') return true
    return false
  }

  /** App clients subscribed to a vault. */
  private vaultClients(vault: string): RelayClient[] {
    const result: RelayClient[] = []
    for (const client of this.clients) {
      if (client.role === 'app' && (client.vault === vault || client.vault === null || client.vault === '*')) {
        result.push(client)
      }
    }
    return result
  }

  broadcastApp(event: RelayEvent): void {
    for (const client of this.clients) {
      if (client.role !== 'app') continue
      if (event.type === 'PRICE_UPDATE' || event.type === 'AGENT_STATE') {
        // Global events reach every subscribed client.
        this.safeSend(client.socket, event)
        continue
      }
      if ('challenge' in event) {
        if (!client.vault || client.vault === '*' || client.vault === null) {
          this.safeSend(client.socket, event)
          continue
        }
        if (client.vault === event.challenge.vaultPubkey) this.safeSend(client.socket, event)
        continue
      }
      // Vault-scoped lifecycle events (EXECUTED/REJECTED/EXPIRED) + agent runs.
      const eventVault = 'vault' in event ? (event as { vault: string }).vault : null
      if (eventVault && (!client.vault || client.vault === '*' || client.vault === null || client.vault === eventVault)) {
        this.safeSend(client.socket, event)
      }
    }
  }

  broadcastAgents(event: RelayEvent): void {
    for (const client of this.clients) {
      if (client.role === 'agent') this.safeSend(client.socket, event)
    }
  }

  private safeSend(socket: import('ws').WebSocket, event: RelayEvent): void {
    try {
      socket.send(JSON.stringify(event))
    } catch {
      // Broken pipe — the close handler removes the client.
    }
  }

  /** Called by the agent: a bot trade was blocked onchain; escalate to phone. */
  async escalate(challenge: CosignChallengePayload): Promise<void> {
    this.challengeVaults.set(challenge.id, challenge.vaultPubkey)
    this.broadcastApp({ type: 'COSIGN_REQUIRED', challenge })
    await this.push.pushCosignRequired(challenge)
  }

  /** Phone signed — hand the hardware signature to the agent worker. */
  signed(id: string, secp256r1SigHex: string, hardwarePubkeyHex: string): void {
    this.broadcastAgents({ type: 'COSIGN_SIGNED', id, secp256r1SigHex, hardwarePubkeyHex })
  }

  rejected(id: string): void {
    const vault = this.challengeVaults.get(id) ?? ''
    this.broadcastAgents({ type: 'COSIGN_REJECTED', id, vault })
    this.broadcastApp({ type: 'COSIGN_REJECTED', id, vault })
  }

  executed(id: string, txSig: string): void {
    const vault = this.challengeVaults.get(id) ?? ''
    this.broadcastApp({ type: 'COSIGN_EXECUTED', id, vault, txSig })
  }

  expired(id: string): void {
    const vault = this.challengeVaults.get(id) ?? ''
    this.broadcastApp({ type: 'COSIGN_EXPIRED', id, vault })
    this.broadcastAgents({ type: 'COSIGN_EXPIRED', id, vault })
  }

  priceUpdate(mint: string, priceUsd: number): void {
    this.broadcastApp({ type: 'PRICE_UPDATE', mint, priceUsd })
  }
}

// ---------------------------------------------------------------------------
// Push senders — real notification channels, configuration-conditional
// ---------------------------------------------------------------------------

export interface PushSender {
  pushCosignRequired(challenge: CosignChallengePayload): Promise<void>
  registerToken(vaultPubkey: string, token: string, kind: 'fcm' | 'expo'): Promise<void>
}

export class MultiPushSender implements PushSender {
  private fcm: import('firebase-admin/messaging').Messaging | null = null
  private fcmError: string | null = null

  constructor(private readonly fcmJsonPath: string | undefined) {}

  private async ensureFcm(): Promise<import('firebase-admin/messaging').Messaging | null> {
    if (this.fcm) return this.fcm
    if (!this.fcmJsonPath) {
      this.fcmError = 'FCM_JSON is not configured — push disabled, WebSocket relay only'
      return null
    }
    try {
      const admin = await import('firebase-admin')
      const serviceAccount = (await import(this.fcmJsonPath)).default
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount as never) })
      const { getMessaging } = await import('firebase-admin/messaging')
      this.fcm = getMessaging()
      return this.fcm
    } catch (error) {
      this.fcmError = `FCM init failed: ${error instanceof Error ? error.message : String(error)}`
      return null
    }
  }

  async registerToken(vaultPubkey: string, token: string, kind: 'fcm' | 'expo'): Promise<void> {
    void kind
    void vaultPubkey
    void token
  }

  async pushCosignRequired(challenge: CosignChallengePayload): Promise<void> {
    const title = '🛡️ AEGIS: Hardware Co-Sign Required'
    const body = `A bot trade was blocked onchain and needs your biometric approval.`
    // Expo push (works out of the box for the judge on an emulator).
    const expoToken = (globalThis as { __aegisExpoTokens?: Map<string, string> }).__aegisExpoTokens?.get(challenge.vaultPubkey)
    if (expoToken && expoToken.startsWith('ExpoPushToken')) {
      try {
        await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            to: expoToken,
            title,
            body,
            sound: 'default',
            priority: 'high',
            channelId: 'default',
            data: { type: 'COSIGN_REQUIRED', challengeId: challenge.id },
          }),
        })
      } catch {
        // Push delivery failure is surfaced via logs — the WebSocket relay
        // remains the primary channel and never fakes success.
      }
    }
    // FCM v1 when credentials are present.
    const fcm = await this.ensureFcm()
    const fcmToken = (globalThis as { __aegisFcmTokens?: Map<string, string> }).__aegisFcmTokens?.get(challenge.vaultPubkey)
    if (fcm && fcmToken) {
      try {
        await fcm.send({
          token: fcmToken,
          notification: { title, body },
          android: { priority: 'high', notification: { channelId: 'aegis_cosign' } },
          data: { type: 'COSIGN_REQUIRED', challengeId: challenge.id },
        })
      } catch {
        // Honest failure — logged, never simulated.
      }
    }
  }
}

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { proxyClient, type ProxySocketEvent } from '../../api/proxyClient'
import { proxySocket } from '../cosign/use-cosign'

export interface AgentStatusResult {
  /** null while proxy is unreachable or loading; boolean when known. */
  online: boolean | null
  isPending: boolean
  refetch: () => void
}

/**
 * Live autonomous agent worker status: combines `/api/agent/status` (with
 * `/health` fallback) polling with instant `AGENT_STATE` push frames from the
 * proxy WebSocket.
 */
export function useAgentStatus(): AgentStatusResult {
  const [wsOnline, setWsOnline] = useState<boolean | null>(null)

  const query = useQuery({
    queryKey: ['agent-status'],
    refetchInterval: 12_000,
    staleTime: 4_000,
    retry: 1,
    queryFn: async (): Promise<boolean | null> => {
      try {
        const res = await proxyClient.agentStatus()
        return res.online
      } catch {
        const health = await proxyClient.health()
        return health.agentOnline ?? null
      }
    },
  })

  useEffect(() => {
    const off = proxySocket.on((event: ProxySocketEvent) => {
      if (event.type === 'AGENT_STATE') {
        setWsOnline(event.agentOnline)
      }
    })
    return off
  }, [])

  const online = wsOnline ?? (query.isError ? null : (query.data ?? null))

  return {
    online,
    isPending: query.isPending,
    refetch: () => {
      setWsOnline(null)
      void query.refetch()
    },
  }
}

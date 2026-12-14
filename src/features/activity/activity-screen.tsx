import { Bot } from 'lucide-react-native'
import { AegisMark } from '../../components/brand/aegis-logo'
import { useState } from 'react'
import { FlatList, RefreshControl, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { TxProofCard } from '../../components/tx-proof-card'
import { EmptyState, ErrorState } from '../../components/ui/states'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Skeleton } from '../../components/ui/skeleton'
import { Attribution } from '../../components/ui/attribution'
import { haptics } from '../../theme/tokens'
import { cssColorToRgba } from '../../utils/css-color'
import { useVaultQuery } from '../vault/use-vault-query'
import { router } from 'expo-router'
import { getVaultProgramId } from '../vault/vault-addresses'
import { useActivity, useAgentTrade } from './use-activity'
import { useAgentStatus } from './use-agent-status'
import { cn } from '../../utils/cn'

/**
 * Live Agent Feed: persisted timeline + "Trigger Live Agent Trade" panel with
 * real-time agent worker connectivity indicator (`● Agent Online` / `○ Offline`).
 */
export function ActivityScreen() {
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? '#4ade80'))
  const warningColor = cssColorToRgba(String(useCSSVariable('--color-warning') ?? '#fbbf24'))
  const [triggerError, setTriggerError] = useState<unknown>(null)

  const programConfigured = (() => {
    try {
      return getVaultProgramId() != null
    } catch {
      return false
    }
  })()
  const vaultQuery = useVaultQuery()
  const vault = vaultQuery.data
  const vaultPubkey = vault?.exists ? vault.address : null
  const activityQuery = useActivity(vaultPubkey)
  const { runTrade } = useAgentTrade(vaultPubkey)
  const agentStatus = useAgentStatus()

  const events = activityQuery.data ?? []

  async function trigger(tokenKind: 'safe' | 'risky') {
    setTriggerError(null)
    void haptics.medium()
    try {
      await runTrade.mutateAsync(tokenKind)
    } catch (error) {
      setTriggerError(error)
    }
  }

  return (
    <FlatList
      data={events}
      keyExtractor={(event) => event.id}
      renderItem={({ item }) => <TxProofCard event={item} className={cn('mb-2')} />}
      ListHeaderComponent={
        <View className="px-4 pb-3 pt-3">
          <View className="flex-row items-center gap-2.5">
            <AegisMark size={26} />
            <Text className="text-2xl font-display tracking-tight text-foreground">Activity</Text>
          </View>
          <Text className="mt-0.5 text-xs font-body text-muted-foreground">
            Every agent attempt, block, and hardware override — with onchain proof.
          </Text>

          {/* Trigger Live Agent Trade panel */}
          <Card variant="elevated" className="mt-3">
            <View className="mb-2 flex-row items-center justify-between">
              <Text className="text-[11px] font-medium text-muted-foreground">Trigger live agent trade</Text>
              <View className="flex-row items-center gap-1.5 rounded-full border border-border bg-muted px-2 py-0.5">
                <View
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      agentStatus.online === true
                        ? successColor
                        : agentStatus.online === false
                          ? warningColor
                          : mutedColor,
                  }}
                />
                <Text className="text-[10px] font-medium text-foreground">
                  {agentStatus.online === true
                    ? 'Agent online'
                    : agentStatus.online === false
                      ? 'Agent offline'
                      : agentStatus.isPending
                        ? 'Checking…'
                        : 'Status unknown'}
                </Text>
              </View>
            </View>
            {!programConfigured ? (
              <Text className="text-xs font-body text-muted-foreground">
                Link the vault program first — the agent trades against a deployed vault.
              </Text>
            ) : (
              <>
                <Text className="mb-2.5 text-xs font-body text-muted-foreground">
                  Safe token passes policy; risky token gets blocked onchain and wakes this phone for fingerprint
                  co-sign.
                </Text>
                <View className="flex-row gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Safe token"
                    loading={runTrade.isPending}
                    disabled={!vaultPubkey}
                    onPress={() => void trigger('safe')}
                    className="flex-1"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    label="Risky token"
                    loading={runTrade.isPending}
                    disabled={!vaultPubkey}
                    onPress={() => void trigger('risky')}
                    className="flex-1"
                  />
                </View>
                {triggerError ? (
                  <ErrorState error={triggerError} onRetry={() => void trigger('risky')} className="mt-3" />
                ) : null}
                {runTrade.data != null && runTrade.data.accepted === false ? (
                  <Text className="mt-2 text-xs font-body text-warning">
                    Agent worker offline — start it with `pnpm --filter aegis-agent bot`. Nothing was dispatched.
                  </Text>
                ) : runTrade.isSuccess && runTrade.data?.accepted === true && !triggerError ? (
                  <Text className="mt-2 text-xs font-body text-success">
                    Agent dispatched. Watch this feed — blocked trades wake the co-sign modal.
                  </Text>
                ) : null}
              </>
            )}
          </Card>
        </View>
      }
      ListEmptyComponent={
        <View className="px-4">
          {activityQuery.isPending ? (
            <View className="gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-20 rounded-xl" accessibilityLabel="Loading activity" />
              ))}
            </View>
          ) : !vaultPubkey ? (
            <EmptyState
              icon={Bot}
              title="Deploy your vault to arm the feed"
              message="Activity is tracked per vault. Run Onboarding → Arm & Fund Vault, then every autonomous trade, block and co-sign lands here."
              actionLabel="Open onboarding"
              onAction={() => router.push('/onboarding')}
            />
          ) : activityQuery.isError ? (
            <ErrorState error={activityQuery.error} onRetry={() => void activityQuery.refetch()} />
          ) : (
            <EmptyState
              icon={Bot}
              title="No agent activity yet"
              message="Trades, blocks and co-signs appear here as they happen onchain."
              actionLabel={programConfigured ? 'Trigger a live agent trade' : undefined}
              onAction={programConfigured ? () => void trigger('risky') : undefined}
            />
          )}
        </View>
      }
      ListFooterComponent={
        <View className="px-4 pb-6">
          {events.length > 0 ? (
            <View className="mt-3 flex-row flex-wrap gap-1.5">
              <Badge severity="safe" label={`${events.filter((e) => e.mode === 'autonomous').length} safe`} />
              <Badge severity="blocked" label={`${events.filter((e) => e.mode === 'blocked').length} blocked`} />
              <Badge severity="hardware" label={`${events.filter((e) => e.mode === 'cosigned').length} co-signed`} />
            </View>
          ) : null}
          <Attribution className="pt-3" />
        </View>
      }
      contentContainerStyle={{ paddingBottom: 8 }}
      refreshControl={
        <RefreshControl
          refreshing={activityQuery.isRefetching}
          onRefresh={() => {
            agentStatus.refetch()
            void activityQuery.refetch()
          }}
          tintColor={mutedColor}
        />
      }
    />
  )
}

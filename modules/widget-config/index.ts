/**
 * AEGIS home-screen widget configuration bridge — pushes the proxy URL and
 * vault address from the app into the native AegisWidgetProvider prefs and
 * triggers a live refresh. Real native state, no mock polling.
 */

import { requireOptionalNativeModule } from 'expo'

export interface WidgetConfigModule {
  configure(proxyUrl: string, vault: string): Promise<boolean>
  refresh(): Promise<boolean>
}

const native = requireOptionalNativeModule('AegisWidget') as Partial<WidgetConfigModule> | null

export function isWidgetModuleAvailable(): boolean {
  return native !== null
}

export async function configureWidget(proxyUrl: string, vault: string): Promise<boolean> {
  if (!native?.configure) return false
  return native.configure(proxyUrl, vault)
}

export async function refreshWidget(): Promise<boolean> {
  if (!native?.refresh) return false
  return native.refresh()
}

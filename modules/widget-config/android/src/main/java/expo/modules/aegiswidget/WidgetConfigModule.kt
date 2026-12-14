package expo.modules.aegiswidget

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Bridges the app JS to the AegisWidgetProvider config + refresh.
 *
 * Self-contained: writes the widget's SharedPreferences directly (the
 * provider reads the same keys) and broadcasts the REFRESH intent by explicit
 * class name — no compile-time dependency on the app package (a library
 * project cannot reference app classes).
 */
class WidgetConfigModule : Module() {
  companion object {
    private const val PREFS = "aegis_widget"
    private const val KEY_PROXY_URL = "proxyUrl"
    private const val KEY_VAULT = "vault"
    private const val ACTION_REFRESH = "com.anonymous.aegis.widget.REFRESH"
  }

  override fun definition() = ModuleDefinition {
    Name("AegisWidget")

    AsyncFunction("configure") { proxyUrl: String, vault: String, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("no context")
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
          .edit()
          .putString(KEY_PROXY_URL, proxyUrl)
          .putString(KEY_VAULT, vault)
          .apply()
        sendRefresh(context)
        promise.resolve(true)
      } catch (error: Throwable) {
        promise.reject("WIDGET_CONFIG_FAILED", error.message ?: "widget config failed", error)
      }
    }

    AsyncFunction("refresh") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("no context")
        sendRefresh(context)
        promise.resolve(true)
      } catch (error: Throwable) {
        promise.reject("WIDGET_REFRESH_FAILED", error.message ?: "widget refresh failed", error)
      }
    }
  }

  /** Explicit component name — the provider lives in the app package. */
  private fun sendRefresh(context: Context) {
    val intent = Intent("${context.packageName}.widget.REFRESH").setClassName(
      context,
      "${context.packageName}.widget.AegisWidgetProvider",
    )
    context.sendBroadcast(intent)
  }
}

package xyz.aegis.firewall.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import xyz.aegis.firewall.R
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * AEGIS home-screen widget (spec §5B5): Titanium Cobalt card with the live vault
 * USD value (CoinGecko), hourly hard-cap meter, blocked-attacks count, and
 * tap-to-refresh + tap-to-open.
 */
class AegisWidgetProvider : AppWidgetProvider() {
  private val executor = Executors.newSingleThreadExecutor()

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      render(context, appWidgetManager, appWidgetId, null)
    }
    refreshFromNetwork(context)
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_REFRESH || intent.action == "${context.packageName}.widget.REFRESH") {
      refreshFromNetwork(context)
    }
  }

  private fun refreshFromNetwork(context: Context) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val proxyUrl = prefs.getString(KEY_PROXY_URL, null) ?: return
    val vault = prefs.getString(KEY_VAULT, null) ?: return
    executor.execute {
      val summary = try {
        val url = URL("${proxyUrl.trimEnd('/')}/api/vault-summary?vault=${URLEncoder.encode(vault, "UTF-8")}")
        val connection = url.openConnection() as HttpURLConnection
        connection.connectTimeout = 8_000
        connection.readTimeout = 8_000
        connection.requestMethod = "GET"
        val body = connection.inputStream.bufferedReader().use { it.readText() }
        connection.disconnect()
        body
      } catch (error: Throwable) {
        null
      }
      Handler(Looper.getMainLooper()).post {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, AegisWidgetProvider::class.java))
        for (id in ids) render(context, manager, id, summary)
      }
    }
  }

  private fun render(context: Context, manager: AppWidgetManager, appWidgetId: Int, summaryJson: String?) {
    val views = RemoteViews(context.packageName, R.layout.aegis_widget)
    if (summaryJson == null) {
      views.setTextViewText(R.id.widget_title, "AEGIS")
      views.setTextViewText(R.id.widget_vault_usd, "OFFLINE")
      views.setTextViewText(R.id.widget_subtitle, "Waiting for aegis-proxy…")
      views.setTextViewText(R.id.widget_cap, "")
      views.setTextViewText(R.id.widget_blocked, "")
      views.setTextViewText(R.id.widget_footer, "Data powered by CoinGecko API")
    } else {
      try {
        val json = JSONObject(summaryJson)
        val usd = json.optDouble("vaultUsd", 0.0)
        val decimals = json.optInt("quoteDecimals", 6)
        val spent = json.optString("spentInWindowRaw", "0").toDoubleSafe() / Math.pow(10.0, decimals.toDouble())
        val cap = json.optString("hardCapPerHourRaw", "0").toDoubleSafe() / Math.pow(10.0, decimals.toDouble())
        val blocked = json.optInt("blockedCount", 0)
        views.setTextViewText(R.id.widget_title, "AEGIS · Shield armed")
        views.setTextViewText(R.id.widget_vault_usd, "$" + formatUsd(usd))
        views.setTextViewText(R.id.widget_subtitle, "Hardware-guarded balance")
        views.setTextViewText(R.id.widget_cap, "Hourly cap " + trim(spent) + " / " + trim(cap))
        views.setTextViewText(R.id.widget_blocked, blocked.toString() + " blocked attempts")
        views.setTextViewText(R.id.widget_footer, "Data powered by CoinGecko API")
      } catch (error: Throwable) {
        views.setTextViewText(R.id.widget_vault_usd, "--")
      }
    }

    // Tap root opens the app.
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    if (launch != null) {
      val pending = PendingIntent.getActivity(
        context,
        0,
        launch,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      views.setOnClickPendingIntent(R.id.widget_root, pending)
    }

    // Tap refresh button broadcasts ACTION_REFRESH to update balance immediately.
    val refreshIntent = Intent(context, AegisWidgetProvider::class.java).setAction(ACTION_REFRESH)
    val refreshPending = PendingIntent.getBroadcast(
      context,
      1,
      refreshIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    views.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshPending)

    manager.updateAppWidget(appWidgetId, views)
  }

  fun updateConfiguration(context: Context, proxyUrl: String, vault: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_PROXY_URL, proxyUrl)
      .putString(KEY_VAULT, vault)
      .apply()
    context.sendBroadcast(Intent(context, AegisWidgetProvider::class.java).setAction(ACTION_REFRESH))
  }

  private fun formatUsd(value: Double): String = when {
    value >= 1_000_000.0 -> String.format("%.2fM", value / 1_000_000.0)
    value >= 1_000.0 -> String.format("%.2fk", value / 1_000.0)
    else -> String.format("%.2f", value)
  }

  private fun trim(value: Double): String =
    if (value % 1.0 == 0.0) value.toInt().toString() else String.format("%.2f", value)

  private fun String.toDoubleSafe(): Double = try {
    toDouble()
  } catch (error: NumberFormatException) {
    0.0
  }

  companion object {
    const val PREFS = "aegis_widget"
    const val KEY_PROXY_URL = "proxyUrl"
    const val KEY_VAULT = "vault"
    const val ACTION_REFRESH = "xyz.aegis.firewall.widget.REFRESH"
  }
}

package expo.modules.aegiswidget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.anonymous.aegis.widget.AegisWidgetProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Bridges the app JS to the AegisWidgetProvider config + refresh. */
class WidgetConfigModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AegisWidget")

    AsyncFunction("configure") { proxyUrl: String, vault: String, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("no context")
        AegisWidgetProvider().updateConfiguration(context, proxyUrl, vault)
        promise.resolve(true)
      } catch (error: Throwable) {
        promise.reject("WIDGET_CONFIG_FAILED", error.message ?: "widget config failed", error)
      }
    }

    AsyncFunction("refresh") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("no context")
        val intent = Intent(context, AegisWidgetProvider::class.java).setAction(AegisWidgetProvider.ACTION_REFRESH)
        context.sendBroadcast(intent)
        void AppWidgetManager
        void ComponentName
        promise.resolve(true)
      } catch (error: Throwable) {
        promise.reject("WIDGET_REFRESH_FAILED", error.message ?: "widget refresh failed", error)
      }
    }
  }
}

/**
 * Expo config plugin — Android Share-Sheet (spec §5B2): sharing any text
 * (Solana CA, x.com/t.me/dexscreener/pump.fun URL) with AEGIS opens the app's
 * Policy risk scanner with the extracted mint deep-linked.
 *
 * 1. Adds an ACTION_SEND text/plain intent-filter on MainActivity.
 * 2. Patches MainActivity to extract the shared text, pull a base58 mint out
 *    of it, and fire an internal `aegis://policy?mint=...` VIEW intent that
 *    expo-router handles natively (no JS bridge plumbing needed).
 */
const { createRunOncePlugin, withDangerousMod } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

const withShareSheetFiles = (config) =>
  withDangerousMod(config, ['android', async (config) => {
    const projectRoot = config.modRequest.projectRoot
    const androidMain = path.join(projectRoot, 'android', 'app', 'src', 'main')

    // 1. Manifest: ACTION_SEND filter on the launcher activity.
    const manifestPath = path.join(androidMain, 'AndroidManifest.xml')
    if (fs.existsSync(manifestPath)) {
      let manifest = fs.readFileSync(manifestPath, 'utf8')
      if (!manifest.includes('android.intent.action.SEND')) {
        const sendFilter = [
          '        <intent-filter>',
          '          <action android:name="android.intent.action.SEND" />',
          '          <category android:name="android.intent.category.DEFAULT" />',
          '          <data android:mimeType="text/plain" />',
          '        </intent-filter>',
          '      </intent-filter>',
        ].join('\n')
        // attach to the first <intent-filter>'s parent activity (MainActivity)
        const anchor = manifest.indexOf('</intent-filter>')
        if (anchor >= 0) {
          const insertAt = anchor + '</intent-filter>'.length
          manifest = manifest.slice(0, insertAt) + '\n' + sendFilter.replace('      </intent-filter>', '') + manifest.slice(insertAt)
        }
        fs.writeFileSync(manifestPath, manifest)
      }
    }

    // 2. MainActivity: extract mint from shared text and deep-link into policy.
    const activityPath = path.join(androidMain, 'java', 'com', 'anonymous', 'aegis', 'MainActivity.kt')
    if (fs.existsSync(activityPath) && !fs.readFileSync(activityPath, 'utf8').includes('handleSharedText')) {
      const src = fs.readFileSync(activityPath, 'utf8')
      const patched = src
        .replace(
          "import android.os.Build",
          "import android.content.Intent\nimport android.net.Uri\nimport android.os.Build",
        )
        .replace(
          "  override fun onCreate(savedInstanceState: Bundle?) {",
          `  /** Shared text (CA or a social URL) -> aegis://policy?mint=<CA> deep link (spec 5B2). */
  private val BASE58 = Regex("[1-9A-HJ-NP-Za-km-z]{32,44}")

  private fun handleSharedText(intent: Intent?) {
    val shared = intent?.getStringExtra(Intent.EXTRA_TEXT) ?: return
    val match = BASE58.find(shared) ?: return
    val mint = match.value
    if (intent.data?.scheme != "aegis") {
      val deepLink = Uri.parse("aegis://policy?mint=\$mint")
      val view = Intent(Intent.ACTION_VIEW, deepLink).setPackage(packageName)
      startActivity(view)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    handleSharedText(intent)
            // original onCreate body continues below`)
        fs.writeFileSync(activityPath, patched)
    }
    return config
  }])

module.exports = createRunOncePlugin(withShareSheetFiles, 'withShareSheet', '1.0.0')

/**
 * Expo config plugin — GATE 4/5 native widget integration.
 *
 * During `expo prebuild` this copies the hand-authored AegisWidgetProvider
 * (Kotlin), the widget layout, the widget metadata, and registers the widget
 * receiver in AndroidManifest.xml — so a fresh clone builds the home-screen
 * widget without manual steps.
 */
const { createRunOncePlugin, withDangerousMod } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

const WIDGET_DIR = path.resolve(__dirname, 'withAegisWidget', 'widget')

function copyIfMissing(from, to) {
  if (fs.existsSync(to)) return
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

const withAegisWidgetFiles = (config) =>
  withDangerousMod(config, ['android', async (config) => {
    const projectRoot = config.modRequest.projectRoot
    const androidMain = path.join(projectRoot, 'android', 'app', 'src', 'main')

    // 1. Kotlin provider + layout + widget metadata.
    copyIfMissing(
      path.join(WIDGET_DIR, 'AegisWidgetProvider.kt'),
      path.join(androidMain, 'java', 'com', 'anonymous', 'aegis', 'widget', 'AegisWidgetProvider.kt'),
    )
    copyIfMissing(
      path.join(WIDGET_DIR, 'aegis_widget.xml'),
      path.join(androidMain, 'res', 'layout', 'aegis_widget.xml'),
    )
    copyIfMissing(
      path.join(WIDGET_DIR, 'aegis_widget_info.xml'),
      path.join(androidMain, 'res', 'xml', 'aegis_widget_info.xml'),
    )

    // 2. String resource.
    const stringsPath = path.join(androidMain, 'res', 'values', 'strings.xml')
    if (fs.existsSync(stringsPath)) {
      const strings = fs.readFileSync(stringsPath, 'utf8')
      if (!strings.includes('aegis_widget_description')) {
        fs.writeFileSync(
          stringsPath,
          strings.replace(
            '</resources>',
            '  <string name="aegis_widget_description">Live vault value, hourly hard-cap meter and blocked-attack count.</string>\n</resources>',
          ),
        )
      }
    }

    // 3. Register the receiver in AndroidManifest.xml (idempotent file edit —
    // survives any mod ordering because it runs on the serialized file).
    const manifestPath = path.join(androidMain, 'AndroidManifest.xml')
    if (fs.existsSync(manifestPath)) {
      let manifest = fs.readFileSync(manifestPath, 'utf8')
      if (!manifest.includes('AegisWidgetProvider')) {
        const receiver = [
          '    <receiver android:name=".widget.AegisWidgetProvider" android:exported="false" android:label="AEGIS Vault Guard">',
          '      <intent-filter>',
          '        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />',
          '        <action android:name="com.anonymous.aegis.widget.REFRESH" />',
          '      </intent-filter>',
          '      <meta-data android:name="android.appwidget.provider" android:resource="@xml/aegis_widget_info" />',
          '    </receiver>',
          '  </application>',
        ].join('\n')
        manifest = manifest.replace('  </application>', receiver)
        fs.writeFileSync(manifestPath, manifest)
      }
    }

    return config
  }])

module.exports = createRunOncePlugin(withAegisWidgetFiles, 'withAegisWidget', '1.0.0')

/**
 * Expo config plugin — GATE 4/5 native widget integration.
 *
 * Syncs AegisWidgetProvider (Kotlin), the rounded Titanium Cobalt widget layout
 * + drawable, widget metadata, and registers the receiver in AndroidManifest.xml
 * using the configured Android package (`config.android.package`).
 */
const { createRunOncePlugin, withDangerousMod } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

const WIDGET_DIR = path.resolve(__dirname, 'withAegisWidget', 'widget')

function syncFile(from, to, transform) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  const raw = fs.readFileSync(from, 'utf8')
  const content = transform ? transform(raw) : raw
  fs.writeFileSync(to, content, 'utf8')
}

const withAegisWidgetFiles = (config) =>
  withDangerousMod(config, ['android', async (config) => {
    const projectRoot = config.modRequest.projectRoot
    const androidMain = path.join(projectRoot, 'android', 'app', 'src', 'main')
    const pkg = config.android?.package || 'xyz.aegis.firewall'
    const pkgSegments = pkg.split('.')

    // 1. Kotlin provider + layout + drawable + widget metadata.
    syncFile(
      path.join(WIDGET_DIR, 'AegisWidgetProvider.kt'),
      path.join(androidMain, 'java', ...pkgSegments, 'widget', 'AegisWidgetProvider.kt'),
      (src) =>
        src
          .replace(/package\s+[\w.]+\.widget\b/, `package ${pkg}.widget`)
          .replace(/import\s+[\w.]+\.R$/m, `import ${pkg}.R`)
          .replace(/const val ACTION_REFRESH = "[^"]+"/, `const val ACTION_REFRESH = "${pkg}.widget.REFRESH"`),
    )
    syncFile(
      path.join(WIDGET_DIR, 'aegis_widget.xml'),
      path.join(androidMain, 'res', 'layout', 'aegis_widget.xml'),
    )
    syncFile(
      path.join(WIDGET_DIR, 'aegis_widget_bg.xml'),
      path.join(androidMain, 'res', 'drawable', 'aegis_widget_bg.xml'),
    )
    syncFile(
      path.join(WIDGET_DIR, 'ic_aegis_mark.xml'),
      path.join(androidMain, 'res', 'drawable', 'ic_aegis_mark.xml'),
    )
    syncFile(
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

    // 3. Register the receiver in AndroidManifest.xml (idempotent file edit).
    const manifestPath = path.join(androidMain, 'AndroidManifest.xml')
    if (fs.existsSync(manifestPath)) {
      let manifest = fs.readFileSync(manifestPath, 'utf8')
      if (!manifest.includes('AegisWidgetProvider')) {
        const receiver = [
          '    <receiver android:name=".widget.AegisWidgetProvider" android:exported="false" android:label="AEGIS Vault Guard">',
          '      <intent-filter>',
          '        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />',
          `        <action android:name="${pkg}.widget.REFRESH" />`,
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

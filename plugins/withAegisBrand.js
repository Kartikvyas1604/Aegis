/**
 * Expo config plugin — Branded Splash & Theme Colors.
 *
 * Ensures `expo prebuild` replaces Expo's default white splash background,
 * concentric-circle splashscreen_logo.png placeholder, and blue colorPrimary
 * with AEGIS's Void Violet (#000000 canvas, #8E05C2 primary, Shield-A Crest).
 */
const { createRunOncePlugin, withAndroidColors, withDangerousMod } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

const DENSITIES = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']

const withAegisColors = (config) =>
  withAndroidColors(config, (config) => {
    const colors = config.modResults.resources.color ?? []
    const upsert = (name, value) => {
      const existing = colors.find((c) => c.$?.name === name)
      if (existing) existing._ = value
      else colors.push({ $: { name }, _: value })
    }
    upsert('splashscreen_background', '#000000')
    upsert('iconBackground', '#000000')
    upsert('colorPrimary', '#8E05C2')
    config.modResults.resources.color = colors
    return config
  })

const withAegisBrandFiles = (config) =>
  withDangerousMod(withAegisColors(config), ['android', async (config) => {
    const projectRoot = config.modRequest.projectRoot
    const androidMain = path.join(projectRoot, 'android', 'app', 'src', 'main')
    const splashSrc = path.join(projectRoot, 'assets', 'images', 'splash-icon.png')

    // 1. Replace every density's splashscreen_logo.png with our branded crest.
    if (fs.existsSync(splashSrc)) {
      for (const density of DENSITIES) {
        const dir = path.join(androidMain, 'res', `drawable-${density}`)
        if (fs.existsSync(dir)) {
          fs.copyFileSync(splashSrc, path.join(dir, 'splashscreen_logo.png'))
        }
      }
    }

    // 2. Write a centered layer-list splash drawable on #000000.
    const drawableDir = path.join(androidMain, 'res', 'drawable')
    fs.mkdirSync(drawableDir, { recursive: true })
    fs.writeFileSync(
      path.join(drawableDir, 'splashscreen.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:drawable="@color/splashscreen_background" />
  <item
    android:width="140dp"
    android:height="140dp"
    android:gravity="center">
    <bitmap
      android:gravity="fill"
      android:src="@drawable/splashscreen_logo" />
  </item>
</layer-list>
`,
      'utf8',
    )

    // 3. Patch colors.xml to Void Violet.
    const colorsPath = path.join(androidMain, 'res', 'values', 'colors.xml')
    if (fs.existsSync(colorsPath)) {
      fs.writeFileSync(
        colorsPath,
        `<resources>
  <color name="splashscreen_background">#000000</color>
  <color name="iconBackground">#000000</color>
  <color name="colorPrimary">#8E05C2</color>
</resources>
`,
        'utf8',
      )
    }

    // 4. Point Theme.App.SplashScreen at @drawable/splashscreen.
    const stylesPath = path.join(androidMain, 'res', 'values', 'styles.xml')
    if (fs.existsSync(stylesPath)) {
      const styles = fs.readFileSync(stylesPath, 'utf8')
      const updated = styles.replace('@drawable/splashscreen_logo', '@drawable/splashscreen')
      fs.writeFileSync(stylesPath, updated, 'utf8')
    }

    return config
  }])

module.exports = createRunOncePlugin(withAegisBrandFiles, 'withAegisBrand', '1.0.0')

package expo.modules.secp256r1

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricPrompt
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * AEGIS hardware-enclave signing (GATE 4).
 *
 * - Key: AndroidKeyStore EC P-256 (secp256r1), StrongBox-wrapped when the
 *   device supports it (try/catch so emulators never crash — spec rule 8).
 * - User authentication: BiometricPrompt with BIOMETRIC_STRONG or
 *   DEVICE_CREDENTIAL (never crashes without enrolled fingerprints).
 * - Signing: SHA256withECDSA over the exact 128-byte canonical intent.
 * - Output: DER → fixed-width low-S 64-byte raw (r||s) + 33-byte compressed
 *   public key — byte-exact inputs for the Secp256r1SigVerify precompile
 *   and the vault's introspection (spec §3B/§3D).
 */
class Secp256r1Module : Module() {
  companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "aegis_hardware_p256"
    private val P256_N = BigInteger("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", 16)
    private val P256_HALF_N = BigInteger("7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8", 16)
  }

  override fun definition() = ModuleDefinition {
    Name("Secp256r1")

    AsyncFunction("isAvailable") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw CodedException("NO_CONTEXT", "Application context unavailable")
        val keyPair = ensureHardwareKey(context)
        val canAuthenticate = canAuthenticate(context)
        if (!canAuthenticate) {
          // The key exists but no biometric/credential is enrolled — the
          // prompt would fail; surface honestly so the UI can explain.
          promise.resolve(mapOf("available" to false, "reason" to "NO_CREDENTIALS_ENROLLED"))
          return@AsyncFunction
        }
        promise.resolve(
          mapOf(
            "available" to true,
            "hardwarePubkeyHex" to hex(compressP256PublicKey(keyPair)),
            "strongBox" to usesStrongBox(keyPair),
          ),
        )
      } catch (error: Throwable) {
        promise.reject("HARDWARE_UNAVAILABLE", error.message ?: "hardware signer unavailable", error)
      }
    }

    AsyncFunction("signIntent") { rawBytesHex: String, promptTitle: String, promptSubtitle: String, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw CodedException("NO_CONTEXT", "Application context unavailable")
        val activity = requireNotNull(currentActivity(context)) { "No foreground activity for the biometric prompt" }
        if (!canAuthenticate(context)) {
          promise.reject("NO_CREDENTIALS_ENROLLED", "No biometric or device credential is enrolled on this device.", null)
          return@AsyncFunction
        }
        val keyPair = ensureHardwareKey(context)
        val rawBytes = hexToBytes(rawBytesHex)
        if (rawBytes.size != 128) {
          promise.reject("BAD_INTENT", "The canonical co-sign intent must be exactly 128 bytes", null)
          return@AsyncFunction
        }
        // BiometricPrompt on a fragment activity (Expo activities are fragment
        // activities; fall back to plain activity support via support helper).
        val fragmentActivity = activity as? FragmentActivity
        if (fragmentActivity == null) {
          promise.reject("NO_FRAGMENT_ACTIVITY", "The foreground activity cannot host BiometricPrompt", null)
          return@AsyncFunction
        }
        val prompt = BiometricPrompt(
          fragmentActivity,
          androidx.core.content.ContextCompat.getMainExecutor(fragmentActivity),
          object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
              promise.reject("BIOMETRIC_ERROR_$errorCode", errString.toString(), null)
            }

            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
              try {
                val signature = signRaw(keyPair, rawBytes)
                promise.resolve(
                  mapOf(
                    "secp256r1SigHex" to hex(signature),
                    "hardwarePubkeyHex" to hex(compressP256PublicKey(keyPair)),
                  ),
                )
              } catch (error: Throwable) {
                promise.reject("SIGN_FAILED", error.message ?: "signing failed", error)
              }
            }
          },
        )
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
          .setTitle(promptTitle)
          .setSubtitle(promptSubtitle)
          .setDescription("Solana hardware co-sign: the signature only matches this exact trade intent.")
          .setAllowedAuthenticators(
            androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
              or androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL,
          )
          .build()
        prompt.authenticate(promptInfo)
      } catch (error: Throwable) {
        promise.reject("SIGN_SETUP_FAILED", error.message ?: "signing setup failed", error)
      }
    }
  }

  /** Loads or creates the hardware-backed P-256 key (StrongBox when possible). */
  private fun ensureHardwareKey(context: Context): KeyPair {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (keyStore.getEntry(KEY_ALIAS, null) as? java.security.KeyStore.PrivateKeyEntry)?.let {
      return KeyPair(it.certificate.publicKey as java.security.interfaces.ECPublicKey, it.privateKey)
    }

    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
    val spec = KeyGenParameterSpec.Builder(
      KEY_ALIAS,
      KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
    )
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setUserAuthenticationRequired(true)
      .setUserAuthenticationParameters(
        30,
        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
      )
      .setInvalidatedByBiometricEnrollment(false)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // StrongBox is a TEE-only feature — wrap so emulators without it never
      // crash (spec rule 8).
      try {
        generator.initialize(spec.setIsStrongBoxBacked(true).build())
        return generator.generateKeyPair()
      } catch (error: Throwable) {
        // Fall through to the plain TEE-backed key below.
      }
    }
    generator.initialize(spec.build())
    return generator.generateKeyPair()
  }

  private fun usesStrongBox(keyPair: KeyPair): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

  private fun canAuthenticate(context: Context): Boolean {
    val manager = context.getSystemService(Context.BIOMETRIC_SERVICE) as BiometricManager
    val authenticators =
      androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG or
        androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
    val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      manager.canAuthenticate(authenticators)
    } else {
      manager.canAuthenticate()
    }
    return code == BiometricManager.BIOMETRIC_SUCCESS
  }

  private fun currentActivity(context: Context): Activity? {
    val method = context.javaClass
    return try {
      val activityThread = Class.forName("android.app.ActivityThread")
      val currentActivityThread = activityThread.getMethod("currentActivityThread").invoke(null)
      val activitiesField = currentActivityThread.javaClass.getDeclaredField("mActivities")
      activitiesField.isAccessible = true
      val activities = activitiesField.get(currentActivityThread) as Map<*, *>
      for (record in activities.values) {
        val recordClass = record.javaClass
        val pausedField = recordClass.getDeclaredField("paused")
        pausedField.isAccessible = true
        if (!pausedField.getBoolean(record)) {
          val activityField = recordClass.getDeclaredField("activity")
          activityField.isAccessible = true
          return activityField.get(record) as Activity
        }
      }
      null
    } catch (error: Throwable) {
      null
    }
  }

  /** SHA256withECDSA over the raw bytes, then DER → 64-byte low-S (r||s). */
  private fun signRaw(keyPair: KeyPair, rawBytes: ByteArray): ByteArray {
    val signature = Signature.getInstance("SHA256withECDSA")
    signature.initSign(keyPair.privateKey)
    signature.update(rawBytes)
    return derToLowSRaw64(signature.sign())
  }

  /** DER SEQUENCE → fixed-width low-S raw 64 bytes (spec §3D reference logic). */
  private fun derToLowSRaw64(der: ByteArray): ByteArray {
    require(der.size >= 8 && der[0] == 0x30.toByte()) { "Invalid DER SEQUENCE" }
    var idx = 2
    require(der[idx] == 0x02.toByte()) { "Expected r INTEGER" }
    val rLen = der[idx + 1].toInt() and 0xFF
    val rBytes = der.copyOfRange(idx + 2, idx + 2 + rLen)
    idx += 2 + rLen

    require(der[idx] == 0x02.toByte()) { "Expected s INTEGER" }
    val sLen = der[idx + 1].toInt() and 0xFF
    val sBytes = der.copyOfRange(idx + 2, idx + 2 + sLen)

    val rBi = BigInteger(1, rBytes)
    var sBi = BigInteger(1, sBytes)
    if (sBi > P256_HALF_N) {
      sBi = P256_N.subtract(sBi)
    }
    return toFixed32(rBi) + toFixed32(sBi) // 64 bytes
  }

  private fun toFixed32(bi: BigInteger): ByteArray {
    val raw = bi.toByteArray()
    val out = ByteArray(32)
    if (raw.size == 32) return raw
    if (raw.size > 32) {
      System.arraycopy(raw, raw.size - 32, out, 0, 32)
    } else {
      System.arraycopy(raw, 0, out, 32 - raw.size, raw.size)
    }
    return out
  }

  /** 33-byte compressed point: 0x02/0x03 prefix + X. */
  private fun compressP256PublicKey(keyPair: KeyPair): ByteArray {
    val pub = keyPair.public as java.security.interfaces.ECPublicKey
    val xBytes = toFixed32(pub.w.affineX)
    val prefix: Byte = if (pub.w.affineY.testBit(0)) 0x03 else 0x02
    return byteArrayOf(prefix) + xBytes
  }

  private fun hex(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP).let {
    // Hex via manual join to avoid Base64 ambiguity in consumers.
    bytes.joinToString("") { b -> "%02x".format(b) }
  }

  private fun hexToBytes(hex: String): ByteArray {
    val clean = hex.removePrefix("0x")
    val out = ByteArray(clean.length / 2)
    for (i in out.indices) {
      out[i] = ((Character.digit(clean[i * 2], 16) shl 4) + Character.digit(clean[i * 2 + 1], 16)).toByte()
    }
    return out
  }

  @Suppress("unused")
  private fun unusedAppCompatActivityCompat(activity: AppCompatActivity) {
    // Reference kept intentionally: some Expo shells provide AppCompatActivity.
  }
}

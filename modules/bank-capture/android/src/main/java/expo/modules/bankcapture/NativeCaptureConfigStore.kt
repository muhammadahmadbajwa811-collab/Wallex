package expo.modules.bankcapture

import android.content.Context
import android.provider.Telephony

/**
 * Persistent native configuration for NotificationListenerService (v3).
 *
 * Uses synchronous `.commit()` so settings survive immediate OEM process kills.
 * Supports three explicit channels:
 *  - "bank_app": linked banking/wallet apps + user custom packages
 *  - "sms": Android SMS messaging apps (strictly filtered to bank senders/messages in Kotlin)
 *  - "gmail": Gmail app notifications (strictly filtered to bank senders/messages in Kotlin)
 */
object NativeCaptureConfigStore {
  private const val PREFS = "wallex_capture_config_v3"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_BANK_PACKAGES = "bank_packages"
  private const val KEY_CAPTURE_SMS = "capture_sms"
  private const val KEY_CAPTURE_GMAIL = "capture_gmail"
  private const val KEY_SMS_PACKAGES = "sms_packages"
  private const val KEY_GMAIL_PACKAGES = "gmail_packages"

  val DEFAULT_SMS_PACKAGES = setOf(
    "com.google.android.apps.messaging",
    "com.samsung.android.messaging",
    "com.android.mms",
    "com.miui.mms",
    "com.oplus.mms",
    "com.coloros.mms",
    "com.vivo.message",
    "com.transsion.mms",
    "com.oneplus.mms",
    "com.sonyericsson.conversations",
    "com.htc.sense.mms",
    "com.motorola.messaging"
  )

  val DEFAULT_GMAIL_PACKAGES = setOf(
    "com.google.android.gm",
    "com.google.android.gm.lite"
  )

  data class ConfigSnapshot(
    val enabled: Boolean,
    val bankPackages: Set<String>,
    val captureSms: Boolean,
    val captureGmail: Boolean,
    val smsPackages: Set<String>,
    val gmailPackages: Set<String>
  )

  @Volatile
  private var cached: ConfigSnapshot? = null

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun normalizeSet(items: Collection<String>?): Set<String> {
    if (items == null) return emptySet()
    return items.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
  }

  @Synchronized
  fun save(
    context: Context,
    enabled: Boolean,
    bankPackages: List<String>,
    captureSms: Boolean,
    captureGmail: Boolean,
    smsPackages: List<String> = emptyList(),
    gmailPackages: List<String> = emptyList()
  ) {
    val normBanks = normalizeSet(bankPackages)
    val normSms = if (smsPackages.isNotEmpty()) normalizeSet(smsPackages) else DEFAULT_SMS_PACKAGES
    val normGmail = if (gmailPackages.isNotEmpty()) normalizeSet(gmailPackages) else DEFAULT_GMAIL_PACKAGES

    val snap = ConfigSnapshot(
      enabled = enabled,
      bankPackages = normBanks,
      captureSms = captureSms,
      captureGmail = captureGmail,
      smsPackages = normSms,
      gmailPackages = normGmail
    )
    cached = snap
    prefs(context)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .putStringSet(KEY_BANK_PACKAGES, normBanks)
      .putBoolean(KEY_CAPTURE_SMS, captureSms)
      .putBoolean(KEY_CAPTURE_GMAIL, captureGmail)
      .putStringSet(KEY_SMS_PACKAGES, normSms)
      .putStringSet(KEY_GMAIL_PACKAGES, normGmail)
      .commit()
  }

  @Synchronized
  fun load(context: Context): ConfigSnapshot {
    cached?.let { return it }
    val p = prefs(context)
    // Seamless one-time migration from v2 store if v3 hasn't been written yet.
    if (!p.contains(KEY_ENABLED)) {
      val legacy = context.applicationContext.getSharedPreferences(
        "wallex_capture_config_v2",
        Context.MODE_PRIVATE
      )
      if (legacy.contains(KEY_ENABLED)) {
        val snap = ConfigSnapshot(
          enabled = legacy.getBoolean(KEY_ENABLED, false),
          bankPackages = normalizeSet(legacy.getStringSet("allowed_packages", emptySet())),
          captureSms = false,
          captureGmail = false,
          smsPackages = DEFAULT_SMS_PACKAGES,
          gmailPackages = DEFAULT_GMAIL_PACKAGES
        )
        cached = snap
        return snap
      }
    }

    val snap = ConfigSnapshot(
      enabled = p.getBoolean(KEY_ENABLED, false),
      bankPackages = normalizeSet(p.getStringSet(KEY_BANK_PACKAGES, emptySet())),
      captureSms = p.getBoolean(KEY_CAPTURE_SMS, false),
      captureGmail = p.getBoolean(KEY_CAPTURE_GMAIL, false),
      smsPackages = normalizeSet(p.getStringSet(KEY_SMS_PACKAGES, DEFAULT_SMS_PACKAGES))
        .ifEmpty { DEFAULT_SMS_PACKAGES },
      gmailPackages = normalizeSet(p.getStringSet(KEY_GMAIL_PACKAGES, DEFAULT_GMAIL_PACKAGES))
        .ifEmpty { DEFAULT_GMAIL_PACKAGES }
    )
    cached = snap
    return snap
  }

  fun isEnabled(context: Context): Boolean = load(context).enabled

  fun getDefaultSmsPackageSafe(context: Context): String? {
    return try {
      Telephony.Sms.getDefaultSmsPackage(context.applicationContext)
        ?.trim()
        ?.lowercase()
        ?.takeIf { it.isNotEmpty() }
    } catch (_: Exception) {
      null
    }
  }

  /**
   * Returns the capture channel ("bank_app" | "sms" | "gmail") if this package should be
   * inspected right now, or null to drop immediately.
   */
  fun resolveChannel(context: Context, packageName: String): String? {
    val pkg = packageName.trim().lowercase()
    if (pkg.isEmpty()) return null
    val cfg = load(context)
    if (!cfg.enabled) return null

    if (cfg.bankPackages.contains(pkg)) return "bank_app"
    if (cfg.captureSms) {
      if (cfg.smsPackages.contains(pkg)) return "sms"
      val defSms = getDefaultSmsPackageSafe(context)
      if (defSms != null && defSms == pkg) return "sms"
    }
    if (cfg.captureGmail && cfg.gmailPackages.contains(pkg)) return "gmail"
    return null
  }

  /**
   * Strict native-layer privacy gate for SMS and Gmail notifications so personal chats
   * and non-banking emails are dropped in memory and NEVER stored or sent to JS.
   */
  private val BANK_HINT_RE = Regex(
    "(?:\\b(?:ubl|united\\s+bank|hbl|habib\\s+bank|mcb|allied\\s+bank|myabl|abl|meezan|" +
      "alfalah|alfa|sadapay|sada\\s+pay|nayapay|naya\\s+pay|jazzcash|jazz\\s+cash|mobilink|" +
      "easypaisa|easy\\s+paisa|telenor\\s+bank|zindigi|konnect|upaisa|faysal\\s+bank|faysal|" +
      "askari|akbl|digibop|bank\\s+of\\s+punjab|bop|nbp|national\\s+bank|soneri|js\\s+bank|" +
      "jsbl|habibmetro|habib\\s+metro|standard\\s+chartered|stanchart|scb|dubai\\s+islamic|" +
      "dib|bankislami|bank\\s+islami|albaraka|al\\s+baraka|makramah|summit\\s+bank|fwbl|" +
      "raast|ibft|1link|paypak|visa|mastercard|debit\\s+card|credit\\s+card|bank\\s+account|" +
      "a/c|iban|atm)\\b|\\b(?:8558|3737|8257|4250|9988|9909|8222|8116|9911|8822|8425|9009|" +
      "7227|8080|2255|8627|3427|8338|8727|9237|9066|8181|9925|2627|6226)\\b)",
    RegexOption.IGNORE_CASE
  )

  private val TX_MONEY_CUE_RE = Regex(
    "(?:\\b(?:pkr|rs\\.?|usd|eur|gbp|aed|sar|inr|debited|credited|deducted|charged|spent|" +
      "paid|sent|received|withdrawn|withdrew|transferred|deposited|refunded|purchase|purchased|" +
      "transaction|payment|cash\\s*out|dr|cr)\\b|[\\$€£₹]|روپے)",
    RegexOption.IGNORE_CASE
  )

  fun passesChannelPrivacyGate(channel: String, title: String, text: String): Boolean {
    if (channel == "bank_app") return true
    val combined = "$title\n$text"
    return BANK_HINT_RE.containsMatchIn(combined) && TX_MONEY_CUE_RE.containsMatchIn(combined)
  }

  @Synchronized
  fun clear(context: Context) {
    cached = ConfigSnapshot(
      enabled = false,
      bankPackages = emptySet(),
      captureSms = false,
      captureGmail = false,
      smsPackages = DEFAULT_SMS_PACKAGES,
      gmailPackages = DEFAULT_GMAIL_PACKAGES
    )
    prefs(context).edit().clear().commit()
    context.applicationContext
      .getSharedPreferences("wallex_capture_config_v2", Context.MODE_PRIVATE)
      .edit()
      .clear()
      .commit()
  }
}

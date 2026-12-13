package expo.modules.bankcapture

import android.content.Context

/**
 * Single source of truth for native notification filtering, synced from JS.
 * Uses synchronous `.commit()` so configuration changes survive immediate OEM process kills.
 */
object NativeCaptureConfigStore {
  private const val PREFS = "wallex_capture_config_v2"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_ALLOWED_PACKAGES = "allowed_packages"

  @Volatile
  private var cachedEnabled: Boolean? = null

  @Volatile
  private var cachedPackages: Set<String>? = null

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  @Synchronized
  fun save(context: Context, enabled: Boolean, allowedPackages: List<String>) {
    val normalized = allowedPackages
      .map { it.trim().lowercase() }
      .filter { it.isNotEmpty() }
      .toSet()
    cachedEnabled = enabled
    cachedPackages = normalized
    prefs(context)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .putStringSet(KEY_ALLOWED_PACKAGES, normalized)
      .commit()
  }

  @Synchronized
  fun isEnabled(context: Context): Boolean {
    cachedEnabled?.let { return it }
    val value = prefs(context).getBoolean(KEY_ENABLED, false)
    cachedEnabled = value
    return value
  }

  @Synchronized
  fun allowedPackages(context: Context): Set<String> {
    cachedPackages?.let { return it }
    val raw = prefs(context).getStringSet(KEY_ALLOWED_PACKAGES, emptySet()) ?: emptySet()
    val copy = raw.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
    cachedPackages = copy
    return copy
  }

  fun isPackageAllowed(context: Context, packageName: String): Boolean {
    val pkg = packageName.trim().lowercase()
    if (pkg.isEmpty()) return false
    val allowed = allowedPackages(context)
    if (allowed.isEmpty()) return false
    return allowed.contains(pkg)
  }

  @Synchronized
  fun clear(context: Context) {
    cachedEnabled = false
    cachedPackages = emptySet()
    prefs(context).edit().clear().commit()
  }
}

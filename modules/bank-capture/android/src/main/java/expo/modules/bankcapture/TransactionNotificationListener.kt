package expo.modules.bankcapture

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

/**
 * Reads posted notifications ONLY from user-enabled banking / wallet packages synced into
 * NativeCaptureConfigStore, persists them durably in NotificationSpillStore (two-phase ACK)
 * on a dedicated background thread (zero main-thread fsync / ANR risk), and emits live events
 * only while JS is actively observing.
 */
class TransactionNotificationListener : NotificationListenerService() {

  override fun onListenerConnected() {
    super.onListenerConnected()
    activeInstance = WeakReference(this)
    isServiceBound = true
  }

  override fun onListenerDisconnected() {
    super.onListenerDisconnected()
    if (activeInstance?.get() === this) {
      isServiceBound = false
      activeInstance = null
    }
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
      NativeCaptureConfigStore.isEnabled(applicationContext)
    ) {
      requestRebindWithCooldown(applicationContext)
    }
  }

  override fun onDestroy() {
    if (activeInstance?.get() === this) {
      isServiceBound = false
      activeInstance = null
    }
    super.onDestroy()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    val appCtx = applicationContext
    worker.execute {
      try {
        processStatusBarNotification(appCtx, sbn, emitLive = true)
      } catch (_: Exception) {
        // Never crash the notification listener service process.
      }
    }
  }

  companion object {
    private const val REBIND_COOLDOWN_MS = 30_000L

    private val worker = Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "wallex-capture-worker").apply { isDaemon = true }
    }

    @Volatile
    var isServiceBound: Boolean = false

    @Volatile
    var lastEventAt: Long = 0L

    @Volatile
    private var lastRebindAt: Long = 0L

    @Volatile
    private var activeInstance: WeakReference<TransactionNotificationListener>? = null

    private fun isRedactedSensitive(text: String): Boolean {
      val lower = text.trim().lowercase()
      return lower == "sensitive notification content hidden" ||
        lower == "contents hidden" ||
        lower == "content hidden"
    }

    /**
     * Extract notification body while eliminating Android BigTextStyle duplication
     * (where EXTRA_TEXT is a truncated preview of EXTRA_BIG_TEXT, which previously
     * duplicated bank amounts/fees when joined together).
     */
    private fun extractCleanBody(extras: android.os.Bundle): String {
      val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
      val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
      val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()

      val parts = ArrayList<String>()
      if (bigText.isNotEmpty() && !isRedactedSensitive(bigText)) {
        parts.add(bigText)
      }

      if (shortText.isNotEmpty() && !isRedactedSensitive(shortText)) {
        val strippedShort = shortText.trimEnd('.', '…', ' ')
        val alreadyCoveredByBig = bigText.isNotEmpty() && (
          bigText.equals(shortText, ignoreCase = true) ||
            bigText.contains(shortText, ignoreCase = true) ||
            (strippedShort.length >= 12 && bigText.startsWith(strippedShort, ignoreCase = true))
          )
        if (!alreadyCoveredByBig) {
          parts.add(shortText)
        }
      }

      extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.forEach { rawLine ->
        val line = rawLine?.toString()?.trim().orEmpty()
        if (line.isNotEmpty() && !isRedactedSensitive(line)) {
          val covered = parts.any { existing -> existing.contains(line, ignoreCase = true) }
          if (!covered) parts.add(line)
        }
      }

      if (subText.isNotEmpty() && !isRedactedSensitive(subText)) {
        val covered = parts.any { existing -> existing.contains(subText, ignoreCase = true) }
        if (!covered) parts.add(subText)
      }

      return parts.joinToString("\n")
    }

    fun processStatusBarNotification(
      context: Context,
      sbn: StatusBarNotification,
      emitLive: Boolean = true
    ): Boolean {
      if (sbn.isOngoing) return false
      val notification = sbn.notification ?: return false
      // Skip Android group summary banners ("2 new notifications") that duplicate child items.
      if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return false

      val pkg = sbn.packageName ?: return false
      if (pkg == context.packageName) return false

      // Enforce master switch + linked packages right at the native layer.
      if (!NativeCaptureConfigStore.isEnabled(context)) return false
      if (!NativeCaptureConfigStore.isPackageAllowed(context, pkg)) return false

      val extras = notification.extras ?: return false

      val title = sequenceOf(
        extras.getCharSequence(Notification.EXTRA_TITLE_BIG)?.toString(),
        extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
      ).filterNotNull().map { it.trim() }.firstOrNull { it.isNotEmpty() && !isRedactedSensitive(it) }.orEmpty()

      val text = extractCleanBody(extras)
      if (title.isBlank() && text.isBlank()) return false

      val postTime = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis()
      val record = NotificationSpillStore.append(
        context = context,
        sbnKey = sbn.key ?: "",
        notificationId = sbn.id,
        tag = sbn.tag ?: "",
        packageName = pkg,
        title = title,
        text = text,
        postTime = postTime
      ) ?: return false

      lastEventAt = System.currentTimeMillis()
      if (emitLive) {
        BankCaptureBridge.emitIfObserving(record)
      }
      return true
    }

    /** Scan currently visible notifications in the Android shade for allowed banks. */
    fun scanActive(context: Context): Int {
      val listener = activeInstance?.get() ?: return 0
      if (!isServiceBound) return 0
      val active = try {
        listener.activeNotifications
      } catch (_: Exception) {
        return 0
      } ?: return 0

      var added = 0
      for (sbn in active) {
        // emitLive = false because the JS caller immediately drains via peekPendingNotifications().
        if (sbn != null && processStatusBarNotification(context, sbn, emitLive = false)) {
          added += 1
        }
      }
      return added
    }

    private fun requestRebindWithCooldown(context: Context): Boolean {
      val now = System.currentTimeMillis()
      if (now - lastRebindAt < REBIND_COOLDOWN_MS) return false
      lastRebindAt = now
      return requestRebindSafe(context)
    }

    fun requestRebindSafe(context: Context): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
      return try {
        requestRebind(
          ComponentName(context.applicationContext, TransactionNotificationListener::class.java)
        )
        true
      } catch (_: Exception) {
        false
      }
    }
  }
}

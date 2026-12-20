package expo.modules.bankcapture

import android.app.Notification
import android.app.Person
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

/**
 * Live Android NotificationListenerService (v3).
 *
 * Reads posted notifications ONLY from user-enabled channels in NativeCaptureConfigStore
 * (linked bank apps, plus optional SMS & Gmail strictly gated to bank/transaction messages),
 * extracts full content across BigTextStyle, MessagingStyle (Google/Samsung SMS), and
 * InboxStyle (Gmail), persists durably in NotificationSpillStore, and dispatches live events
 * to JS on the Android Main Looper.
 */
class TransactionNotificationListener : NotificationListenerService() {

  override fun onListenerConnected() {
    super.onListenerConnected()
    activeInstance = WeakReference(this)
    isServiceBound = true
    // Catch any active status-bar alerts immediately when the OS binds our listener.
    val appCtx = applicationContext
    worker.execute {
      try {
        scanActive(appCtx, emitLive = true)
      } catch (_: Exception) {
        // Never crash the notification listener service process.
      }
    }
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
    private const val REBIND_COOLDOWN_MS = 20_000L

    private val worker = Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "wallex-capture-worker").apply { isDaemon = true }
    }

    private val MULTI_SUMMARY_COUNT_RE = Regex("^\\d+\\s+(?:new\\s+)?(?:messages|emails|notifications)", RegexOption.IGNORE_CASE)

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

    @Suppress("DEPRECATION")
    private fun extractMessagingStyleLatest(extras: Bundle): Pair<String, String>? {
      val rawMessages = extras.getParcelableArray(Notification.EXTRA_MESSAGES) ?: return null
      if (rawMessages.isEmpty()) return null

      // Take the latest message in the thread so older chat messages in the same SMS thread
      // (e.g. previous bank alerts from 8558 or 8257) never get re-parsed as today's transaction!
      for (i in rawMessages.size - 1 downTo 0) {
        val bundle = rawMessages[i] as? Bundle ?: continue
        val msgText = bundle.getCharSequence("text")?.toString()?.trim().orEmpty()
        if (msgText.isEmpty() || isRedactedSensitive(msgText)) continue

        var sender = bundle.getCharSequence("sender")?.toString()?.trim().orEmpty()
        if (sender.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          val person = bundle.getParcelable<Person>("sender_person")
          sender = person?.name?.toString()?.trim().orEmpty()
        }
        return Pair(sender, msgText)
      }
      return null
    }

    /**
     * Extract clean notification title & body while eliminating BigTextStyle duplication
     * AND supporting Android MessagingStyle (SMS) + InboxStyle (Gmail).
     */
    private fun extractCleanTitleAndBody(extras: Bundle, channel: String): Pair<String, String> {
      var title = sequenceOf(
        extras.getCharSequence(Notification.EXTRA_TITLE_BIG)?.toString(),
        extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
        extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()
      )
        .filterNotNull()
        .map { it.trim() }
        .firstOrNull { it.isNotEmpty() && !isRedactedSensitive(it) }
        .orEmpty()

      // For SMS MessagingStyle (Google Messages / Samsung Messages), always grab the latest
      // individual message bubble so older SMS messages in the same bank short-code thread
      // don't pollute amounts or dates.
      if (channel == "sms") {
        val latestSms = extractMessagingStyleLatest(extras)
        if (latestSms != null) {
          val (sender, msgBody) = latestSms
          if (title.isEmpty() && sender.isNotEmpty()) {
            title = sender
          } else if (sender.isNotEmpty() && !title.contains(sender, ignoreCase = true)) {
            title = "$sender · $title"
          }
          return Pair(title, msgBody)
        }
      }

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
            (strippedShort.length >= 10 && bigText.startsWith(strippedShort, ignoreCase = true))
          )
        if (!alreadyCoveredByBig) {
          // For Gmail, EXTRA_TEXT is often the Subject line while EXTRA_BIG_TEXT is the body preview.
          if (channel == "gmail") {
            parts.add(0, shortText)
          } else {
            parts.add(shortText)
          }
        }
      }

      // Include EXTRA_TEXT_LINES only when bigText/shortText did not already supply the body
      // (or single-line inbox summary). Avoid concatenating multiple unrelated emails.
      val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
      if (lines != null && lines.isNotEmpty()) {
        val cleanLines = lines
          .mapNotNull { it?.toString()?.trim() }
          .filter { it.isNotEmpty() && !isRedactedSensitive(it) }
        if (channel == "gmail") {
          if (cleanLines.size == 1 && parts.none { it.contains(cleanLines[0], ignoreCase = true) }) {
            parts.add(cleanLines[0])
          }
        } else {
          for (line in cleanLines) {
            if (parts.none { it.contains(line, ignoreCase = true) }) {
              parts.add(line)
            }
          }
        }
      }

      if (subText.isNotEmpty() && !isRedactedSensitive(subText)) {
        val isGmailAccountEmail = channel == "gmail" && subText.contains("@")
        if (!isGmailAccountEmail && parts.none { it.contains(subText, ignoreCase = true) }) {
          parts.add(subText)
        }
      }

      return Pair(title, parts.joinToString("\n"))
    }

    fun processStatusBarNotification(
      context: Context,
      sbn: StatusBarNotification,
      emitLive: Boolean = true
    ): Boolean {
      if (sbn.isOngoing) return false
      val notification = sbn.notification ?: return false
      val pkg = sbn.packageName ?: return false
      if (pkg == context.packageName) return false

      // Enforce master switch + enabled channel (bank_app / sms / gmail) right at native layer.
      val channel = NativeCaptureConfigStore.resolveChannel(context, pkg) ?: return false

      val extras = notification.extras ?: return false

      // Skip Android group summary banners that duplicate individual child notifications.
      val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
      if (isGroupSummary) {
        if (channel != "gmail") return false
        val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
        if (textLines != null && textLines.size > 1) return false
        val preview = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (preview.isEmpty() || MULTI_SUMMARY_COUNT_RE.containsMatchIn(preview)) return false
      }

      val (title, text) = extractCleanTitleAndBody(extras, channel)
      if (title.isBlank() && text.isBlank()) return false

      // Privacy gate: drop non-bank personal SMS chats and non-bank personal Gmail emails in memory.
      if (!NativeCaptureConfigStore.passesChannelPrivacyGate(channel, title, text)) {
        return false
      }

      val postTime = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis()
      val record = NotificationSpillStore.append(
        context = context,
        sbnKey = sbn.key ?: "",
        notificationId = sbn.id,
        tag = sbn.tag ?: "",
        packageName = pkg,
        sourceChannel = channel,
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

    /** Scan currently visible notifications in the Android shade for enabled channels. */
    fun scanActive(context: Context, emitLive: Boolean = false): Int {
      val listener = activeInstance?.get() ?: return 0
      if (!isServiceBound) return 0
      val active = try {
        listener.activeNotifications
      } catch (_: Exception) {
        return 0
      } ?: return 0

      var added = 0
      for (sbn in active) {
        if (sbn != null && processStatusBarNotification(context, sbn, emitLive = emitLive)) {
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

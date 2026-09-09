package expo.modules.bankcapture

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.app.Notification

/**
 * Reads posted notifications from linked banking apps and forwards them to JS.
 * Requires the user to enable Notification access in Android settings.
 */
class TransactionNotificationListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    if (sbn.isOngoing) return
    val pkg = sbn.packageName ?: return
    // Ignore our own notifications
    if (pkg == applicationContext.packageName) return

    val extras = sbn.notification?.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
    val text = sequenceOf(
      extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
      extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
      extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
    ).filterNotNull().filter { it.isNotBlank() }.distinct().joinToString("\n")

    if (title.isBlank() && text.isBlank()) return

    BankCaptureBridge.emitNotification(
      packageName = pkg,
      title = title,
      text = text,
      postTime = sbn.postTime
    )
  }
}

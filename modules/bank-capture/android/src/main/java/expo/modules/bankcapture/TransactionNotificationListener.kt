package expo.modules.bankcapture

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.app.Notification

/**
 * Reads posted notifications from known banking / wallet apps only and forwards
 * them to JS. Requires the user to enable Notification access in Android settings.
 *
 * Filtering at the native layer (not only in JS) keeps unrelated notification
 * content off-device and reduces Play Protect “notification spyware” signals.
 */
class TransactionNotificationListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    if (sbn.isOngoing) return
    val pkg = sbn.packageName ?: return
    if (pkg == applicationContext.packageName) return
    if (!KNOWN_BANK_PACKAGES.contains(pkg)) return

    val extras = sbn.notification?.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
    val text = sequenceOf(
      extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
      extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
      extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
    ).filterNotNull().filter { it.isNotBlank() }.distinct().joinToString("\n")

    if (title.isBlank() && text.isBlank()) return

    BankCaptureBridge.emitNotification(
      context = applicationContext,
      packageName = pkg,
      title = title,
      text = text,
      postTime = sbn.postTime
    )
  }

  companion object {
    /** Keep in sync with constants/bankPackages.ts `packages` arrays. */
    private val KNOWN_BANK_PACKAGES = setOf(
      "com.techlogix.mobilinkcustomer",
      "com.ibm.jazzcashbiz",
      "pk.com.telenor.phoenix",
      "com.sadapay.app",
      "com.nayapay.app",
      "com.konasl.hblmobile",
      "com.hbl.android.hblmobile",
      "com.techlogix.mobilinkcustomer.ubl",
      "com.ubl.digital",
      "com.mcb.android",
      "com.abl.mobilebanking",
      "com.meezanbank.app",
      "org.meezan.android",
      "com.bankalfalah.alfa",
      "com.habibmetro.mobile",
      "com.bop.mobile",
      "com.nbp.mobile",
      "com.faysalbank.android",
      "com.askaribank.mobile",
      "com.scb.breezemobile",
      "com.soneribank.mobile",
      "com.jsbl.mobile",
      "com.dibpak.mobile",
      "com.bankislami.mobile",
      "com.bankmakramah.mobile",
      "com.summitbank.mobile",
      "com.fwbl.mobile",
      "com.albaraka.mobile",
    )
  }
}

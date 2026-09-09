package expo.modules.bankcapture

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BankCaptureModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BankCapture")
    Events("onBankNotification")

    OnCreate {
      BankCaptureBridge.emit = { event, payload ->
        sendEvent(event, payload)
      }
    }

    OnDestroy {
      BankCaptureBridge.emit = null
    }

    AsyncFunction("isNotificationAccessEnabled") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      isListenerEnabled(context)
    }

    AsyncFunction("openNotificationListenerSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    AsyncFunction("openBatterySettings") {
      val context = appContext.reactContext ?: return@AsyncFunction
      try {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
      } catch (_: Exception) {
        val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(fallback)
      }
    }

    AsyncFunction("openAutostartSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction
      val candidates = listOf(
        Intent().setComponent(
          ComponentName(
            "com.miui.securitycenter",
            "com.miui.permcenter.autostart.AutoStartManagementActivity"
          )
        ),
        Intent().setComponent(
          ComponentName(
            "com.huawei.systemmanager",
            "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
          )
        ),
        Intent().setComponent(
          ComponentName(
            "com.coloros.safecenter",
            "com.coloros.safecenter.permission.startup.StartupAppListActivity"
          )
        ),
        Intent().setComponent(
          ComponentName(
            "com.vivo.permissionmanager",
            "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
          )
        ),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      )
      for (intent in candidates) {
        try {
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          if (intent.resolveActivity(context.packageManager) != null) {
            context.startActivity(intent)
            return@AsyncFunction
          }
        } catch (_: Exception) {
          // try next
        }
      }
    }
  }

  companion object {
    fun isListenerEnabled(context: Context): Boolean {
      val flat =
        Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
          ?: return false
      val cn = ComponentName(context, TransactionNotificationListener::class.java)
      return flat.split(":").any { entry ->
        val parsed = ComponentName.unflattenFromString(entry) ?: return@any false
        parsed.packageName == cn.packageName && parsed.className == cn.className
      }
    }
  }
}

object BankCaptureBridge {
  @Volatile
  var emit: ((String, Map<String, Any?>) -> Unit)? = null

  fun emitNotification(packageName: String, title: String, text: String, postTime: Long) {
    emit?.invoke(
      "onBankNotification",
      mapOf(
        "packageName" to packageName,
        "title" to title,
        "text" to text,
        "postTime" to postTime.toDouble()
      )
    )
  }
}

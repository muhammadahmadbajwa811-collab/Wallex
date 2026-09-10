package expo.modules.bankcapture

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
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

    AsyncFunction("getDeviceHints") {
      deviceHints()
    }

    AsyncFunction("drainPendingNotifications") {
      val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      NotificationSpillStore.drain(context)
    }

    AsyncFunction("openNotificationListenerSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val candidates = listOf(
        Intent("android.settings.NOTIFICATION_LISTENER_DETAIL_SETTINGS").apply {
          putExtra(
            "android.provider.extra.NOTIFICATION_LISTENER_COMPONENT_NAME",
            ComponentName(context, TransactionNotificationListener::class.java).flattenToString()
          )
        },
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      )
      launchFirstResolvable(context, candidates)
    }

    AsyncFunction("openBatterySettings") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      // Never use ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS — Play Protect risk.
      val candidates = buildList {
        addAll(oemBatteryIntents(context))
        add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        add(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
        )
      }
      launchFirstResolvable(context, candidates)
    }

    AsyncFunction("openAutostartSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val candidates = buildList {
        addAll(oemAutostartIntents())
        add(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
        )
      }
      launchFirstResolvable(context, candidates)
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

    fun deviceFamily(): String {
      val blob = listOf(Build.MANUFACTURER, Build.BRAND, Build.MODEL)
        .joinToString(" ")
        .lowercase()
      return when {
        blob.contains("samsung") -> "samsung"
        blob.contains("google") || blob.contains("pixel") -> "google"
        blob.contains("xiaomi") || blob.contains("redmi") || blob.contains("poco") ||
          blob.contains("miui") || blob.contains("hyperos") -> "xiaomi"
        blob.contains("vivo") || blob.contains("iqoo") -> "vivo"
        blob.contains("oppo") || blob.contains("oneplus") || blob.contains("realme") ||
          blob.contains("coloros") -> "oppo"
        blob.contains("huawei") || blob.contains("honor") -> "huawei"
        blob.contains("infinix") || blob.contains("tecno") || blob.contains("itel") ||
          blob.contains("transsion") -> "transsion"
        blob.contains("motorola") || blob.contains("moto") -> "motorola"
        blob.contains("nokia") || blob.contains("hmd") -> "nokia"
        else -> "other"
      }
    }

    fun deviceHints(): Map<String, Any?> =
      mapOf(
        "manufacturer" to (Build.MANUFACTURER ?: ""),
        "brand" to (Build.BRAND ?: ""),
        "model" to (Build.MODEL ?: ""),
        "family" to deviceFamily(),
        "sdkInt" to Build.VERSION.SDK_INT
      )

    private fun component(pkg: String, cls: String) =
      Intent().setComponent(ComponentName(pkg, cls))

    fun oemAutostartIntents(): List<Intent> =
      listOf(
        // Xiaomi / Redmi / POCO (MIUI / HyperOS)
        component("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
        component("com.miui.securitycenter", "com.miui.powercenter.PowerSettings"),
        // Huawei / Honor
        component("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
        component("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"),
        component("com.hihonor.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
        // Oppo / Realme / OnePlus (ColorOS / Oxygen / Realme UI)
        component("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
        component("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
        component("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
        component("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
        component("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
        // Vivo / iQOO
        component("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
        component("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
        component("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"),
        // Samsung
        component("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
        component("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity"),
        // Transsion (Infinix / Tecno / itel)
        component("com.transsion.phonemanager", "com.transsion.phonemanager.module.appmanager.AppManagerActivity"),
        component("com.itel.safecenter", "com.itel.safecenter.permission.startup.StartupAppListActivity"),
        // Asus
        component("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"),
        // Letv / LeEco
        component("com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity")
      )

    fun oemBatteryIntents(context: Context): List<Intent> =
      listOf(
        component("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity").apply {
          putExtra("package_name", context.packageName)
          putExtra("package_label", "Expense Tracker")
        },
        component("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
        component("com.hihonor.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
        component("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"),
        component("com.oplus.battery", "com.oplus.battery.ui.BatteryMainActivity"),
        component("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"),
        component("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
        component("com.samsung.android.sm_cn", "com.samsung.android.sm.ui.battery.BatteryActivity"),
        Intent().setAction("com.samsung.android.sm.ACTION_BATTERY").setPackage("com.samsung.android.lool"),
        component("com.transsion.phonemanager", "com.transsion.phonemanager.module.powersave.PowerSaveActivity")
      )

    fun launchFirstResolvable(context: Context, candidates: List<Intent>) {
      for (intent in candidates) {
        try {
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          if (intent.resolveActivity(context.packageManager) != null) {
            context.startActivity(intent)
            return
          }
        } catch (_: Exception) {
          // try next OEM / fallback
        }
      }
    }
  }
}

object BankCaptureBridge {
  @Volatile
  var emit: ((String, Map<String, Any?>) -> Unit)? = null

  fun emitNotification(
    context: Context,
    packageName: String,
    title: String,
    text: String,
    postTime: Long
  ) {
    val payload =
      mapOf(
        "packageName" to packageName,
        "title" to title,
        "text" to text,
        "postTime" to postTime.toDouble()
      )
    val sink = emit
    if (sink != null) {
      sink("onBankNotification", payload)
    } else {
      // App process asleep / JS not attached — common on Xiaomi, Vivo, Realme, Infinix.
      NotificationSpillStore.append(context, packageName, title, text, postTime)
    }
  }
}

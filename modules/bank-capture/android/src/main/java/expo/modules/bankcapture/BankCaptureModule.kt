package expo.modules.bankcapture

import android.app.Activity
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class BankCaptureModule : Module() {
  private val ownerToken = Any()

  private fun attachSink() {
    BankCaptureBridge.setSink(ownerToken) { event, payload ->
      sendEvent(event, payload)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("BankCapture")
    Events("onBankNotification")

    // Register immediately on module creation (matches proven v1.1.2 behavior) AND keep active
    // across JS observer lifecycle so live notifications never drop while the app is open.
    OnCreate {
      attachSink()
    }

    OnStartObserving("onBankNotification") {
      attachSink()
    }

    OnDestroy {
      BankCaptureBridge.clearSink(ownerToken)
    }

    AsyncFunction("isNotificationAccessEnabled") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      isListenerEnabled(context)
    }

    AsyncFunction("getDeviceHints") {
      deviceHints()
    }

    AsyncFunction("getListenerHealth") {
      val context = appContext.reactContext
      val accessGranted = context?.let { isListenerEnabled(it) } ?: false
      val pendingCount = context?.let { NotificationSpillStore.count(it) } ?: 0
      val cfg = context?.let { NativeCaptureConfigStore.load(it) }
      val defaultSms = context?.let { NativeCaptureConfigStore.getDefaultSmsPackageSafe(it) } ?: ""
      mapOf(
        "accessGranted" to accessGranted,
        "serviceBound" to TransactionNotificationListener.isServiceBound,
        "pendingCount" to pendingCount,
        "lastEventAt" to TransactionNotificationListener.lastEventAt.toDouble(),
        "configEnabled" to (cfg?.enabled ?: false),
        "allowedPackageCount" to (cfg?.bankPackages?.size ?: 0),
        "captureSms" to (cfg?.captureSms ?: false),
        "captureGmail" to (cfg?.captureGmail ?: false),
        "defaultSmsPackage" to defaultSms,
        "manufacturer" to (Build.MANUFACTURER ?: ""),
        "brand" to (Build.BRAND ?: ""),
        "model" to (Build.MODEL ?: ""),
        "family" to deviceFamily(),
        "sdkInt" to Build.VERSION.SDK_INT
      )
    }

    AsyncFunction("syncCaptureConfig") {
        enabled: Boolean,
        allowedPackages: List<String>,
        captureSms: Boolean,
        captureGmail: Boolean,
        smsPackages: List<String>,
        gmailPackages: List<String> ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      NativeCaptureConfigStore.save(
        context = context,
        enabled = enabled,
        bankPackages = allowedPackages,
        captureSms = captureSms,
        captureGmail = captureGmail,
        smsPackages = smsPackages,
        gmailPackages = gmailPackages
      )
      // If access is granted and user enabled capture while service was unbound, ask Android to bind.
      if (enabled && isListenerEnabled(context) && !TransactionNotificationListener.isServiceBound) {
        TransactionNotificationListener.requestRebindSafe(context)
      }
      true
    }

    AsyncFunction("getInstalledPackages") { candidates: List<String> ->
      val context = appContext.reactContext ?: return@AsyncFunction emptyList<String>()
      val pm = context.packageManager
      candidates.filter { pkg ->
        val clean = pkg.trim()
        clean.isNotEmpty() && isPackageInstalled(pm, clean)
      }
    }

    AsyncFunction("peekPendingNotifications") {
      val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      NotificationSpillStore.peek(context)
    }

    AsyncFunction("ackPendingNotifications") { spillIds: List<String> ->
      val context = appContext.reactContext ?: return@AsyncFunction 0
      NotificationSpillStore.ack(context, spillIds)
    }

    AsyncFunction("clearPendingNotifications") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      NotificationSpillStore.clear(context)
      true
    }

    AsyncFunction("scanActiveNotifications") {
      val context = appContext.reactContext ?: return@AsyncFunction 0
      TransactionNotificationListener.scanActive(context, emitLive = false)
    }

    AsyncFunction("requestRebindListener") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      TransactionNotificationListener.requestRebindSafe(context)
    }

    AsyncFunction("openNotificationListenerSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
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
      launchFirstResolvableOnMain(context, appContext.currentActivity, candidates)
    }

    AsyncFunction("openBatterySettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      // Never use ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS — Play Protect risk.
      val candidates = buildList {
        addAll(oemBatteryIntents(context, deviceFamily()))
        add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        add(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
        )
      }
      launchFirstResolvableOnMain(context, appContext.currentActivity, candidates)
    }

    AsyncFunction("openAutostartSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      val candidates = buildList {
        addAll(oemAutostartIntents(deviceFamily()))
        add(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
        )
      }
      launchFirstResolvableOnMain(context, appContext.currentActivity, candidates)
    }
  }

  companion object {
    @Suppress("DEPRECATION")
    private fun isPackageInstalled(pm: PackageManager, packageName: String): Boolean {
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
        } else {
          pm.getPackageInfo(packageName, 0)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    fun isListenerEnabled(context: Context): Boolean {
      val cn = ComponentName(context, TransactionNotificationListener::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        try {
          val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          if (nm != null) {
            return nm.isNotificationListenerAccessGranted(cn)
          }
        } catch (_: Exception) {
          // Fall back to Settings.Secure below.
        }
      }
      val flat =
        Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
          ?: return false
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

    private fun appLabel(context: Context): String {
      return try {
        context.packageManager.getApplicationLabel(context.applicationInfo)?.toString()?.takeIf { it.isNotBlank() }
          ?: "Wallex"
      } catch (_: Exception) {
        "Wallex"
      }
    }

    fun oemAutostartIntents(family: String): List<Intent> =
      when (family) {
        "xiaomi" -> listOf(
          component("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
          component("com.miui.securitycenter", "com.miui.powercenter.PowerSettings")
        )
        "huawei" -> listOf(
          component("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
          component("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"),
          component("com.hihonor.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")
        )
        "oppo" -> listOf(
          component("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
          component("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
          component("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
          component("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
          component("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")
        )
        "vivo" -> listOf(
          component("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
          component("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
          component("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity")
        )
        "samsung" -> listOf(
          component("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
          component("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity")
        )
        "transsion" -> listOf(
          component("com.transsion.phonemanager", "com.transsion.phonemanager.module.appmanager.AppManagerActivity"),
          component("com.itel.safecenter", "com.itel.safecenter.permission.startup.StartupAppListActivity")
        )
        else -> listOf(
          component("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity")
        )
      }

    fun oemBatteryIntents(context: Context, family: String): List<Intent> =
      when (family) {
        "xiaomi" -> listOf(
          component("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity").apply {
            putExtra("package_name", context.packageName)
            putExtra("package_label", appLabel(context))
          }
        )
        "huawei" -> listOf(
          component("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
          component("com.hihonor.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity")
        )
        "oppo" -> listOf(
          component("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"),
          component("com.oplus.battery", "com.oplus.battery.ui.BatteryMainActivity")
        )
        "vivo" -> listOf(
          component("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity")
        )
        "samsung" -> listOf(
          component("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
          component("com.samsung.android.sm_cn", "com.samsung.android.sm.ui.battery.BatteryActivity"),
          Intent().setAction("com.samsung.android.sm.ACTION_BATTERY").setPackage("com.samsung.android.lool")
        )
        "transsion" -> listOf(
          component("com.transsion.phonemanager", "com.transsion.phonemanager.module.powersave.PowerSaveActivity")
        )
        else -> emptyList()
      }

    fun launchFirstResolvableOnMain(
      context: Context,
      activity: Activity?,
      candidates: List<Intent>
    ): Boolean {
      val launch = {
        var launched = false
        for (intent in candidates) {
          try {
            if (intent.resolveActivity(context.packageManager) != null) {
              if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
                activity.startActivity(intent)
              } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
              }
              launched = true
              break
            }
          } catch (_: Exception) {
            // Try next OEM / fallback intent.
          }
        }
        launched
      }

      if (Looper.myLooper() == Looper.getMainLooper()) {
        return launch()
      }
      val result = AtomicBoolean(false)
      val latch = CountDownLatch(1)
      Handler(Looper.getMainLooper()).post {
        try {
          result.set(launch())
        } finally {
          latch.countDown()
        }
      }
      latch.await(2, TimeUnit.SECONDS)
      return result.get()
    }
  }
}

object BankCaptureBridge {
  private val mainHandler = Handler(Looper.getMainLooper())

  @Volatile
  private var owner: Any? = null

  @Volatile
  private var emit: ((String, Map<String, Any?>) -> Unit)? = null

  @Synchronized
  fun setSink(token: Any, sink: (String, Map<String, Any?>) -> Unit) {
    owner = token
    emit = sink
  }

  @Synchronized
  fun clearSink(token: Any) {
    if (owner === token) {
      owner = null
      emit = null
    }
  }

  fun emitIfObserving(record: SpillRecord) {
    val payload = record.toEventMap()
    // Dispatch on Android Main Looper so React Native Fabric / Expo Modules never drop
    // live events sent from the NotificationListenerService worker thread.
    mainHandler.post {
      val sink = emit ?: return@post
      try {
        sink("onBankNotification", payload)
      } catch (_: Exception) {
        // Record stays safely in NotificationSpillStore until next peek + ack.
      }
    }
  }
}

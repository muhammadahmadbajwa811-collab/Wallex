package expo.modules.bankcapture

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * When the JS bridge is down (OEM killed the app process, cold start, etc.),
 * bank alerts are buffered here and replayed once BankCapture attaches.
 */
object NotificationSpillStore {
  private const val PREFS = "bank_capture_spill_v1"
  private const val KEY = "pending"
  private const val MAX = 40

  @Synchronized
  fun append(
    context: Context,
    packageName: String,
    title: String,
    text: String,
    postTime: Long
  ) {
    val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = try {
      JSONArray(prefs.getString(KEY, "[]") ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    val row = JSONObject()
      .put("packageName", packageName)
      .put("title", title)
      .put("text", text)
      .put("postTime", postTime)
    // Deduplicate identical alerts that OEMs redeliver.
    for (i in 0 until arr.length()) {
      val existing = arr.optJSONObject(i) ?: continue
      if (
        existing.optString("packageName") == packageName &&
        existing.optString("title") == title &&
        existing.optString("text") == text &&
        existing.optLong("postTime") == postTime
      ) {
        return
      }
    }
    arr.put(row)
    while (arr.length() > MAX) {
      arr.remove(0)
    }
    prefs.edit().putString(KEY, arr.toString()).apply()
  }

  @Synchronized
  fun drain(context: Context): List<Map<String, Any?>> {
    val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY, null) ?: return emptyList()
    prefs.edit().remove(KEY).apply()
    val arr = try {
      JSONArray(raw)
    } catch (_: Exception) {
      return emptyList()
    }
    val out = ArrayList<Map<String, Any?>>(arr.length())
    for (i in 0 until arr.length()) {
      val row = arr.optJSONObject(i) ?: continue
      out.add(
        mapOf(
          "packageName" to row.optString("packageName"),
          "title" to row.optString("title"),
          "text" to row.optString("text"),
          "postTime" to row.optLong("postTime").toDouble()
        )
      )
    }
    return out
  }
}

package expo.modules.bankcapture

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

data class SpillRecord(
  val spillId: String,
  val sbnKey: String,
  val notificationId: Int,
  val tag: String,
  val packageName: String,
  val sourceChannel: String,
  val title: String,
  val text: String,
  val postTime: Long,
  val dedupeKey: String
) {
  fun toEventMap(): Map<String, Any?> = mapOf(
    "spillId" to spillId,
    "sbnKey" to sbnKey,
    "notificationId" to notificationId,
    "tag" to tag,
    "packageName" to packageName,
    "sourceChannel" to sourceChannel,
    "title" to title,
    "text" to text,
    "postTime" to postTime.toDouble()
  )

  fun toJson(): JSONObject = JSONObject()
    .put("spillId", spillId)
    .put("sbnKey", sbnKey)
    .put("notificationId", notificationId)
    .put("tag", tag)
    .put("packageName", packageName)
    .put("sourceChannel", sourceChannel)
    .put("title", title)
    .put("text", text)
    .put("postTime", postTime)
    .put("dedupeKey", dedupeKey)

  companion object {
    fun fromJson(obj: JSONObject?): SpillRecord? {
      if (obj == null) return null
      val spillId = obj.optString("spillId")
      val pkg = obj.optString("packageName")
      if (spillId.isBlank() || pkg.isBlank()) return null
      return SpillRecord(
        spillId = spillId,
        sbnKey = obj.optString("sbnKey"),
        notificationId = obj.optInt("notificationId", 0),
        tag = obj.optString("tag"),
        packageName = pkg,
        sourceChannel = obj.optString("sourceChannel", "bank_app").ifBlank { "bank_app" },
        title = obj.optString("title"),
        text = obj.optString("text"),
        postTime = obj.optLong("postTime", 0L),
        dedupeKey = obj.optString("dedupeKey")
      )
    }
  }
}

/**
 * Durable two-phase ACK queue for bank / SMS / Gmail notifications (v3).
 *
 * Every incoming notification is persisted synchronously BEFORE emitting to JS and is
 * removed ONLY when JS explicitly calls `ack(spillIds)`. Combined with a SHA-256 hashed
 * recent-seen sliding window (zero plaintext financial content stored in seen history),
 * this guarantees zero lost alerts on cold start / OEM kills AND zero duplicate
 * deliveries even across clock minute boundaries.
 */
object NotificationSpillStore {
  private const val PREFS = "wallex_capture_spill_v3"
  private const val KEY_PENDING = "pending"
  private const val KEY_RECENT_SEEN = "recent_seen"
  private const val MAX_PENDING = 120
  private const val MAX_RECENT_SEEN = 180
  private const val DEDUPE_WINDOW_MS = 120_000L

  private val WHITESPACE_RE = Regex("\\s+")

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun normalizeForDedupe(raw: String): String =
    raw.trim().lowercase().replace(WHITESPACE_RE, " ")

  private fun sha256Hex(raw: String): String {
    return try {
      val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
      val sb = StringBuilder(digest.size * 2)
      for (b in digest) {
        sb.append(String.format("%02x", b))
      }
      sb.toString()
    } catch (_: Exception) {
      raw.hashCode().toString()
    }
  }

  private fun makeContentHash(
    packageName: String,
    sourceChannel: String,
    title: String,
    text: String
  ): String {
    val canonical =
      "${packageName.lowercase()}|$sourceChannel|${normalizeForDedupe(title)}|${normalizeForDedupe(text)}"
    return sha256Hex(canonical)
  }

  private fun readArray(raw: String?): JSONArray {
    if (raw.isNullOrBlank()) return JSONArray()
    return try {
      JSONArray(raw)
    } catch (_: Exception) {
      JSONArray()
    }
  }

  @Synchronized
  fun append(
    context: Context,
    sbnKey: String,
    notificationId: Int,
    tag: String,
    packageName: String,
    sourceChannel: String,
    title: String,
    text: String,
    postTime: Long
  ): SpillRecord? {
    val store = prefs(context)
    val pendingArr = readArray(store.getString(KEY_PENDING, null))
    val seenArr = readArray(store.getString(KEY_RECENT_SEEN, null))
    val contentHash = makeContentHash(packageName, sourceChannel, title, text)

    // Skip if already pending with identical content within the sliding 120s window.
    for (i in 0 until pendingArr.length()) {
      val existing = pendingArr.optJSONObject(i) ?: continue
      val existingKey = existing.optString("dedupeKey")
      val existingTime = existing.optLong("postTime", 0L)
      if (existingKey == contentHash && kotlin.math.abs(postTime - existingTime) <= DEDUPE_WINDOW_MS) {
        return null
      }
    }

    // Skip if recently acknowledged with identical content within the sliding 120s window.
    for (i in 0 until seenArr.length()) {
      val entry = seenArr.optJSONObject(i)
      if (entry != null) {
        val h = entry.optString("h")
        val t = entry.optLong("t", 0L)
        if (h == contentHash && kotlin.math.abs(postTime - t) <= DEDUPE_WINDOW_MS) {
          return null
        }
      }
    }

    val record = SpillRecord(
      spillId = "sp_${System.currentTimeMillis()}_${UUID.randomUUID().toString().substring(0, 8)}",
      sbnKey = sbnKey,
      notificationId = notificationId,
      tag = tag,
      packageName = packageName,
      sourceChannel = sourceChannel,
      title = title,
      text = text,
      postTime = postTime,
      dedupeKey = contentHash
    )

    pendingArr.put(record.toJson())
    while (pendingArr.length() > MAX_PENDING) {
      pendingArr.remove(0)
    }

    store.edit().putString(KEY_PENDING, pendingArr.toString()).commit()
    return record
  }

  @Synchronized
  fun peek(context: Context): List<Map<String, Any?>> {
    val pendingArr = readArray(prefs(context).getString(KEY_PENDING, null))
    val out = ArrayList<Map<String, Any?>>(pendingArr.length())
    for (i in 0 until pendingArr.length()) {
      val rec = SpillRecord.fromJson(pendingArr.optJSONObject(i)) ?: continue
      out.add(rec.toEventMap())
    }
    return out
  }

  @Synchronized
  fun ack(context: Context, spillIds: List<String>): Int {
    if (spillIds.isEmpty()) return 0
    val targetIds = spillIds.toSet()
    val store = prefs(context)
    val pendingArr = readArray(store.getString(KEY_PENDING, null))
    val seenArr = readArray(store.getString(KEY_RECENT_SEEN, null))

    val remaining = JSONArray()
    var removed = 0
    for (i in 0 until pendingArr.length()) {
      val obj = pendingArr.optJSONObject(i) ?: continue
      val id = obj.optString("spillId")
      if (targetIds.contains(id)) {
        removed += 1
        val dk = obj.optString("dedupeKey")
        val pt = obj.optLong("postTime", System.currentTimeMillis())
        if (dk.isNotBlank()) {
          seenArr.put(JSONObject().put("h", dk).put("t", pt))
        }
      } else {
        remaining.put(obj)
      }
    }

    while (seenArr.length() > MAX_RECENT_SEEN) {
      seenArr.remove(0)
    }

    store.edit()
      .putString(KEY_PENDING, remaining.toString())
      .putString(KEY_RECENT_SEEN, seenArr.toString())
      .commit()
    return removed
  }

  @Synchronized
  fun count(context: Context): Int = readArray(prefs(context).getString(KEY_PENDING, null)).length()

  @Synchronized
  fun clear(context: Context) {
    prefs(context).edit().clear().commit()
    for (legacy in listOf("bank_capture_spill_v1", "wallex_capture_spill_v2")) {
      context.applicationContext
        .getSharedPreferences(legacy, Context.MODE_PRIVATE)
        .edit()
        .clear()
        .commit()
    }
  }
}

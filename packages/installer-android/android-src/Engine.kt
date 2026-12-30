// SPDX-License-Identifier: GPL-3.0-only
// The installer's engine as the native screens see it: its state, read from the JSON the headless
// page sends on every change (src/app.ts), and the actions sent back to it.
package io.github.tizenshelf.tizenshelf.installer

import android.content.Context
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject

/** A TV as its REST answer gave it: Developer mode and the Host PC IP it started with. */
data class Tv(val ip: String, val name: String, val model: String, val developerMode: Boolean = false, val developerIp: String? = null)

/**
 * A sentence the engine named (types.ts, Words): a key of installer_strings.xml and its values. The
 * screens say it in the phone's language.
 */
data class Words(val key: String, val values: List<String>) {
    fun text(context: Context): String {
        val id = context.resources.getIdentifier(key, "string", context.packageName)
        return if (id == 0) "" else context.getString(id, *values.toTypedArray())
    }
}

data class Problem(val code: String, val words: Words)

/** The box of the TV's dialog under the focus (-1 the switch) and the digits typed into each box. */
data class Typed(val focus: Int, val parts: List<String>)

/** The bytes sent, and the [share] of all from the sending to the hand-off. */
data class Progress(val sent: Long, val total: Long, val share: Float)

/** A newer installer than this one: its tag and its release page on github.com (src/app.ts). */
data class Release(val version: String, val url: String)

/** The TizenShelf the TV says it has (types.ts, store): now, when first asked, and whether older than ours. */
data class StoreOnTv(val version: String, val before: String, val old: Boolean)

/** The engine's InstallerState (packages/installer/src/engine/types.ts), the fields the screens use. */
data class EngineState(
    val step: String = "find",
    val tv: Tv? = null,
    val tvs: List<Tv> = emptyList(),
    val hostIp: String? = null,
    val duid: String? = null,
    val busy: Words? = null,
    val hasIdentity: Boolean = false,
    val identityValidUntil: String? = null,
    /** Six digits to compare with the TV's before the kept certificate goes there (types.ts, compare). */
    val compare: String? = null,
    /** A new certificate on the key the TV's store keeps: nothing is signed, sent or installed. */
    val renewal: Boolean = false,
    val signInUrl: String? = null,
    val progress: Progress? = null,
    val problem: Problem? = null,
    val store: StoreOnTv? = null,
    /** Opening it on the TV (types.ts, opening): opening, open, failed. */
    val opening: String? = null,
    val notices: List<Words> = emptyList(),
    /** Back on Developer mode from a TV that answered: the engine checks only when asked. */
    val paused: Boolean = false,
    /** The TV was just chosen and its first check runs (types.ts, firstCheck): no steps yet. */
    val firstCheck: Boolean = false,
    /** On its page: TizenShelf says that it cannot install, as the TV refuses it (types.ts, refused). */
    val refused: Boolean = false,
    /** This phone has the key that installed it, so its settings and apps stay (types.ts, keeps). */
    val keeps: Boolean = false,
    /** The sign-in is for the key this phone kept, so a new key is a choice (types.ts, forKept). */
    val forKept: Boolean = false,
    /** Back from the sign-in leads to the key this phone kept (types.ts, keyWaits). */
    val keyWaits: Boolean = false,
    /** The key this phone kept waits for the phone's lock (types.ts, locked): first, again. */
    val locked: String? = null,
    /** The TizenShelf on the TV may take a renewal, which deletes nothing (types.ts, renews). */
    val renews: Boolean = false,
    /** The last step's answer has held for a while (types.ts, lockLate): unseen, restart, unsaid. */
    val lockLate: String? = null,
    val update: Release? = null,
    /** On the last screen: TizenShelf on the TV said that it can install apps. */
    val restartSeen: Boolean = false,
    /** With [restartSeen]: it said so before any restart (types.ts, atOnce). */
    val atOnce: Boolean = false,
    /** What the keys sent to the TV do (types.ts, remote): connecting, allow, sending, sent, denied, failed. */
    val remote: String? = null,
    /** The button [remote] answers: "set-up" (Apps, the dialog, the address) or "type" (the address only). */
    val remoteFor: String? = null,
    /** Where the set-up stopped (types.ts, remoteStop): old, silent; the person goes on with the remote. */
    val remoteStop: String? = null,
    /** What the keys typed in the TV's dialog (types.ts, typed): the focused box, -1 for the switch. */
    val typed: Typed? = null,
) {
    /** The install is writing to the TV: leaving now would leave it half done. */
    val writing: Boolean
        get() = busy != null && (step == "install" || step == "handoff")

    /** The TV says a higher version than when it was first asked: it updated itself. */
    val updated: Boolean
        get() = store != null && store.version != store.before

    /** The end that the TV proved: TizenShelf there can install apps, or it updated itself. */
    val proven: Boolean
        get() = step == "done" && (restartSeen || updated)

    companion object {
        private fun JSONObject.text(name: String): String? =
            if (isNull(name)) null else optString(name)

        private fun words(json: JSONObject?): Words? = json?.let {
            val values = it.optJSONArray("values") ?: JSONArray()
            Words(it.optString("key"), (0 until values.length()).map(values::optString))
        }

        private fun tv(json: JSONObject?): Tv? =
            json?.let {
                Tv(
                    it.optString("ip"), it.optString("name"), it.optString("model"),
                    it.optBoolean("developerMode"), if (it.isNull("developerIp")) null else it.optString("developerIp"),
                )
            }

        fun parse(text: String): EngineState {
            val json = JSONObject(text)
            val tvs = json.optJSONArray("tvs") ?: JSONArray()
            val identity = json.optJSONObject("identity")
            val progress = json.optJSONObject("progress")
            val problem = json.optJSONObject("problem")
            val notices = json.optJSONArray("notices") ?: JSONArray()
            val update = json.optJSONObject("update")
            val store = json.optJSONObject("store")
            return EngineState(
                step = json.optString("step", "find"),
                tv = tv(json.optJSONObject("tv")),
                tvs = (0 until tvs.length()).mapNotNull { tv(tvs.optJSONObject(it)) },
                hostIp = json.text("hostIp"),
                duid = json.text("duid"),
                busy = words(json.optJSONObject("busy")),
                hasIdentity = identity != null,
                identityValidUntil = identity?.text("validUntil"),
                renewal = identity?.optBoolean("renewal") == true,
                compare = json.text("compare"),
                signInUrl = json.text("signInUrl"),
                progress = progress?.let { Progress(it.optLong("sent"), it.optLong("total"), it.optDouble("share", 0.0).toFloat()) },
                problem = problem?.let { Problem(it.optString("code"), words(it.optJSONObject("words")) ?: Words("", emptyList())) },
                store = store?.let { StoreOnTv(it.optString("version"), it.optString("before"), it.optBoolean("old")) },
                opening = json.text("opening"),
                notices = (0 until notices.length()).mapNotNull { words(notices.optJSONObject(it)) },
                paused = json.optBoolean("paused"),
                firstCheck = json.optBoolean("firstCheck"),
                refused = json.optBoolean("refused"),
                keeps = json.optBoolean("keeps"),
                forKept = json.optBoolean("forKept"),
                keyWaits = json.optBoolean("keyWaits"),
                locked = json.text("locked"),
                renews = json.optBoolean("renews"),
                lockLate = json.text("lockLate"),
                restartSeen = json.optBoolean("restartSeen"),
                atOnce = json.optBoolean("atOnce"),
                update = update?.let { Release(it.optString("version"), it.optString("url")) },
                remote = json.text("remote"),
                remoteFor = json.text("remoteFor"),
                remoteStop = json.text("remoteStop"),
                typed = json.optJSONObject("typed")?.let { typed ->
                    val parts = typed.optJSONArray("parts") ?: JSONArray()
                    Typed(typed.optInt("focus", -1), (0 until parts.length()).map(parts::optString))
                },
            )
        }
    }
}

/** The step a back press returns to in the engine (previousStep in types.ts), or null. */
fun previousStep(step: String, there: Boolean): String? = when (step) {
    "there" -> "find"
    "repair" -> if (there) "there" else "developer-mode"
    "developer-mode" -> if (there) "repair" else "find"
    "warning" -> if (there) "there" else "developer-mode"
    "sign-in", "install" -> "developer-mode"
    "lock" -> if (there) "there" else null
    "done" -> "lock"
    else -> null
}

/**
 * The one link between the screens and the engine, for the whole process: the activity may go and
 * come back (the engine's WebView stays with it), the install service reads it too.
 */
object Engine {
    private val mutable = MutableStateFlow<EngineState?>(null)

    /** Null until the page has sent its first state. */
    val state: StateFlow<EngineState?> = mutable

    /**
     * The page that runs the engine now, and how to run JavaScript in it. Two activities can overlap
     * (a launch that clears the task starts the new one before the old one is destroyed): only the
     * newest page is talked to, and only the page that attached may detach.
     */
    private var page: Any? = null
    private var evaluate: ((String) -> Unit)? = null

    /** Actions sent before the page's engine is up; they run once it sends its first state. */
    private var ready = false
    private val waiting = ArrayList<String>()

    /** Debug builds only: a state given by hand replaces the engine's, for screens without a TV. */
    @Volatile var fake = false
        private set

    /** The last state a page sent before it was attached: its page may load faster than onCreate ends. */
    private var early: Pair<Any, String>? = null

    /** A new page starts a new engine: the last one's state is not shown for it. */
    @Synchronized fun attach(page: Any, evaluate: (String) -> Unit) {
        this.page = page
        this.evaluate = evaluate
        ready = false
        waiting.clear()
        if (!fake) mutable.value = null
        early?.takeIf { it.first === page }?.let { receive(it.second, page) }
        early = null
    }

    @Synchronized fun detach(page: Any) {
        if (this.page !== page) return
        this.page = null
        evaluate = null
        if (!fake) mutable.value = null
        ready = false
        waiting.clear()
    }

    @Synchronized fun receive(json: String, from: Any) {
        if (from !== page) early = from to json
        if (fake || from !== page) return
        mutable.value = EngineState.parse(json)
        if (!ready) {
            ready = true
            waiting.forEach { evaluate?.invoke(it) }
            waiting.clear()
        }
    }

    fun inject(json: String) {
        fake = true
        mutable.value = EngineState.parse(json)
    }

    @Synchronized fun act(type: String, vararg fields: Pair<String, String>) {
        if (fake) {
            Log.i("TizenShelf", "fake engine: $type")
            val now = mutable.value ?: return
            if (type == "back") previousStep(now.step, now.store != null)?.let { mutable.value = now.copy(step = it, problem = null) }
            return
        }
        val action = JSONObject().put("type", type)
        for ((key, value) in fields) action.put(key, value)
        val script = "window.tizenshelfAct($action)"
        val run = evaluate
        if (ready && run != null) run(script) else waiting.add(script)
    }
}

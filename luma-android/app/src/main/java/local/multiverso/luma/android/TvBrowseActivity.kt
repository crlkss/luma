package local.multiverso.luma.android

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class TvBrowseActivity : ComponentActivity() {
    private val tvApi by lazy { MobileApi(this) }
    private val app by lazy { Services.from(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { TvBrowseScreen(this) }
    }

    override fun onResume() {
        super.onResume()
        app.syncIfDue()
    }

    internal fun openSharedInterface() = startActivity(Intent(this, CapacitorActivity::class.java))

    internal suspend fun get(path: String, params: Map<String, String> = emptyMap()): JSONObject =
        call("GET", path, params, JSONObject())

    internal suspend fun send(path: String, vararg values: Pair<String, Any>): JSONObject =
        call("POST", path, emptyMap(), JSONObject(mapOf(*values)))

    private suspend fun call(method: String, path: String, params: Map<String, String>, body: JSONObject): JSONObject =
        withContext(Dispatchers.IO) {
            val url = Uri.parse("https://localhost/api/" + path).buildUpon()
            params.forEach { (name, value) -> url.appendQueryParameter(name, value) }
            tvApi.handle(method, url.build(), body) as JSONObject
        }

    internal suspend fun detail(media: JSONObject): JSONObject = get(
        "detail/${media.getString("type")}/${media.getLong("id")}",
        mapOf("imdb" to media.optString("imdb"), "title" to media.optString("title"))
    )

    internal suspend fun season(media: JSONObject, season: Int): JSONArray =
        get("season/${media.getLong("id")}/$season",mapOf("imdb" to media.optString("imdb"),"title" to media.optString("title")))
            .getJSONArray("episodes")

    internal suspend fun resolve(media: JSONObject, season: Int, episode: Int): JSONArray =
        send("resolve",
            "key" to Catalog.key(media, season, episode), "type" to media.getString("type"),
            "imdb" to media.optString("imdb"), "tmdbId" to media.optLong("tmdbId",media.optLong("id")),
            "title" to media.optString("title"), "year" to media.optString("year"),
            "media" to media, "season" to season, "episode" to episode
        ).getJSONArray("sources")

    internal fun play(media: JSONObject, season: Int, episode: Int, profile: String, resume: Long, sources: List<JSONObject>, selected: Int) {
        val first = sources[selected]
        val url = first.optString("url")
        if (!tvPlayableSource(first)) return
        val ordered = JSONArray().put(first)
        sources.forEachIndexed { index, source -> if(index != selected && ordered.length() < 25) ordered.put(source) }
        startActivity(Intent(this, PlayerActivity::class.java)
            .setData(Uri.parse(url))
            .putExtra("media", media.toString())
            .putExtra("profile", tvApi.profileNamespace(profile))
            .putExtra("sources", ordered.toString())
            .putExtra("season", season)
            .putExtra("episode", episode)
            .putExtra("position", resume)
            .putExtra("television", true))
    }
}

internal fun tvPlayableSource(source: JSONObject): Boolean {
    val uri = Uri.parse(source.optString("url"))
    return uri.scheme == "https" && !uri.host.isNullOrBlank() ||
        uri.scheme == "luma-p2p" && uri.host?.matches(Regex("[0-9a-f]{40}")) == true
}

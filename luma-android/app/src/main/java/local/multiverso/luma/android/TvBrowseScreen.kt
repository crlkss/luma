@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)

package local.multiverso.luma.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.CompactCard
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import androidx.tv.material3.darkColorScheme
import coil.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private enum class TvPage(val label: String) {
    HOME("Inicio"), MOVIES("Películas"), SERIES("Series"), LIST("Mi lista"), SEARCH("Buscar"), SETTINGS("Ajustes")
}

private data class TvShelf(val title: String, val media: List<JSONObject>)
private data class TvEpisode(val season: Int, val number: Int, val name: String)
private fun JSONArray?.records(): List<JSONObject> = if (this == null) emptyList()
    else (0 until length()).mapNotNull { optJSONObject(it) }

@Composable
internal fun TvBrowseScreen(activity: TvBrowseActivity) {
    val scope = rememberCoroutineScope()
    val colors = darkColorScheme(
        primary = Color.White, onPrimary = Color(0xff101010), background = Color(0xff101010),
        surface = Color(0xff1b1b1b), onSurface = Color.White, onBackground = Color.White,
    )
    var profile by remember { mutableStateOf("") }
    var lockedProfile by remember { mutableStateOf<JSONObject?>(null) }
    var loggingIn by remember { mutableStateOf(false) }
    var roster by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var page by remember { mutableStateOf(TvPage.HOME) }
    var shelves by remember { mutableStateOf<List<TvShelf>>(emptyList()) }
    var history by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var hero by remember { mutableStateOf<JSONObject?>(null) }
    var details by remember { mutableStateOf<JSONObject?>(null) }
    var episode by remember { mutableStateOf<TvEpisode?>(null) }
    var sources by remember { mutableStateOf<List<JSONObject>?>(null) }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var operation by remember { mutableStateOf<Job?>(null) }
    var operationName by remember { mutableStateOf("") }
    var refresh by remember { mutableStateOf(0) }

    fun run(name: String, action: suspend () -> Unit) {
        operation?.cancel()
        error = ""
        operationName = name
        operation = scope.launch {
            try { action() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { error = "No se completó la operación. Comprueba la conexión o los datos e inténtalo de nuevo." }
            finally { operationName = "" }
        }
    }

    fun resolve(media: JSONObject, selected: TvEpisode?) {
        episode = selected
        sources = emptyList()
        run("Buscando fuentes…") {
            sources = activity.resolve(media, selected?.season ?: -1, selected?.number ?: -1).records()
                .filter(::tvPlayableSource)
        }
    }

    LaunchedEffect(profile, page, query, refresh) {
        error = ""
        if (profile.isBlank()) {
            try { roster = activity.get("state").optJSONArray("profiles").records() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { error = "No se pudieron cargar los perfiles." }
            return@LaunchedEffect
        }
        shelves = emptyList()
        hero = null
        try {
            val state = activity.get("state", mapOf("profile" to profile))
            if (state.optBoolean("needsPin")) {
                lockedProfile = state.optJSONArray("profiles").records().find { it.optString("id") == profile }
                profile = ""
                return@LaunchedEffect
            }
            history = state.optJSONArray("progress").records().sortedByDescending { it.optString("updatedAt") }
            val results = when (page) {
                TvPage.HOME -> coroutineScope {
                    val movies = async { activity.get("catalog", mapOf("type" to "movie")).optJSONArray("items").records() }
                    val series = async { activity.get("catalog", mapOf("type" to "tv")).optJSONArray("items").records() }
                    listOf(TvShelf("Continuar viendo", history.mapNotNull { it.optJSONObject("media") }.distinctBy { Catalog.key(it) }),
                        TvShelf("Películas populares", movies.await()), TvShelf("Series populares", series.await()))
                }
                TvPage.MOVIES, TvPage.SERIES -> listOf(TvShelf(page.label,
                    activity.get("catalog", mapOf("type" to if (page == TvPage.MOVIES) "movie" else "tv"))
                        .optJSONArray("items").records()))
                TvPage.LIST -> listOf(TvShelf("Mi lista", state.optJSONArray("watchlist").records()))
                TvPage.SEARCH -> if (query.length < 2) emptyList() else listOf(TvShelf("Resultados",
                    activity.get("search", mapOf("q" to query)).optJSONArray("items").records().mapNotNull { it.optJSONObject("media") }))
                TvPage.SETTINGS -> emptyList()
            }
            shelves = results.map { it.copy(media = it.media.take(40)) }
            if (page == TvPage.HOME) hero = shelves.firstOrNull { it.media.isNotEmpty() }?.media?.first()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { error = "No se pudo cargar el catálogo. Vuelve a intentarlo." }
    }

    BackHandler(sources != null || details != null || lockedProfile != null || loggingIn || page != TvPage.HOME) {
        operation?.cancel()
        error = ""
        when {
            sources != null -> sources = null
            details != null -> details = null
            lockedProfile != null || loggingIn -> { lockedProfile = null; loggingIn = false }
            else -> page = TvPage.HOME
        }
    }

    MaterialTheme(colorScheme = colors) {
        Box(Modifier.fillMaxSize().background(colors.background)) {
            val media = details
            val available = sources
            when {
                profile.isBlank() -> TvProfiles(roster, lockedProfile, loggingIn, error, operationName,
                    open = {
                        if (it.optBoolean("needsPin")) lockedProfile = it
                        else profile = it.getString("id")
                    },
                    login = { loggingIn = true },
                    continuePin = { handle, pin ->
                        val selected = lockedProfile
                        run("Abriendo perfil…") {
                            val result = if (selected == null) activity.send("family", "action" to "login", "handle" to handle, "pin" to pin)
                            else activity.send("family", "action" to "unlock", "profileId" to selected.getString("id"), "pin" to pin)
                            profile = result.getString("selected")
                            lockedProfile = null
                            loggingIn = false
                        }
                    })
                available != null && media != null -> {
                    val selection = episode
                    TvChoices("Fuentes", available.map { it.optString("name", "Fuente").replace('\n', ' ') }, error,
                        operationName.ifBlank { if (available.isEmpty()) "No hay fuentes disponibles para esta edición." else "" },
                        back = { operation?.cancel(); sources = null },
                        choose = { index ->
                            val key = Catalog.key(media, selection?.season ?: -1, selection?.number ?: -1)
                            val resume = history.firstOrNull { it.optString("key") == key }?.optDouble("seconds") ?: 0.0
                            activity.play(media, selection?.season ?: -1, selection?.number ?: -1, profile, (resume * 1000).toLong(), available, index)
                        })
                }
                media != null -> TvDetails(media, error, operationName,
                    back = { operation?.cancel(); details = null },
                    save = { run("Guardando…") {
                        activity.send("watchlist", "profile" to profile, "media" to media)
                        refresh++
                    }},
                    loadSeason = { activity.season(media,it) },
                    play = { resolve(media, it) })
                else -> TvCatalog(page, shelves, hero, search, query, error, operationName,
                    change = { page = it }, searchChanged = { search = it }, submitSearch = { query = search.trim() },
                    retry = { refresh++ }, focus = { if (page == TvPage.HOME) hero = it },
                    profiles = { profile = ""; page = TvPage.HOME },
                    open = { selected ->
                        details = selected
                        if (selected.optString("type") == "tv") run("Cargando episodios…") { details = activity.detail(selected) }
                    },
                    resume = { selected ->
                        val progress = history.firstOrNull {
                            it.optJSONObject("media")?.let { old -> Catalog.key(old) == Catalog.key(selected) } == true
                        }
                        if (progress != null) {
                            val series = selected.optString("type") == "tv"
                            val season = progress.optInt("season",-1)
                            val number = progress.optInt("episode",-1)
                            if (!series || season >= 0 && number > 0) {
                                details = selected
                                resolve(selected, if (series) TvEpisode(season, number, "") else null)
                            }
                        }
                    },
                    settings = { activity.openSharedInterface() })
            }
        }
    }
}

@Composable
private fun TvCatalog(page: TvPage, shelves: List<TvShelf>, hero: JSONObject?, search: String, query: String,
    error: String, operation: String, change: (TvPage) -> Unit, searchChanged: (String) -> Unit,
    submitSearch: () -> Unit, retry: () -> Unit, focus: (JSONObject) -> Unit, profiles: () -> Unit,
    open: (JSONObject) -> Unit, resume: (JSONObject) -> Unit, settings: () -> Unit) {
    val start = remember { FocusRequester() }
    Box(Modifier.fillMaxSize()) {
        if (hero != null) TvBackdrop(hero)
        LazyColumn(contentPadding = PaddingValues(horizontal = 40.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp)) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("luma.", Modifier.padding(end = 12.dp), style = MaterialTheme.typography.headlineSmall)
                    TvPage.entries.forEach { tab ->
                        Button(onClick = { change(tab) }, modifier = if (tab == page) Modifier.focusRequester(start) else Modifier) {
                            Text(tab.label + if (tab == page) " ·" else "")
                        }
                    }
                    Button(onClick = profiles) { Text("Perfil") }
                }
            }
            if (page == TvPage.SEARCH) item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    TvInput("Buscar películas y series", search, searchChanged, onSubmit = submitSearch)
                    Button(onClick = submitSearch) { Text("Buscar") }
                }
            }
            if (page == TvPage.SETTINGS) item {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text("Ajustes de Luma", style = MaterialTheme.typography.headlineMedium)
                    Button(onClick = settings) { Text("Abrir ajustes y funciones de Luma") }
                }
            }
            if (hero != null) item {
                Column(Modifier.widthIn(max = 570.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(hero.optString("title"), style = MaterialTheme.typography.displaySmall)
                    Text(hero.optString("overview"), maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Button(onClick = { open(hero) }) { Text("Más información") }
                }
            }
            if (error.isNotBlank()) item { Text(error); Button(onClick = retry) { Text("Reintentar") } }
            if (operation.isNotBlank()) item { Text(operation) }
            if (page == TvPage.LIST || page == TvPage.SEARCH && query.length >= 2) {
                if (shelves.isNotEmpty() && shelves.all { it.media.isEmpty() }) item { Text(if(page == TvPage.LIST) "Tu lista está vacía." else "Sin resultados.") }
            }
            items(shelves.filter { it.media.isNotEmpty() }, key = { it.title }) { shelf ->
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(shelf.title, style = MaterialTheme.typography.titleLarge)
                    LazyRow(Modifier.focusRestorer(), contentPadding = PaddingValues(8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        items(shelf.media.distinctBy { Catalog.key(it) }, key = { Catalog.key(it) }) { media ->
                            CompactCard(onClick = { if(shelf.title == "Continuar viendo") resume(media) else open(media) }, modifier = Modifier.width(143.dp)
                                .onFocusChanged { if (it.isFocused) focus(media) }, scale = CardDefaults.scale(focusedScale = 1.1f),
                                image = { AsyncImage(media.optString("poster").ifBlank { null }, null,
                                    Modifier.fillMaxWidth().height(174.dp), contentScale = ContentScale.Crop) },
                                title = { Text(media.optString("title"), Modifier.padding(10.dp), maxLines = 2, overflow = TextOverflow.Ellipsis) })
                        }
                    }
                }
            }
        }
    }
    LaunchedEffect(page) { start.requestFocus() }
}

@Composable
private fun TvBackdrop(media: JSONObject) {
    Box(Modifier.fillMaxSize()) {
        AsyncImage(media.optString("backdrop").ifBlank { null }, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Color(0xff101010), Color(0x55101010)))))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x22101010), Color(0xff101010)))))
    }
}

@Composable
private fun TvDetails(media: JSONObject, error: String, operation: String, back: () -> Unit,
    save: () -> Unit, loadSeason: suspend (Int) -> JSONArray, play: (TvEpisode?) -> Unit) {
    val first = remember { FocusRequester() }
    val episodes = media.optJSONArray("episodes").records().map {
        TvEpisode(it.optInt("season_number"), it.optInt("episode_number"), it.optString("name"))
    }.filter { it.season >= 0 && it.number > 0 }.distinctBy { it.season to it.number }
    val seasons = (episodes.map { it.season } + media.optJSONArray("seasons").records()
        .map { it.optInt("season_number", -1) }).filter { it >= 0 }.distinct().sorted()
    var season by remember(media.optLong("id")) { mutableStateOf(-1) }
    val selected = season.takeIf { it in seasons } ?: seasons.firstOrNull { it > 0 } ?: seasons.firstOrNull()
    val included = episodes.filter { it.season == selected }
    var remote by remember(media.optLong("id"), selected) { mutableStateOf<List<TvEpisode>>(emptyList()) }
    var seasonNotice by remember(media.optLong("id"), selected) { mutableStateOf("") }
    LaunchedEffect(media.optLong("id"), selected, included.isEmpty()) {
        if(selected == null || included.isNotEmpty()) return@LaunchedEffect
        seasonNotice = "Cargando episodios…"
        try {
            remote = loadSeason(selected).records().map {
                TvEpisode(selected, it.optInt("episode_number"), it.optString("name"))
            }.filter { it.number > 0 }.distinctBy { it.number }
            seasonNotice = if (remote.isEmpty()) "No hay episodios disponibles." else ""
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { seasonNotice = "No se pudieron cargar los episodios." }
    }
    Box(Modifier.fillMaxSize()) {
        TvBackdrop(media)
        LazyColumn(contentPadding = PaddingValues(horizontal = 44.dp, vertical = 30.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            item {
                Column(Modifier.widthIn(max = 620.dp), verticalArrangement = Arrangement.spacedBy(13.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = back, modifier = Modifier.focusRequester(first)) { Text("Volver") }
                        if (media.optString("type") == "movie") Button(onClick = { play(null) }) { Text("Reproducir") }
                        Button(onClick = save) { Text("Añadir a Mi lista") }
                    }
                    Text(media.optString("title"), style = MaterialTheme.typography.displaySmall)
                    Text(media.optString("overview"))
                    if (error.isNotBlank()) Text(error)
                    if (operation.isNotBlank()) Text(operation)
                }
            }
            if (seasons.isNotEmpty()) item {
                LazyRow(Modifier.focusRestorer(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(seasons) { item ->
                        Button(onClick = { season = item }) { Text((if(item == 0) "Especiales" else "Temporada $item") + if (item == selected) " ·" else "") }
                    }
                }
            }
            if (seasonNotice.isNotBlank()) item { Text(seasonNotice) }
            items(included.ifEmpty { remote }, key = { it.number }) { item ->
                Button(onClick = { play(item) }) { Text("${item.number}  ${item.name.ifBlank { "Episodio ${item.number}" }}") }
            }
        }
    }
    LaunchedEffect(media.optLong("id")) { first.requestFocus() }
}

@Composable
private fun TvChoices(title: String, choices: List<String>, error: String, status: String, back: () -> Unit, choose: (Int) -> Unit) {
    val first = remember { FocusRequester() }
    LazyColumn(contentPadding = PaddingValues(horizontal = 44.dp, vertical = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Button(onClick = back, modifier = Modifier.focusRequester(first)) { Text("Volver") }
            Text(title, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.headlineMedium)
            if (error.isNotBlank()) Text(error)
            if (status.isNotBlank()) Text(status)
        }
        items(choices.size) { index -> Button(onClick = { choose(index) }) { Text(choices[index], maxLines = 3) } }
    }
    LaunchedEffect(Unit) { first.requestFocus() }
}

@Composable
private fun TvProfiles(profiles: List<JSONObject>, locked: JSONObject?, loggingIn: Boolean, error: String, status: String,
    open: (JSONObject) -> Unit, login: () -> Unit, continuePin: (String, String) -> Unit) {
    val first = remember(locked,loggingIn) { FocusRequester() }
    var name by remember { mutableStateOf("") }
    var pin by remember(locked,loggingIn) { mutableStateOf("") }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 690.dp).padding(30.dp), verticalArrangement = Arrangement.spacedBy(17.dp)) {
            Text(locked?.optString("name") ?: if (loggingIn) "Iniciar sesión" else "¿Quién está viendo?",
                style = MaterialTheme.typography.headlineLarge)
            if (locked != null || loggingIn) {
                if (loggingIn) TvInput("Usuario", name, { name = it }, modifier = Modifier.focusRequester(first))
                TvInput("PIN del perfil", pin, { pin = it.filter(Char::isDigit).take(4) },
                    modifier = if (loggingIn) Modifier else Modifier.focusRequester(first), numeric = true)
                Button(onClick = { continuePin(name.trim(), pin) }, enabled = pin.length == 4 && (!loggingIn || name.isNotBlank()) && status.isBlank()) {
                    Text("Abrir perfil")
                }
            } else {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.focusRestorer()) {
                    items(profiles, key = { it.optString("id") }) { profile ->
                        Button(onClick = { open(profile) }, modifier = if(profile == profiles.first()) Modifier.focusRequester(first) else Modifier) { Text(profile.optString("name")) }
                    }
                    item { Button(onClick = login, modifier = if(profiles.isEmpty()) Modifier.focusRequester(first) else Modifier) { Text("Iniciar sesión") } }
                }
            }
            if (error.isNotBlank()) Text(error)
            if (status.isNotBlank()) Text(status)
        }
    }
    LaunchedEffect(first, profiles.isEmpty()) { first.requestFocus() }
}

@Composable
private fun TvInput(label: String, value: String, change: (String) -> Unit, modifier: Modifier = Modifier,
    numeric: Boolean = false, onSubmit: (() -> Unit)? = null) {
    val keyboard = LocalSoftwareKeyboardController.current
    var focused by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label)
        BasicTextField(value, change,
            modifier.width(325.dp).onFocusChanged { focused = it.isFocused }
                .background(if (focused) Color(0xff3b3b3b) else Color(0xff252525)).padding(12.dp),
            singleLine = true, textStyle = MaterialTheme.typography.bodyLarge.copy(color = Color.White),
            visualTransformation = if (numeric) PasswordVisualTransformation() else VisualTransformation.None,
            cursorBrush = SolidColor(Color.White),
            keyboardOptions = KeyboardOptions(keyboardType = if (numeric) KeyboardType.NumberPassword else KeyboardType.Text,
                imeAction = if (onSubmit == null) ImeAction.Done else ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide(); onSubmit?.invoke() }))
    }
}

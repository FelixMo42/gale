package com.felixmo42.gale

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Talks to Gale's API with the device token from /settings ("Phone widgets").
 * The token only opens GET /api/v1/devices/today, a summary made for widgets.
 */
object GaleClient {
    private const val PREFS = "gale"

    data class Link(val server: String, val token: String)

    /** Why a refresh didn't work. */
    class GaleException(message: String, val unlinked: Boolean = false) : IOException(message)

    /** Reads a `gale://link?server=…&token=…` link, as /settings shows it. */
    fun parseLink(text: String): Link? {
        val uri = Uri.parse(text.trim())
        if (uri.scheme != "gale" || uri.host != "link") return null
        val server = uri.getQueryParameter("server")?.trimEnd('/') ?: return null
        val token = uri.getQueryParameter("token") ?: return null
        if (!server.startsWith("https://") && !server.startsWith("http://")) return null
        return Link(server, token)
    }

    fun link(context: Context): Link? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val server = prefs.getString("server", null) ?: return null
        val token = prefs.getString("token", null) ?: return null
        return Link(server, token)
    }

    fun saveLink(context: Context, link: Link) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("server", link.server).putString("token", link.token).remove("today").apply()
    }

    fun forget(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }

    /** The last summary that loaded, so widgets have something to show offline. */
    fun cached(context: Context): Today? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("today", null)?.let { Today.parse(JSONObject(it)) }

    /** Loads today's summary and saves it as the cached copy. */
    suspend fun fetchToday(context: Context, link: Link): Today = withContext(Dispatchers.IO) {
        val connection = URL("${link.server}/api/v1/devices/today").openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 20_000
            connection.setRequestProperty("Authorization", "Bearer ${link.token}")
            connection.setRequestProperty("Accept", "application/json")
            val status = connection.responseCode
            if (status == 401) throw GaleException("This phone isn’t linked anymore. Link it again from Gale’s settings.", unlinked = true)
            if (status !in 200..299) throw GaleException("Gale answered $status.")
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val today = Today.parse(JSONObject(body))
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("today", body).apply()
            today
        } catch (error: GaleException) {
            throw error
        } catch (error: Exception) {
            throw GaleException("Couldn’t reach Gale.")
        } finally {
            connection.disconnect()
        }
    }
}

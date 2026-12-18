package com.felixmo42.gale

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Links this phone to Gale. In Gale, Settings → Phone widgets → "Link a device"
 * shows a gale://link?… link: open it on the phone (lands here), or paste it below.
 * Then add the "Gale today" widget to the home screen.
 */
class LinkActivity : Activity() {
    private val scope = MainScope()
    private lateinit var status: TextView
    private lateinit var input: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val padding = (24 * resources.displayMetrics.density).toInt()
        status = TextView(this).apply { textSize = 16f }
        input = EditText(this).apply { hint = "Paste the gale://link… link"; setSingleLine() }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding * 2, padding, padding)
            addView(TextView(context).apply { text = "Gale"; textSize = 28f })
            addView(status, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = padding / 2 })
            addView(input, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = padding })
            addView(button("Link with this link") { linkFrom(input.text.toString()) })
            addView(button("Paste from clipboard") { pasteAndLink() })
            addView(button("Add the widget to the home screen") { pinWidget() })
            addView(button("Refresh widgets") { refreshWidgets("Widgets refreshed.") })
            addView(button("Unlink this phone") { unlink() })
        }
        setContentView(layout)
        showStatus()
        intent?.dataString?.let(::linkFrom)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.dataString?.let(::linkFrom)
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    private fun showStatus(message: String? = null) {
        val link = GaleClient.link(this)
        status.text = message ?: if (link == null) {
            "Not linked yet. In Gale, open Settings → Phone widgets → Link a device, then open that link on this phone or paste it here."
        } else {
            "Linked to ${link.server}. Add the “Gale today” widget from your home screen’s widget list."
        }
    }

    private fun pasteAndLink() {
        val clip = getSystemService(ClipboardManager::class.java).primaryClip
        val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        input.setText(text)
        linkFrom(text)
    }

    /** Checks the link against Gale before saving it, so a typo doesn't leave widgets broken. */
    private fun linkFrom(text: String) {
        val link = GaleClient.parseLink(text)
        if (link == null) {
            showStatus("That isn’t a Gale link. It starts with gale://link?")
            return
        }
        showStatus("Checking with ${link.server}…")
        scope.launch {
            try {
                GaleClient.fetchToday(this@LinkActivity, link)
                GaleClient.saveLink(this@LinkActivity, link)
                input.setText("")
                refreshWidgets("Linked to ${link.server}. Now add the “Gale today” widget to your home screen.")
            } catch (error: GaleClient.GaleException) {
                showStatus(error.message)
            }
        }
    }

    private fun unlink() {
        GaleClient.forget(this)
        refreshWidgets("Unlinked. Also unlink the device in Gale’s settings to turn its link off.")
    }

    private fun refreshWidgets(message: String) {
        scope.launch {
            TodayWidget().updateAll(this@LinkActivity)
            showStatus(message)
        }
    }

    private fun pinWidget() {
        val manager = getSystemService(AppWidgetManager::class.java)
        if (manager.isRequestPinAppWidgetSupported) {
            manager.requestPinAppWidget(ComponentName(this, TodayWidgetReceiver::class.java), null, null)
        } else {
            showStatus("Your launcher can’t add widgets from here. Long-press the home screen, choose Widgets, and find Gale.")
        }
    }
}

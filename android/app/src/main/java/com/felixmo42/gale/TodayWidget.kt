package com.felixmo42.gale

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity as actionStartIntent
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import java.time.Instant
import java.time.format.DateTimeFormatter

/**
 * "Gale today": the date, what's left on the calendar, the first open tasks and
 * the Grow habit. Refreshes every 30 minutes (today_widget_info.xml) and on ↻.
 * Tapping it opens Gale in the browser.
 */
class TodayWidget : GlanceAppWidget() {

    private sealed interface State {
        data object NotLinked : State
        data class Shown(val server: String, val today: Today?, val error: String?) : State
    }

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val state = load(context)
        provideContent { GlanceTheme { Content(state) } }
    }

    private suspend fun load(context: Context): State {
        val link = GaleClient.link(context) ?: return State.NotLinked
        return try {
            State.Shown(link.server, GaleClient.fetchToday(context, link), null)
        } catch (error: GaleClient.GaleException) {
            if (error.unlinked) State.NotLinked else State.Shown(link.server, GaleClient.cached(context), error.message)
        }
    }

    @Composable
    private fun Content(state: State) {
        val frame = GlanceModifier.fillMaxSize().cornerRadius(16.dp).background(GlanceTheme.colors.widgetBackground).padding(12.dp)
        when (state) {
            State.NotLinked -> Column(frame.clickable(actionStartActivity<LinkActivity>()), verticalAlignment = Alignment.CenterVertically) {
                Text("Gale", style = title())
                Text("Tap to link this phone to Gale.", style = body())
            }
            is State.Shown -> Column(frame.clickable(actionStartIntent(Intent(Intent.ACTION_VIEW, Uri.parse("${state.server}/"))))) {
                Header(state.today, state.error)
                Spacer(GlanceModifier.height(6.dp))
                if (state.today != null) Agenda(state.today)
            }
        }
    }

    @Composable
    private fun Header(today: Today?, error: String?) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(GlanceModifier.defaultWeight()) {
                Text(today?.day?.format(DateTimeFormatter.ofPattern("EEE, MMM d")) ?: "Gale", style = title(), maxLines = 1)
                if (today != null) {
                    Text("Grow ${today.grow} · ${today.completedToday}/${today.growGoal} tasks done today", style = small(), maxLines = 1)
                }
                if (error != null) Text(error, style = small(), maxLines = 1)
            }
            Text("↻", style = title(), modifier = GlanceModifier.padding(start = 8.dp).clickable(actionRunCallback<RefreshAction>()))
        }
    }

    private sealed interface Line {
        data class Section(val text: String) : Line
        data class Item(val time: String, val text: String) : Line
    }

    @Composable
    private fun Agenda(today: Today) {
        val time = DateTimeFormatter.ofPattern("h:mm").withZone(today.zone)
        val now = Instant.now()
        val events = today.events.filter { it.allDay || (it.end ?: it.start ?: now) > now }
        val lines = buildList {
            if (today.calendarConnected && events.isNotEmpty()) {
                add(Line.Section("Calendar"))
                events.forEach { add(Line.Item(if (it.allDay) "all day" else it.start?.let(time::format) ?: "", it.title)) }
            }
            if (today.tasksConnected) {
                add(Line.Section(if (today.openTasks == 1) "1 open task" else "${today.openTasks} open tasks"))
                today.tasks.forEach { add(Line.Item("•", it.title)) }
            }
            if (!today.calendarConnected && !today.tasksConnected) add(Line.Section("Connect Google in Gale to see your day."))
        }
        LazyColumn(GlanceModifier.fillMaxSize()) {
            items(lines) { line ->
                when (line) {
                    is Line.Section -> Text(line.text, style = section(), modifier = GlanceModifier.padding(top = 4.dp))
                    is Line.Item -> Row(GlanceModifier.fillMaxWidth().padding(vertical = 1.dp)) {
                        Text(line.time, style = small(), modifier = GlanceModifier.width(48.dp), maxLines = 1)
                        Text(line.text, style = body(), maxLines = 1)
                    }
                }
            }
        }
    }

    @Composable private fun title() = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 16.sp, fontWeight = FontWeight.Bold)
    @Composable private fun section() = TextStyle(color = GlanceTheme.colors.primary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    @Composable private fun body() = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 13.sp)
    @Composable private fun small() = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 11.sp)
}

/** The ↻ button: loads the summary again now. */
class RefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        TodayWidget().update(context, glanceId)
    }
}

class TodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TodayWidget()
}

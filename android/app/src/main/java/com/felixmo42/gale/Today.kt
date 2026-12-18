package com.felixmo42.gale

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId

/** GET /api/v1/devices/today (worker/features/devices/schema.ts, TodaySummary). Unknown fields are ignored. */
data class Today(
    val day: LocalDate,
    val zone: ZoneId,
    val generatedAt: Instant,
    val calendarConnected: Boolean,
    val events: List<Event>,
    val tasksConnected: Boolean,
    val openTasks: Int,
    val tasks: List<Task>,
    val grow: Int,
    val growGoal: Int,
    val completedToday: Int,
    val streaks: Map<String, Int>,
) {
    data class Event(val title: String, val allDay: Boolean, val start: Instant?, val end: Instant?, val location: String?)
    data class Task(val title: String, val due: LocalDate?)

    companion object {
        fun parse(json: JSONObject): Today {
            val calendar = json.optJSONObject("calendar") ?: JSONObject()
            val tasks = json.optJSONObject("tasks") ?: JSONObject()
            val habits = json.optJSONObject("habits") ?: JSONObject()
            val streaks = habits.optJSONObject("streaks") ?: JSONObject()
            return Today(
                day = LocalDate.parse(json.getString("day")),
                zone = ZoneId.of(json.optString("timeZone", "America/Los_Angeles")),
                generatedAt = Instant.parse(json.getString("generatedAt")),
                calendarConnected = calendar.optBoolean("connected"),
                events = objects(calendar.optJSONArray("events")).map {
                    val allDay = it.optBoolean("allDay")
                    Event(
                        title = it.optString("title"),
                        allDay = allDay,
                        start = if (allDay) null else instant(it.optString("start")),
                        end = if (allDay) null else instant(it.optString("end")),
                        location = it.optString("location").ifEmpty { null },
                    )
                },
                tasksConnected = tasks.optBoolean("connected"),
                openTasks = tasks.optInt("open"),
                tasks = objects(tasks.optJSONArray("items")).map {
                    Task(it.optString("title"), it.optString("due").ifEmpty { null }?.let(LocalDate::parse))
                },
                grow = habits.optInt("grow"),
                growGoal = habits.optInt("growGoal", 3),
                completedToday = habits.optInt("completedToday"),
                streaks = streaks.keys().asSequence().associateWith { streaks.optInt(it) },
            )
        }

        private fun objects(array: JSONArray?) = (0 until (array?.length() ?: 0)).mapNotNull { array!!.optJSONObject(it) }

        private fun instant(text: String) = runCatching { OffsetDateTime.parse(text).toInstant() }.getOrNull()
    }
}

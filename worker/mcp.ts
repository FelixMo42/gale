import { dayInZone } from "../shared/time"
import { calendarTools } from "./features/calendar/tools"
import { eventsTools } from "./features/events/tools"
import { filesTools } from "./features/files/tools"
import { gmailTools } from "./features/gmail/tools"
import { habitsTools } from "./features/habits/tools"
import { journalTools } from "./features/journal/tools"
import { tasksTools } from "./features/tasks/tools"
import type { Ctx } from "./lib/context"
import { googleStatus } from "./lib/google"
import { handleMcp, run, type Agent, type RegisterTools } from "./lib/mcp"

/** Gale's MCP server, at /mcp. Add a feature's tools here once (features/<f>/tools.ts). */
const generalTools: RegisterTools = (server, ctx, agent) => {
    server.registerTool("get_today", {
        description: "Today's date and time in Felix's time zone, the UTC offset, and which Google services are connected.",
        annotations: { readOnlyHint: true },
    }, () => run(() => {
        const now = ctx.now()
        const offset = new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, timeZoneName: "longOffset" })
            .formatToParts(now).find(part => part.type === "timeZoneName")?.value.replace("GMT", "") || "+00:00"
        const time = new Intl.DateTimeFormat("en-GB", { timeZone: ctx.timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now)
        const weekday = new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, weekday: "long" }).format(now)
        return { today: dayInZone(now, ctx.timeZone), weekday, time, timeZone: ctx.timeZone, utcOffset: offset, google: googleStatus(ctx), you: agent.clientName }
    }))
}

const FEATURES = [generalTools, journalTools, tasksTools, calendarTools, habitsTools, gmailTools, filesTools, eventsTools]

export const serveMcp = (request: Request, ctx: Ctx, agent: Agent) => handleMcp(request, ctx, agent, FEATURES)

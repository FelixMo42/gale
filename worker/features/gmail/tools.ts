import { run, type RegisterTools } from "../../lib/mcp"
import { getInbox } from "./service"

export const gmailTools: RegisterTools = (server, ctx) => {
    server.registerTool("read_inbox", {
        description: "The most recent messages in Felix's Gmail inbox (sender, subject, snippet). Read-only.",
        annotations: { readOnlyHint: true },
    }, () => run(() => getInbox(ctx)))
}

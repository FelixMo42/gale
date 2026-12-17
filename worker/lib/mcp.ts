import { McpServer } from "@modelcontextprotocol/server"
import { createMcpHandler } from "agents/mcp/server"
import { AppError, type Ctx } from "./context"

/** Who is calling over MCP: stored with the OAuth grant when Felix approved the agent. */
export type Agent = { clientId: string; clientName: string }

/** A feature's MCP tools. Each feature exports one from features/<f>/tools.ts. */
export type RegisterTools = (server: McpServer, ctx: Ctx, agent: Agent) => void

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean }

/**
 * Runs a tool body and turns its value into MCP content. AppErrors (bad input,
 * Google not connected, …) become tool errors the agent can read and act on.
 */
export async function run(body: () => unknown): Promise<ToolResult> {
    try {
        const value = await body()
        return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] }
    } catch (error) {
        if (error instanceof AppError) return { isError: true, content: [{ type: "text", text: error.message }] }
        throw error
    }
}

/** Handles one MCP request (stateless: a fresh server per request) with every feature's tools. */
export function handleMcp(request: Request, ctx: Ctx, agent: Agent, features: RegisterTools[]) {
    const handler = createMcpHandler(() => {
        const server = new McpServer(
            { name: "gale", version: "1.0.0" },
            {
                instructions:
                    "Gale is Felix's personal dashboard and journal: Markdown notes (diary entries at diary/YYYY-MM-DD.md), " +
                    `Google Tasks, Google Calendar, habits, images and audio notes (voice memos, transcribed in the background). Dates are in ${ctx.timeZone}; call get_today first when a ` +
                    "request depends on the date. Note edits are versioned, so a mistaken write can be undone with restore_note_revision.",
            },
        )
        for (const register of features) register(server, ctx, agent)
        return server
    }, {
        // Only the Worker reaches the Durable Object, after the OAuth provider checked the token.
        allowedOriginHostnames: "*",
        allowedHostnames: [new URL(request.url).hostname],
    })
    // DNS-rebinding protection checks Host; a request built inside the Worker may not carry one.
    if (!request.headers.has("host")) {
        const headers = new Headers(request.headers)
        headers.set("host", new URL(request.url).host)
        request = new Request(request, { headers })
    }
    return handler.fetch(request)
}

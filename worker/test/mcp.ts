/** The result of a JSON-RPC response sent as JSON or as one server-sent event. */
export function parseMcp(body: string) {
    const data = body.trimStart().startsWith("{") ? body : body.split("\n").find(line => line.startsWith("data: "))!.slice(6)
    const message = JSON.parse(data) as { result?: any; error?: { message: string } }
    if (message.error) throw new Error(message.error.message)
    return message.result
}

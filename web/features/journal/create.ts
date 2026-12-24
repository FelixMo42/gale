import type { QueryClient } from "@tanstack/react-query"
import { api, ApiError } from "../../api/client"

/** Creates the note a [[name]] link points at, headed with that name. A note that turns out to exist is left alone. */
export async function createNote(client: QueryClient, path: string, name: string) {
    const title = name.slice(name.lastIndexOf("/") + 1).trim()
    try {
        client.setQueryData(["note", path], await api.notes.create(path, `# ${title}\n\n`))
    } catch (error) {
        if (!(error instanceof ApiError && error.status === 409)) throw error
    }
    await client.invalidateQueries({ queryKey: ["notes"] })
}

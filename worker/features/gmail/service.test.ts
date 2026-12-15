import { describe, expect, it } from "vitest"
import { withCtx, type FakeFetch } from "../../test/helpers"
import { getInbox } from "./service"

/** A fake Gmail with whatever threads `inbox` holds. */
function gmail(inbox: string[], calls: URL[]): FakeFetch {
    return url => {
        calls.push(url)
        if (url.pathname.endsWith("/threads")) return Response.json({ threads: inbox.map(id => ({ id })) })
        const id = url.pathname.split("/").pop()!
        return Response.json({ id, messages: [{ internalDate: "1765000000000", payload: { headers: [{ name: "Subject", value: `About ${id}` }] } }] })
    }
}

describe("gmail", () => {
    it("asks Google only about threads it hasn't seen", async () => {
        const calls: URL[] = []
        const inbox = ["a", "b"]
        await withCtx(async ctx => {
            expect((await getInbox(ctx)).emails.map(email => email.subject)).toEqual(["About a", "About b"])
            expect(calls).toHaveLength(3)
            inbox.unshift("c")
            calls.length = 0
            expect((await getInbox(ctx)).emails.map(email => email.id)).toEqual(["c", "a", "b"])
            expect(calls.map(url => url.pathname.split("/").pop())).toEqual(["threads", "c"])
        }, { fake: gmail(inbox, calls), connected: ["gmail"] })
    })
})

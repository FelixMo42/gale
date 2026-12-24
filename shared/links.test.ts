import { expect, it } from "vitest"
import { linkNames, linkResolver } from "./links"

it("finds [[wiki links]]", () => {
    expect(linkNames("See [[Reading List]] and [[blog/ideas]], not [this](/x) or [[]]")).toEqual(["Reading List", "blog/ideas"])
})

it("resolves a link to the same folder, then a full path, then any folder", () => {
    const resolve = linkResolver(["notes/democracy.md", "backlog/democracy.md", "links.md", "life/links.md", "life/books.md"])
    expect(resolve("Democracy", "notes/a.md")).toEqual({ path: "notes/democracy.md", exists: true })
    expect(resolve("democracy", "backlog/a.md")).toEqual({ path: "backlog/democracy.md", exists: true })
    expect(resolve("links", "notes/a.md")).toEqual({ path: "links.md", exists: true })
    expect(resolve("life/Books", "notes/a.md")).toEqual({ path: "life/books.md", exists: true })
    expect(resolve("books", "notes/a.md")).toEqual({ path: "life/books.md", exists: true })
})

it("puts a missing note in the same folder, unless the link names one", () => {
    const resolve = linkResolver([])
    expect(resolve("Reading List", "notes/a.md")).toEqual({ path: "notes/reading_list.md", exists: false })
    expect(resolve("Reading List", "a.md")).toEqual({ path: "reading_list.md", exists: false })
    expect(resolve("blog/Ideas", "notes/a.md")).toEqual({ path: "blog/ideas.md", exists: false })
})

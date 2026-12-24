import { describe, expect, it } from "vitest"
import { continueList, linePrefix, nextMark, parseInline } from "./markdown"

const styled = (line: string) => parseInline(line).map(i => [i.kind, line.slice(i.textFrom, i.textTo), ...(i.target ? [i.target] : [])])

describe("linePrefix", () => {
    it.each([
        ["# Title", { kind: "h1", length: 2 }],
        ["## 09:30", { kind: "h2", length: 3 }],
        ["_ Dune", { kind: "task", length: 2, indent: 0, mark: "_", at: 0 }],
        ["  √ Dune", { kind: "task", length: 4, indent: 2, mark: "√", at: 2 }],
        ["- item", { kind: "bullet", length: 2, indent: 0 }],
        ["> quote", { kind: "quote", length: 2, indent: 0 }],
        ["1.2. step", { kind: "number", length: 5, indent: 0 }],
        ["#tag", null], ["Xylophone", null], ["_", null], ["**bold** line", null], ["", null],
    ])("%s", (line, prefix) => expect(linePrefix(line)).toEqual(prefix))
})

describe("parseInline", () => {
    it.each([
        ["a **b** *c* __d__ ==e== ~~f~~ `g`", [["bold", "b"], ["italic", "c"], ["bold", "d"], ["highlight", "e"], ["strike", "f"], ["code", "g"]]],
        ["**bold with *italic* in it**", [["bold", "bold with *italic* in it"], ["italic", "italic"]]],
        ["<u>under **bold**</u> <u> no</u> <u>open", [["underline", "under **bold**"], ["bold", "bold"]]],
        ["see [[Reading List]]", [["wiki", "Reading List", "Reading List"]]],
        ["[a link](https://example.com/a_(b))", [["link", "a link", "https://example.com/a_(b)"]]],
        ["![pic](/files/images/x.webp)", [["image", "pic", "/files/images/x.webp"]]],
        ["go to https://example.com/x?y=1.", [["url", "https://example.com/x?y=1", "https://example.com/x?y=1"]]],
        ["(https://example.com/x)", [["url", "https://example.com/x", "https://example.com/x"]]],
        ["`**not bold**`", [["code", "**not bold**"]]],
        ["2 * 3 * 4, snake__case__name, F*cked-Up, a == b == c", []],
    ])("%s", (line, expected) => expect(styled(line)).toEqual(expected))
})

it("continues lists", () => {
    expect(continueList("√ done", 6)).toBe("_ ")
    expect(continueList("  - item", 8)).toBe("  - ")
    expect(continueList("9. nine", 7)).toBe("10. ")
    expect(continueList("- ", 2)).toBe("")
    expect(continueList("plain", 5)).toBeNull()
    expect(continueList("# Title", 7)).toBeNull()
    expect(continueList("- item", 0)).toBeNull()
})

it("toggles tasks", () => {
    expect((["_", "√", "~", "X"] as const).map(nextMark)).toEqual(["√", "_", "√", "_"])
})

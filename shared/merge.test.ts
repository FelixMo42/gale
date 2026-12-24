import { describe, expect, it } from "vitest"
import { diffLines, mergeText, textChanges } from "./merge"

describe("mergeText", () => {
    it.each([
        ["only mine changed", "a\nb", "a\nB", "a\nb", "a\nB"],
        ["only theirs changed", "a\nb", "a\nb", "a\nb\nc", "a\nb\nc"],
        ["different lines", "a\nb\nc", "A\nb\nc", "a\nb\nC", "A\nb\nC"],
        ["typing on the last line while an agent appends", "abc", "abcd", "abc\nagent", "abcd\nagent"],
        ["both type on the empty last line", "a\n", "a\nme", "a\nagent", "a\nme\nagent"],
        ["same line: both kept", "a\nb\nc", "a\nmine\nc", "a\ntheirs\nc", "a\nmine\ntheirs\nc"],
        ["same edit once", "a\nb", "a\nx", "a\nx", "a\nx"],
        ["same insertion plus more", "a", "a\nx", "a\nx\ny", "a\nx\ny"],
        ["deleting what they edited keeps their edit", "a\nb\nc", "a\nc", "a\nB\nc", "a\nB\nc"],
        ["both start an empty note", "", "me", "agent", "me\nagent"],
    ])("%s", (_, base, mine, theirs, merged) => {
        expect(mergeText(base, mine, theirs)).toBe(merged)
    })
})

/** Small repeatable random texts, so odd line combinations get covered. */
function* texts(seed: number) {
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    while (true) yield Array.from({ length: Math.floor(random() * 6) }, () => "abc"[Math.floor(random() * 3)]!.repeat(Math.floor(random() * 2))).join("\n")
}

it("changes rebuild the new text, and one-sided merges are exact", () => {
    const random = texts(7)
    for (let i = 0; i < 2000; i++) {
        const a = random.next().value!
        const b = random.next().value!
        let text = a
        for (const change of textChanges(a, b).reverse()) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
        expect(text).toBe(b)
        expect(mergeText(a, b, a)).toBe(b)
        expect(mergeText(a, a, b)).toBe(b)
    }
})

it("a caret on an unchanged line isn't inside any change", () => {
    expect(textChanges("one\ntwo", "one\ntwo\nthree")).toEqual([{ from: 7, to: 7, insert: "\nthree" }])
    expect(diffLines(["a", "b", "c"], ["a", "c"])).toEqual([{ from: 1, to: 2, lines: [] }])
})

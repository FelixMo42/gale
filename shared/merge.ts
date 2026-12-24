/** Line-based diff and three-way merge for notes, used by the Worker (saving) and the web editor (showing other edits). */

/** Lines [from, to) of the old text are replaced by `lines`. */
export type Hunk = { from: number; to: number; lines: string[] }

export const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, "\n")

/** Above this many cells the diff is one big hunk: still correct, just coarser. */
const MAX_CELLS = 4_000_000

export function diffLines(a: string[], b: string[]): Hunk[] {
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start++
    let endA = a.length
    let endB = b.length
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
    if (start === endA && start === endB) return []
    const n = endA - start
    const m = endB - start
    if (!n || !m || n * m > MAX_CELLS) return [{ from: start, to: endA, lines: b.slice(start, endB) }]

    // Longest common subsequence of what's left; common[i][j] covers a[start+i…] and b[start+j…].
    const width = m + 1
    const common = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
        common[i * width + j] = a[start + i] === b[start + j]
            ? common[(i + 1) * width + j + 1]! + 1
            : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!)
    }
    const hunks: Hunk[] = []
    let i = 0
    let j = 0
    while (i < n || j < m) {
        if (i < n && j < m && a[start + i] === b[start + j]) { i++; j++; continue }
        const hunk: Hunk = { from: start + i, to: start + i, lines: [] }
        while ((i < n || j < m) && !(i < n && j < m && a[start + i] === b[start + j])) {
            if (j >= m || (i < n && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) { i++; hunk.to++ }
            else hunk.lines.push(b[start + j++]!)
        }
        hunks.push(hunk)
    }
    return hunks
}

/**
 * Combines two edits of the same text. Edits to different lines are both applied;
 * where they touch the same lines, both versions are kept (mine first), so nothing is lost.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
    if (mine === theirs || theirs === base) return mine
    if (mine === base) return theirs
    const lines = base.split("\n")
    const ours = diffLines(lines, mine.split("\n"))
    const others = diffLines(lines, theirs.split("\n"))
    const result: string[] = []
    let at = 0
    while (ours.length || others.length) {
        const first = !others.length || (ours.length && before(ours[0]!, others[0]!)) ? ours[0]! : others[0]!
        const region = { from: first.from, to: first.to }
        const a: Hunk[] = []
        const b: Hunk[] = []
        // Grow the region until no remaining edit overlaps it.
        for (let grew = true; grew;) {
            grew = false
            for (const [queue, taken] of [[ours, a], [others, b]] as const) {
                while (queue.length && (queue[0] === first || overlaps(queue[0]!, region))) {
                    const hunk = queue.shift()!
                    taken.push(hunk)
                    region.from = Math.min(region.from, hunk.from)
                    region.to = Math.max(region.to, hunk.to)
                    grew = true
                }
            }
        }
        result.push(...lines.slice(at, region.from))
        if (!b.length) result.push(...apply(lines, region, a))
        else if (!a.length) result.push(...apply(lines, region, b))
        else result.push(...keepBoth(apply(lines, region, a), apply(lines, region, b)))
        at = region.to
    }
    result.push(...lines.slice(at))
    return result.join("\n")
}

const before = (a: Hunk, b: Hunk) => a.from < b.from || (a.from === b.from && a.to <= b.to)

function overlaps(a: { from: number; to: number }, b: { from: number; to: number }) {
    if (a.from === a.to && b.from === b.to) return a.from === b.from
    return a.from < b.to && b.from < a.to
}

function apply(lines: string[], region: { from: number; to: number }, hunks: Hunk[]) {
    const result: string[] = []
    let at = region.from
    for (const hunk of hunks) {
        result.push(...lines.slice(at, hunk.from), ...hunk.lines)
        at = hunk.to
    }
    return [...result, ...lines.slice(at, region.to)]
}

function keepBoth(mine: string[], theirs: string[]) {
    let start = 0
    while (start < mine.length && start < theirs.length && mine[start] === theirs[start]) start++
    let end = 0
    while (end < mine.length - start && end < theirs.length - start && mine.at(-1 - end) === theirs.at(-1 - end)) end++
    return [...mine.slice(0, mine.length - end), ...theirs.slice(start)]
}

/** The character changes that turn `from` into `to`, leaving unchanged lines alone so a caret there stays put. */
export function textChanges(from: string, to: string): { from: number; to: number; insert: string }[] {
    const lines = from.split("\n")
    const starts = [0]
    for (const line of lines) starts.push(starts.at(-1)! + line.length + 1)
    return diffLines(lines, to.split("\n")).map(hunk => {
        const text = hunk.lines.join("\n")
        if (hunk.to < lines.length) return { from: starts[hunk.from]!, to: starts[hunk.to]!, insert: hunk.lines.length ? text + "\n" : "" }
        // The last line has no newline after it, so use the one before.
        if (hunk.from === lines.length) return { from: from.length, to: from.length, insert: "\n" + text }
        return { from: starts[hunk.from]! - (hunk.lines.length ? 0 : 1), to: from.length, insert: text }
    })
}

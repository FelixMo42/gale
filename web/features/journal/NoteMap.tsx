import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from "d3-force"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react"
import type { NoteGraph } from "../../../worker/features/journal/schema"
import { api } from "../../api/client"
import { onLinkClick } from "../../shell/router"
import type { WidgetProps } from "../../shell/widget"
import { useNoteLinks, useOpenNote } from "./links"
import { noteUrl } from "./paths"

type MapNode = NoteGraph["nodes"][number] & SimulationNodeDatum & { x: number; y: number }

type Size = { width: number; height: number }
type MapStyle = {
    /** Room kept around the notes for their labels. */
    margin: { x: number; top: number; bottom: number }
    /** Bigger maps only label the open note and whatever you point at. */
    maxLabels: number
    /** How far the layout may be stretched to fill the space. */
    maxScale: number
    /** Whether it may be stretched more one way than the other, to use a tall or wide space fully. */
    stretch: boolean
    distance: number
    charge: number
    /** How far away notes still push each other apart, so unconnected groups don't drift off. */
    reach: number
    collide: number
    /** Circle radius, and the first label line's offset and line height (the font size is in styles.css). */
    radius: number
    label: { y: number; line: number }
}
const SMALL: MapStyle = {
    margin: { x: 55, top: 16, bottom: 48 }, maxLabels: 25, maxScale: 1, stretch: false,
    distance: 80, charge: -250, reach: Infinity, collide: 38, radius: 6, label: { y: 20, line: 12 },
}
const LARGE: MapStyle = {
    margin: { x: 75, top: 24, bottom: 70 }, maxLabels: 80, maxScale: 1.8, stretch: true,
    distance: 110, charge: -500, reach: 350, collide: 62, radius: 9, label: { y: 27, line: 17 },
}
/** The full page on a phone: the small map's labels, with the whole screen to spread out in. */
const PHONE: MapStyle = { ...LARGE, margin: SMALL.margin, radius: 7, label: SMALL.label }
const DRAG_THRESHOLD = 4

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** Breaks a name into at most three short lines. */
function labelLines(name: string, width = 20, max = 3) {
    const lines = [""]
    for (const word of name.split(/\s+/)) {
        const line = lines.at(-1)!
        if (line && line.length + word.length + 1 > width) lines.push(word)
        else lines[lines.length - 1] = line ? `${line} ${word}` : word
    }
    const shown = lines.slice(0, max).map(line => line.length > width ? `${line.slice(0, width - 1)}…` : line)
    if (lines.length > max && !shown[max - 1]!.endsWith("…")) shown[max - 1] += "…"
    return shown
}

/** Scales the simulation's coordinates so every note fits in the widget. */
function fit(nodes: MapNode[], { width, height }: Size, { margin, maxScale, stretch }: MapStyle) {
    const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y)
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const room = { x: Math.max(width - 2 * margin.x, 1), y: Math.max(height - margin.top - margin.bottom, 1) }
    const most = { x: Math.min(maxScale, room.x / (right - left || 1)), y: Math.min(maxScale, room.y / (bottom - top || 1)) }
    const scale = stretch ? most : { x: Math.min(most.x, most.y), y: Math.min(most.x, most.y) }
    const center = { x: width / 2, y: margin.top + room.y / 2 }
    return {
        toScreen: (node: MapNode) => ({ x: center.x + (node.x - (left + right) / 2) * scale.x, y: center.y + (node.y - (top + bottom) / 2) * scale.y }),
        toMap: (x: number, y: number) => ({ x: (x - center.x) / scale.x + (left + right) / 2, y: (y - center.y) / scale.y + (top + bottom) / 2 }),
    }
}

/** Every note connected to the open one, with a link to the page showing all of them. */
export function NoteMap({ notePath }: WidgetProps) {
    const { data } = useNoteLinks("graph", notePath!, () => api.notes.graph(notePath!))
    return <div className="relative">
        <Network data={data} notePath={notePath} style={SMALL} />
        <a className="note-map-expand" href="/graph" onClick={onLinkClick} title="Open the full graph" aria-label="Open the full graph">⤢</a>
    </div>
}

/** Everything in notes/, filling its page. */
export function FullNoteMap() {
    const { data } = useQuery({ queryKey: ["links", "graph"], queryFn: () => api.notes.graph(), staleTime: 0 })
    if (data?.nodes.length === 0) return <p className="pad grey">No notes yet. Link notes with [[double brackets]] to see them here.</p>
    return <Network data={data} style={window.innerWidth <= 800 ? PHONE : LARGE} className="large" />
}

type NetworkProps = { data: NoteGraph | undefined; notePath?: string; style: MapStyle; className?: string }

/** Notes and the links between them, drawn as a network. Click a note to open it; drag to rearrange. */
function Network({ data, notePath, style, className = "" }: NetworkProps) {
    const openNote = useOpenNote()
    const svg = useRef<SVGSVGElement>(null)
    const simulation = useRef<Simulation<MapNode, undefined> | null>(null)
    const [nodes, setNodes] = useState<MapNode[]>([])
    const [size, setSize] = useState<Size>({ width: 300, height: 300 })
    const [hovered, setHovered] = useState<string | null>(null)
    const drag = useRef<{ node: MapNode; start: { x: number; y: number }; view: ReturnType<typeof fit>; moved: boolean } | null>(null)
    const dragged = useRef(false)

    useLayoutEffect(() => {
        const measure = () => setSize({ width: svg.current!.clientWidth, height: svg.current!.clientHeight })
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(svg.current!)
        return () => observer.disconnect()
    }, [])

    // Same notes and links as before (most saves): leave the map alone.
    const shape = JSON.stringify(data)
    useEffect(() => {
        if (!data) return
        // Notes already on the map stay where they are when it changes.
        const before = new Map(simulation.current?.nodes().map(node => [node.path, node]))
        const next = data.nodes.map((node, index): MapNode => {
            const old = before.get(node.path)
            return { ...node, x: old?.x ?? 40 * Math.sqrt(index) * Math.cos(index * 2.4), y: old?.y ?? 40 * Math.sqrt(index) * Math.sin(index * 2.4) }
        })
        const aspect = svg.current!.clientWidth / (svg.current!.clientHeight || 1)
        const sim = forceSimulation(next)
            .force("link", forceLink<MapNode, { source: string; target: string }>(data.links.map(link => ({ source: link.from, target: link.to })))
                .id(node => node.path).distance(style.distance))
            .force("charge", forceManyBody().strength(style.charge).distanceMax(style.reach))
            .force("collide", forceCollide(style.collide))
            .force("x", forceX(0).strength(0.06))
            // The full page is pulled in harder along its short side, so the layout takes the shape of the page.
            .force("y", forceY(0).strength(style.stretch ? clamp(0.06 * aspect, 0.02, 0.15) : 0.09))
            .stop()
        // Settle before the first drawing; later changes are animated.
        if (before.size === 0) sim.tick(200).alpha(0)
        else sim.restart()
        sim.on("tick", () => setNodes([...sim.nodes()]))
        simulation.current = sim
        setNodes([...next])
        return () => { sim.stop() }
    }, [shape]) // eslint-disable-line react-hooks/exhaustive-deps

    // During a drag the view is frozen, so the map doesn't rescale under the pointer.
    const view = drag.current?.moved ? drag.current.view : fit(nodes, size, style)
    const at = new Map(nodes.map(node => [node.path, view.toScreen(node)]))
    const links = data?.links.filter(link => at.has(link.from) && at.has(link.to)) ?? []
    const near = new Set(hovered ? [hovered, ...links.flatMap(link => link.from === hovered ? [link.to] : link.to === hovered ? [link.from] : [])] : [])

    const pointer = (event: PointerEvent) => {
        const box = svg.current!.getBoundingClientRect()
        return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const onPointerDown = (event: PointerEvent<Element>, node: MapNode) => {
        dragged.current = false
        if (event.button !== 0) return
        drag.current = { node, start: pointer(event), view, moved: false }
        event.currentTarget.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event: PointerEvent) => {
        const current = drag.current
        if (!current) return
        const point = pointer(event)
        if (!current.moved && Math.hypot(point.x - current.start.x, point.y - current.start.y) < DRAG_THRESHOLD) return
        current.moved = dragged.current = true
        const { x, y } = current.view.toMap(clamp(point.x, 10, size.width - 10), clamp(point.y, 10, size.height - 10))
        current.node.fx = x
        current.node.fy = y
        simulation.current?.alphaTarget(0.3).restart()
    }
    const onPointerEnd = () => {
        if (!drag.current) return
        drag.current.node.fx = drag.current.node.fy = null
        drag.current = null
        simulation.current?.alphaTarget(0)
    }
    const onClick = (event: MouseEvent, node: MapNode) => {
        // The end of a drag isn't a click.
        if (dragged.current) { event.preventDefault(); dragged.current = false; return }
        void openNote(event, node)
    }

    return <svg ref={svg} className={`note-map ${className}`} role="group" aria-label={notePath ? "Map of connected notes" : "Graph of notes"}>
        {links.map(link => {
            const from = at.get(link.from)!, to = at.get(link.to)!
            const touches = link.from === hovered || link.to === hovered
            return <line key={`${link.from}→${link.to}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={hovered ? touches ? "near" : "faded" : ""} />
        })}
        {nodes.map(node => {
            const { x, y } = at.get(node.path)!
            const current = node.path === notePath
            const labelled = nodes.length <= style.maxLabels || current || near.has(node.path)
            return <g key={node.path} transform={`translate(${x} ${y})`}
                className={[current && "current", !node.exists && "missing", hovered && !near.has(node.path) && "faded"].filter(Boolean).join(" ")}><a
                href={noteUrl(node.path)} aria-label={node.exists ? node.name : `${node.name} (not written yet)`}
                onClick={event => onClick(event, node)} onDragStart={event => event.preventDefault()}
                onPointerDown={event => onPointerDown(event, node)} onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
                onPointerEnter={() => setHovered(node.path)} onPointerLeave={() => setHovered(null)}>
                <title>{node.name}</title>
                <circle r={style.radius + (current ? 2 : 0)} />
                {labelled && <text>{labelLines(node.name).map((line, index) => <tspan key={index} x={0} y={style.label.y + index * style.label.line}>{line}</tspan>)}</text>}
            </a></g>
        })}
    </svg>
}

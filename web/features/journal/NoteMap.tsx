import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from "d3-force"
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react"
import type { NoteGraph } from "../../../worker/features/journal/schema"
import { api } from "../../api/client"
import type { WidgetProps } from "../../shell/widget"
import { useNoteLinks, useOpenNote } from "./links"
import { noteUrl } from "./paths"

type MapNode = NoteGraph["nodes"][number] & SimulationNodeDatum & { x: number; y: number }

const HEIGHT = 300
/** Room kept around the notes for their labels. */
const MARGIN = { x: 55, top: 16, bottom: 48 }
/** Bigger maps only label the open note and whatever you point at. */
const MAX_LABELS = 25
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

/** Scales the simulation's coordinates down (never up) so every note fits in the widget. */
function fit(nodes: MapNode[], width: number) {
    const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y)
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const room = { x: Math.max(width - 2 * MARGIN.x, 1), y: HEIGHT - MARGIN.top - MARGIN.bottom }
    const scale = Math.min(1, room.x / (right - left || 1), room.y / (bottom - top || 1))
    const center = { x: width / 2, y: MARGIN.top + room.y / 2 }
    return {
        toScreen: (node: MapNode) => ({ x: center.x + (node.x - (left + right) / 2) * scale, y: center.y + (node.y - (top + bottom) / 2) * scale }),
        toMap: (x: number, y: number) => ({ x: (x - center.x) / scale + (left + right) / 2, y: (y - center.y) / scale + (top + bottom) / 2 }),
    }
}

/** Every note connected to this one, drawn as a network. Click a note to open it; drag to rearrange. */
export function NoteMap({ notePath }: WidgetProps) {
    const { data } = useNoteLinks("graph", notePath!, () => api.notes.graph(notePath!))
    const openNote = useOpenNote()
    const svg = useRef<SVGSVGElement>(null)
    const simulation = useRef<Simulation<MapNode, undefined> | null>(null)
    const [nodes, setNodes] = useState<MapNode[]>([])
    const [width, setWidth] = useState(300)
    const [hovered, setHovered] = useState<string | null>(null)
    const drag = useRef<{ node: MapNode; start: { x: number; y: number }; view: ReturnType<typeof fit>; moved: boolean } | null>(null)
    const dragged = useRef(false)

    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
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
        const sim = forceSimulation(next)
            .force("link", forceLink<MapNode, { source: string; target: string }>(data.links.map(link => ({ source: link.from, target: link.to })))
                .id(node => node.path).distance(80))
            .force("charge", forceManyBody().strength(-250))
            .force("collide", forceCollide(38))
            .force("x", forceX(0).strength(0.06))
            .force("y", forceY(0).strength(0.09))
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
    const view = drag.current?.moved ? drag.current.view : fit(nodes, width)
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
        const { x, y } = current.view.toMap(clamp(point.x, 10, width - 10), clamp(point.y, 10, HEIGHT - 10))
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

    return <svg ref={svg} className="note-map" role="group" aria-label="Map of connected notes">
        {links.map(link => {
            const from = at.get(link.from)!, to = at.get(link.to)!
            const touches = link.from === hovered || link.to === hovered
            return <line key={`${link.from}→${link.to}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={hovered ? touches ? "near" : "faded" : ""} />
        })}
        {nodes.map(node => {
            const { x, y } = at.get(node.path)!
            const current = node.path === notePath
            const labelled = nodes.length <= MAX_LABELS || current || near.has(node.path)
            return <g key={node.path} transform={`translate(${x} ${y})`}
                className={[current && "current", !node.exists && "missing", hovered && !near.has(node.path) && "faded"].filter(Boolean).join(" ")}><a
                href={noteUrl(node.path)} aria-label={node.exists ? node.name : `${node.name} (not written yet)`}
                onClick={event => onClick(event, node)} onDragStart={event => event.preventDefault()}
                onPointerDown={event => onPointerDown(event, node)} onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
                onPointerEnter={() => setHovered(node.path)} onPointerLeave={() => setHovered(null)}>
                <title>{node.name}</title>
                <circle r={current ? 8 : 6} />
                {labelled && <text>{labelLines(node.name).map((line, index) => <tspan key={index} x={0} y={20 + index * 12}>{line}</tspan>)}</text>}
            </a></g>
        })}
    </svg>
}

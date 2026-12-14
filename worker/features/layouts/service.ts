import type { Ctx } from "../../lib/context"
import { DEFAULT_LAYOUTS, type Layout, type Screen } from "./schema"

const key = (screen: Screen) => `layout.${screen}`

export function getLayout(ctx: Ctx, screen: Screen): Layout {
    return ctx.kv.get<Layout>(key(screen)) ?? DEFAULT_LAYOUTS[screen]
}

export function setLayout(ctx: Ctx, screen: Screen, layout: Layout): Layout {
    return ctx.kv.set(key(screen), layout)
}

export function resetLayout(ctx: Ctx, screen: Screen): Layout {
    ctx.kv.delete(key(screen))
    return DEFAULT_LAYOUTS[screen]
}

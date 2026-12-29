import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import { api } from "../api/client"
import { DEFAULT_LAYOUTS, type Screen as ScreenName } from "../../worker/features/layouts/schema"
import { WIDGETS } from "./registry"
import { updateNow } from "./update"
import type { WidgetProps } from "./widget"

/** Renders a screen from its layout: columns of widgets. */
export function Screen(props: Omit<WidgetProps, "size"> & { screen: ScreenName }) {
    const layout = useQuery({
        queryKey: ["layout", props.screen],
        queryFn: () => api.layouts.get(props.screen),
        placeholderData: DEFAULT_LAYOUTS[props.screen],
    }).data ?? DEFAULT_LAYOUTS[props.screen]

    return <div className={`screen screen-${props.screen}`}>
        {layout.columns.map((column, index) =>
            <div key={index} className={`column column-${column.size}`}>
                {column.widgets.map(id => {
                    const widget = WIDGETS[id]
                    if (!widget) return <UnknownWidget key={id} id={id} />
                    const Component = widget.component
                    return <article key={id} className={`widget widget-${id.replace(".", "-")} ${widget.className ?? ""}`} aria-label={widget.title}>
                        <Component {...props} size={column.size} />
                    </article>
                })}
            </div>)}
    </div>
}

/** A layout from a newer server than this copy of the app: get the update (see update.ts). */
function UnknownWidget({ id }: { id: string }) {
    useEffect(() => { updateNow() }, [])
    return <article className="widget pad grey" title={id}><small>Updating Gale…</small></article>
}

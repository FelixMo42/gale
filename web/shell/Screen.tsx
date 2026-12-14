import { useQuery } from "@tanstack/react-query"
import { api } from "../api/client"
import { DEFAULT_LAYOUTS, type Screen as ScreenName } from "../../worker/features/layouts/schema"
import { WIDGETS } from "./registry"
import type { WidgetProps } from "./widget"

/** Renders a screen from its layout: columns of widgets. */
export function Screen(props: Omit<WidgetProps, "size"> & { screen: ScreenName }) {
    const layout = useQuery({
        queryKey: ["layout", props.screen],
        queryFn: () => api.layouts.get(props.screen),
        placeholderData: DEFAULT_LAYOUTS[props.screen],
        staleTime: Infinity,
    }).data ?? DEFAULT_LAYOUTS[props.screen]

    return <div className={`screen screen-${props.screen}`}>
        {layout.columns.map((column, index) =>
            <div key={index} className={`column column-${column.size}`}>
                {column.widgets.map(id => {
                    const widget = WIDGETS[id]
                    if (!widget) return <article key={id} className="widget pad">Unknown widget “{id}”.</article>
                    const Component = widget.component
                    return <article key={id} className={`widget widget-${id.replace(".", "-")} ${widget.className ?? ""}`} aria-label={widget.title}>
                        <Component {...props} size={column.size} />
                    </article>
                })}
            </div>)}
    </div>
}

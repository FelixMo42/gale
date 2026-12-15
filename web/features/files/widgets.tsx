import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../../api/client"
import type { WidgetDef } from "../../shell/widget"

/**
 * Pictures used by calendar backgrounds and habit tiles, plus any photos. They
 * live in R2 (never git) and only a signed-in browser can load them.
 */
function Images() {
    const client = useQueryClient()
    const [folder, setFolder] = useState("")
    const { data, error } = useQuery({ queryKey: ["images"], queryFn: () => api.files.images(), retry: false })
    const refresh = () => client.invalidateQueries({ queryKey: ["images"] })
    const upload = useMutation({
        mutationFn: async (files: File[]) => {
            const prefix = folder.trim().replace(/^\/+|\/+$/g, "")
            for (const file of files) await api.files.upload(prefix ? `${prefix}/${file.name}` : file.name, file)
        },
        onSettled: refresh,
    })
    const remove = useMutation({ mutationFn: api.files.remove, onSuccess: refresh })

    const problem = error ?? upload.error ?? remove.error
    return <div className="images">
        {!error && <div className="form-actions">
            <input placeholder="Folder (optional), e.g. people" value={folder} onChange={event => setFolder(event.target.value)} />
            <label className="button">
                {upload.isPending ? "Uploading…" : "Upload images"}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple hidden disabled={upload.isPending}
                    onChange={event => { upload.mutate([...event.target.files ?? []]); event.target.value = "" }} />
            </label>
        </div>}
        {problem && <p className="error" role="alert">{problem.message}</p>}
        <ul>
            {data?.images.map(image => <li key={image.name}>
                <img src={image.url} alt="" loading="lazy" />
                <span title={image.name}>{image.name}</span>
                <button type="button" onClick={() => {
                    if (confirm(`Delete ${image.name}?`)) remove.mutate(image.name)
                }}>Delete</button>
            </li>)}
        </ul>
        {data?.images.length === 0 && <p><small>No images yet.</small></p>}
    </div>
}

export const filesWidgets: WidgetDef[] = [
    { id: "files.images", title: "Images", sizes: ["main"], component: Images },
]

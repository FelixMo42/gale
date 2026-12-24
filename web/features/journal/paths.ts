/** Notes live at /<path> in the app, e.g. /blog/ideas ⇄ blog/ideas.md. */
export const notePathFromUrl = (pathname: string) => `${decodeURIComponent(pathname.slice(1))}.md`
export const noteUrl = (path: string) => `/${path.replace(/\.md$/, "").split("/").map(encodeURIComponent).join("/")}`

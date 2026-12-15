import { Hono } from "hono"
import { validate, type AppEnv } from "../../lib/hono"
import { CreateTask, RenameTask, ReorderTasks } from "./schema"
import { completeTask, createTask, getTasks, renameTask, reorderTasks } from "./service"

export const tasksApi = new Hono<AppEnv>()
    .get("/", async c => c.json(await getTasks(c.env.ctx)))
    .post("/", validate("json", CreateTask), async c => c.json(await createTask(c.env.ctx, c.req.valid("json").title)))
    .put("/order", validate("json", ReorderTasks), c => {
        reorderTasks(c.env.ctx, c.req.valid("json").order)
        return c.json({ reordered: true })
    })
    .patch("/:list/:task", validate("json", RenameTask), async c => {
        const { list, task } = c.req.param()
        const updated = await renameTask(c.env.ctx, { list, task }, c.req.valid("json").title)
        return c.json({ title: updated.title, updated: updated.updated })
    })
    .post("/:list/:task/complete", async c => {
        await completeTask(c.env.ctx, c.req.param())
        return c.json({ completed: true })
    })

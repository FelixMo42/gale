import { transcribeNext } from "../features/voice/service"
import type { Ctx } from "./context"

/**
 * Background work, run by the Durable Object's alarm (worker/store.ts) after a
 * service calls `ctx.wake()`. Each job does one small unit of work and answers
 * how soon it wants to run again (ms), or null when it has nothing left to do.
 * Add batch processing (summaries, linking notes to projects…) as another job.
 */
export type BackgroundJob = (ctx: Ctx) => Promise<number | null>

export const BACKGROUND_JOBS: BackgroundJob[] = [transcribeNext]

/** Runs every job once; returns the delay until the next run, or null when all are idle. */
export async function runBackground(ctx: Ctx, jobs = BACKGROUND_JOBS): Promise<number | null> {
    let next: number | null = null
    for (const job of jobs) {
        let delay: number | null
        try {
            delay = await job(ctx)
        } catch (error) {
            // A broken job mustn't stop the others; try it again in a while.
            console.error("Background job failed", error)
            delay = 10 * 60 * 1000
        }
        if (delay !== null) next = next === null ? delay : Math.min(next, delay)
    }
    return next
}

export function schedule(time: string, fn: () => void) {
    setTimeout(() => {
        fn()
        schedule(time, fn)
    }, get_time_until(time))
}

function get_time_until(time: string): number {
    const [h, m] = time.split("h").map(Number);

    const target = new Date()
    target.setHours(h!, m!, 0, 0)

    if (target.getTime() <= Date.now()) {
        target.setDate(target.getDate() + 1)
    }

    return target.getTime() - Date.now()
}
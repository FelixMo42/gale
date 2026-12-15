export type InboxEmail = { id: string; subject: string; /** ms since epoch, as a string (Gmail's internalDate) */ received?: string }

export type InboxResponse = {
    connected: boolean
    emails: InboxEmail[]
    error?: string
}

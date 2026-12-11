# gale

To install dependencies:

```bash
bun install
```

To run:

```bash
bun server
```

## Google Tasks

The bottom-left panel shows incomplete tasks from all your Google Tasks lists.
It refreshes every minute. Click a task name to edit it; press Enter or click away
to save to Google Tasks, or Escape to cancel. The connection requests task write
access. Existing connections must use **Enable task editing** once to grant it.
Click the day count at the right of a task to mark it complete in Google Tasks.
Press **Cmd+T** to add and focus a new task. **Cmd+Enter** also works in browsers
that reserve Cmd+T for opening a new tab (Ctrl works in place of Cmd).
Enter or clicking away saves the new task to your first Google task list and
the top of the panel; Escape cancels an unsaved task.
Drag the day count to reorder tasks. This panel order is saved locally across
all lists and survives reloads; it does not change the order in Google's apps.

The green **Grow** tracker automatically counts consecutive days with at least
three distinct tasks completed in Gale. It advances once per qualifying day and
resets after a missed day. Today's goal remains open until local midnight.
Clicking Grow does nothing. Failed completion requests do not count.

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/) and enable the **Google Tasks API**.
2. Configure the OAuth consent screen. For an External app in Testing, add your Google account as a test user.
3. Create an OAuth client with type **Web application** and register `http://localhost:8042/auth/google/callback` as an authorized redirect URI.
4. Add these values to your local `.env` file:

   ```dotenv
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   GOOGLE_REDIRECT_URI=http://localhost:8042/auth/google/callback
   ```

5. Restart Gale, then click **Connect Google Tasks** in the panel and grant access.

The connection is for this local, single-user app. Tokens are stored server-side
in the existing ignored `db.sqlite`; credentials and tokens never appear in the
panel. Keep both `.env` and `db.sqlite` private. Google may expire refresh tokens
for apps in Testing after seven days; reconnect if needed.

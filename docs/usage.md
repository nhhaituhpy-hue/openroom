# Using OpenRoom

[Tiếng Việt](usage.vi.md) · [Five-minute install](install.md) · [Project overview](../README.md) · [Troubleshooting](../SUPPORT.md)

Use the addresses below **on your own OpenRoom server**, not on the project website. Choose **EN / VI** to switch languages. If you came here from Admin, your dashboard is still open in the original tab.

| I want to… | Start here |
| --- | --- |
| Attend a class | [Join as a guest](#join) · [Speak or share a screen](#classroom) |
| Host a meeting | [Create or find a room](#rooms) · [Invite people](#invites) · [Admit and moderate](#classroom) · [Take a break](#breaks) |
| Plan a course | [Schedule privately or publish a timetable](#schedule) · [Protect media (beta)](#e2ee) |
| Save a lesson | [Record and respond to warnings](#record) · [Choose storage](#drive) · [Play, download or delete](#library) |
| Manage the server | [Accounts and email](#accounts) · [Reports and retention](#privacy) · [Agent access](#mcp) · [Other networks](#network) |
| Use the room tools | [Reactions, questions, poll, agenda, whiteboard, groups, captions](#room-tools) |
| After a session | [Attendance, documents, templates, reminders](#reports) · [Calendar tools](#calendar-tools) |
| Run the server | [Administrator tools](#admin-tools) |

<a id="join"></a>
## Join as a guest

1. Open the private guest link, scan the invitation QR, or enter the code at `/`. You need a display name, **not** an account. If you only have a public schedule, ask the host for an invitation. For a protected meeting, also get the [media key](#e2ee) separately.
2. Choose **Join room**. If the waiting room is on, wait for the host (up to five minutes) or cancel. Your devices stay off. If the link no longer works, ask for the current one. A `localhost` invitation works only on the computer running OpenRoom. Before joining, the optional **Test devices** button plays a short sound to check the speaker and shows a microphone level when you choose **Check microphone**. The microphone opens only on that click; its sound is not played back or sent to the room. You can also preview the camera; the picture stays on your computer. **Check connection** only confirms that the server answers; it does not measure sound or picture quality. Closing the dialog stops every test.
3. You enter as a listener. If sound is blocked, use the playback prompt. Check the recording notice; if you don’t agree, ask the host to stop or leave. Reconnecting requires a valid invite and fresh admission when enabled.

<a id="rooms"></a>
## Create, reopen or close a room

- **Administrator:** at `/admin`, give the room a name, keep the waiting room on and select **Create room**. Copy the guest link or download its QR, then **Join as host**. Try the invitation in a separate browser profile.
- **Host:** open **Rooms** (`/home`). **Create room** starts an instant room without a waiting room. To screen guests, set [Guest access](#invites) before sharing, or choose **Schedule** and require admission. Search by name or invitation code to reopen a room. Only its owner or an administrator can join as host.
- **Leave** ends your connection. The last host leaving stops the active clock, not the reusable invitation. **Delete** on Home disconnects everyone and invalidates the invitation. It cannot be undone. To pause instead, [take a break](#breaks). Closing a room does not delete its recording files.

<a id="schedule"></a>
## Schedule a class or publish a timetable

1. On `/home` choose **Schedule**, or as administrator open **Monthly calendar** (`/calendar`), pick a date and schedule from there. Enter a future local start and duration (1–1,440 minutes, default 60). Check the time zone. Instant rooms without a planned start aren’t listed on the calendar.
2. Sessions start private. Hosts and managers can reschedule private department sessions they manage. Only administrators can publish from the web interface. For overlapping sessions, label the audience, e.g. “Class A” and “Parents”. Mark priority sessions as important. **Show on the public calendar** exposes the title, audience, importance, start and duration to anyone, including search engines. Keep names of individuals, links and codes out of these fields. The description is internal.
3. Share `/schedule` for the public month or day view. Pick a date in the Monday–Sunday strip; arrows move by a week. **Today** returns to the current local date. Status follows the planned interval in the viewer’s time zone, not attendance. The schedule neither grants entry nor ends a call. Send invitations privately.
4. To unlist, clear the visibility option and save. This doesn’t cancel the room or recall copies. Change the start or duration only while the room is empty and neither running nor paused. Reload after a conflicting edit. Rescheduling does **not** extend invitations; check expiry separately. [Schedule details](schedule.md)

<a id="invites"></a>
## Send or replace an invitation

- **Copy invitation code** in the meeting header or Admin room table copies only the code. **Copy link** on Home copies the guest URL. Never send the host address. To invite by email, paste the link into a private message. The server also supports email invitations through `POST /api/rooms/:id/invite` for the owner or administrator with outgoing mail configured.
- Open **Invite QR code** on Home or in the meeting and choose **Download PNG**. The browser generates it locally from the guest URL only. A photograph is enough to use the invitation. Print a new card after replacing the link.
- On Home, open **Guest access**. **Revoke link** blocks new entries. To reopen access or change admission rules, choose a future expiry, set **Require host admission** as needed and **Replace link**. Share the replacement. New links normally expire seven days after creation or the scheduled start, whichever is later. Check older links individually.
- Expiry, replacement and revocation cancel pending requests, not admitted connections. To disconnect someone, use [People](#classroom). [Invitation rules](invites.md)

<a id="classroom"></a>
## Manage the room and take turns

**Waiting for approval?** The dots indicate a pending request, not a countdown. You can cancel. The host sees a bell and a count. Open **People** to review the queue even if the notification is gone. Approve speaking and screen sharing separately; neither starts capture. The controls and text still work with reduced motion enabled in your device settings.

In **People**, turn on **Stop admitting guests** to clear the queue and silence join requests without interrupting anyone already connected. Turn it off to accept guests again. This also blocks direct entry and guests trying to reconnect. Hosts can still rejoin. The setting stays in effect across restarts and invite changes until a host turns it off. Guests must retry with a valid invite; the original waiting policy still applies. Speaking and screen requests are unaffected. If a link has leaked, replace it before reopening.

[Accounts and departments](departments.md) — Create departments in Admin and give hosts individual accounts. Managers can run ordinary rooms across their own department. No mail server is required.

[Guest protection](protection.md) — Rate limits help keep guest entry available during bursts. Automatic verification uses local ALTCHA. Cloudflare Turnstile is optional. Review protection settings and totals in Admin, or verify every new guest from People.

| Task | What to do |
| --- | --- |
| Admit a guest | Host: **People → Waiting room → Admit** or **Reject**. A display name is not verified identity. Admission enables listening, viewing and chat, not publishing. |
| Speak | Guest: choose **Raise hand**, or **Lower hand** to withdraw. Host: approve in **People**. Guest: switch on the microphone or camera yourself and allow browser access. Approval never starts capture. |
| Hear several speakers | When the room forwards more than one microphone, each voice plays separately at the same time, and the speaker picker changes the output for all of them. If more microphones are active than the room forwards, a microphone that was muted and switched on again needs new speech before it takes a slot back. |
| Share a screen | A guest who can speak selects **Request to share screen**. The guest can cancel while waiting. After approval, click **Share screen** and select the window or screen. The host can decline or stop a share. Ask again for a new share. This controls screen tracks, not virtual camera content. |
| End a turn | **Finish speaking** stops guest mic, camera and sharing but keeps you listening. Muting alone does not return the floor. The host can revoke permission; you can raise your hand again. |
| Follow the lesson | Switch between grid and **Spotlight**, or pin a tile. Hosts can page through admitted guests in **All participants** (up to six per page by default). Names stand in for missing cameras. This doesn’t turn on devices or show others’ desktops. |
| Listen only | Choose **Listen only** to stop receiving camera video on your device on a weak link. Audio and screen sharing keep arriving; other participants and recording are unchanged. Choose it again to receive camera video. While you are on **All participants**, it closes that page because no cameras remain. |
| My connection | Open **Connection** to see the round-trip time and audio packet loss of the link in use. Loss is the difference between two samples of the same inbound source; a new speaker or a new connection starts a fresh baseline. Before any sample it reads **No data yet**, never 0 ms or 0 %. It is measured on this device and not sent to the server. After three samples in a row at 5 % loss or more, a hint appears with a **Turn on Listen only** button; it clears after three good samples (2 % or less). Nothing changes mode by itself. |
| Chat or remove someone | Chat isn’t archived; late arrivals won’t see earlier messages. In **People**, check the name and confirm **Remove from room** to disconnect one guest. This is not a ban: they can request entry again with a valid invite. |

A thin line opens into the camera picture and closes when the camera turns off. A brief outline highlights the active speaker. During reconnection, follow the connection message, not the animation. These effects are local to the viewer and require no extra installation.

<a id="breaks"></a>
## Pause for lunch or overnight

Stop recording and wait for saving first. The host selects **Take a break**, chooses a return time or manual return, and can add one line (up to 240 characters). Only admitted participants see the message during the break. They can stay in chat or rejoin with a still-valid link. Media connections, recording and the active clock stop.

The return time displays locally; it does not reopen the room. A signed-in host must resume. Devices stay off. Restore permissions as needed and restart recording explicitly with consent. A short reconnect can keep the same sitting but disconnected time doesn’t count. [Long sessions and restarts](long-sessions.md)

<a id="record"></a>
## Record a lesson and respond to warnings

In an ordinary room, obtain everyone’s consent for audio, video and shared screens. As host, select **Record** and confirm. The notice also appears for late arrivals; stop to check their consent. The banner is not a consent form and cannot detect external recorders.

Each recording browser mixes the media it receives and its own microphone, not every participant separately. It saves numbered WebM parts (roughly two minutes or 12 MiB, whichever comes first). Use a browser with WebM MediaRecorder support. **Stop** and wait for confirmation before leaving, signing out or closing the tab.

While parts are being saved, the recorder lists each part and its state: **Sending**, **Saved on server**, **No answer yet** or **Refused by server**. A missing answer is never shown as saved or as lost, and the list only covers the server copy — Drive export is shown separately in the library. Parts that are unclear or refused keep a download link in the tab. A host may also choose **Keep unsent parts on this device** in the parts panel: unconfirmed parts are then stored in this browser for 7 days, up to 500 MB with the oldest deleted first, and only the signed-in account that recorded them can see, resend or delete them. This is off by default and nothing is sent until you choose **Send again**.

A part whose answer never arrived or was refused keeps its copy in the tab and shows **Send again**. Choose it to resend that exact part, even if the server already stored it — the server then returns the stored part instead of a copy. Nothing is resent on its own, and the download link stays until the part is confirmed. If access has ended, the server refuses the resend.

If a part is sent again, the server matches it by recorder, room, session and part number. Identical bytes return the part already stored without a second copy; different bytes are refused as a conflict and never overwrite it.

| Warning | What to do |
| --- | --- |
| Five minutes left in the two-hour window | **Record another 2 hours** starts a fresh window from the click, including for solo lessons. Otherwise recording stops, not the meeting. |
| Last admitted guest left during recording | A returning guest cancels the ten-minute countdown. **Keep recording for 10 min** restarts that countdown. Other hosts and waiting guests don’t count. This timer doesn’t start for a solo lesson that never had a guest. |
| Sign-in expiring | Warning about 6½ minutes before expiry; recording stops about 90 seconds early to save. Wait for saving, sign in again and reopen. A new start needs over two minutes of login time left. |

The earliest limit wins. Extending recording never renews login. Breaks, leaving and disconnection stop capture; it never resumes automatically. Sleep or a crash can lose unfinished work. If upload is unconfirmed, download the offered local copy **before closing the tab**, then check the library. Server receipt does not confirm Drive delivery. [Recording details](recording.md)

<a id="drive"></a>
## Choose where new parts go

**Admin → Google Drive** is optional. Enabling export sends copies to Google under its terms. Check inherited sharing and free space before recording.

- **OAuth:** enable Drive API, create a web client and register the exact redirect URI copied from Admin. Save Client ID and Client Secret, then **Connect Google Drive** and authorize. Open or change the folder: use the app’s default, choose an accessible writable folder by ID, or create a new one. A link alone grants no access. New parts go into `chosen folder / YYYY-MM-DD / room name` by the recording browser’s local part start. Changing folders doesn’t move older files.
- **Service account:** grant write access to a shared drive folder, then save the account JSON and folder ID. Parts go directly there. Saving credentials is not proof of upload; check an actual part and its destination. [Setup and backups](recording.md#google-drive-export)

Choose **server only**, **server and Drive**, **Drive only**, or **Drive with a temporary server copy** (1, 3, 7, 15 or 30 days from first verification). Even Drive-only stages on the server. Automatic cleanup requires confirmation and a verified, accessible copy; failures retain local files. A new policy doesn’t schedule deletion of old parts. **Drive can become the only copy.** Back it up independently before changing permissions or disconnecting.

<a id="library"></a>
## Replay, download or free space

Only administrators can browse **Admin → Recordings**. Search by room or file and filter by local date or storage status. Check server space used and saved. Each press of Record starts a separate group; older unidentified parts appear separately.

1. **Play in order** fetches one part at a time, server first when present, otherwise Drive. It does not merge files. Retry a failed part or skip to the next if one is missing.
2. Choose **Download from server** or **Download from Drive** when available. **Open on Drive** needs the viewer’s own Google permissions. For a failed transfer, check access and quota, use **Retry upload** when offered and refresh. A changed destination can block retries; files are not redirected to another account.
3. **Delete server copy** verifies the Drive file and keeps the library entry and any saved AI summary. **Remove library entry** removes access through OpenRoom when only the Drive copy remains; save the Drive link first. **Delete permanently** destroys the only known copy of the part and removes its entry. None of these actions deletes a Drive file.

   Using **Remove library entry** or **Delete permanently** on even one part permanently deletes the saved AI summary for the **entire recording session**. Copy the summary or download it as Markdown before confirming.

<a id="accounts"></a>
## Manage sign-in and optional email

- At `/admin`, sign in with your administrator email and password. On an [upgrade](auth.md#upgrading-an-existing-installation) without a password, use existing OTP or OIDC first, then **Add a password**. Never repeat setup. Test sign-in separately before disabling mail. Sign out of this browser or all sessions after saving work.
- **Outgoing email → Set up email:** choose SMTP with TLS or Resend, enter a verified sender and provider credentials, then **Test and save**. Tests go only to the administrator. Provider acceptance is not delivery; check inbox and spam. You can retest, change provider or turn mail off. Turning it off stops codes and invitations, not password access.
- With no individual accounts, leave allowed host domains empty for administrator-only hosting. `example.org` includes subdomains; `*` allows every domain. Other hosts use the Host tab at `/?tab=host` with email codes or configured organization sign-in (OIDC also checks groups). Guests need neither. [Roles and login](auth.md)

<a id="privacy"></a>
## Read reports and manage retention

Admin shows live rooms, connected people, activity and session history. Reconnects count as joins. Active time excludes breaks and time without a host. Reports are not verified attendance. Playback and download requests via OpenRoom are logged, not proof of a completed download. Direct Drive access is separate.

Under **Privacy and retention**, `0` disables expiry; 1–3,650 days applies immediately to attendance and request logs by age, and to room totals after closure or inactivity. **Delete history** clears reports, attendance, analytics and request logs, not rooms, invitations, clocks or recordings. Manage files, logs, backups and external copies separately. Protect `data/`, preserve matching mail and Drive keys, and encrypt backups independently. [Privacy template](privacy-policy-template.md)

<a id="mcp"></a>
## Connect an agent (optional)

In **Settings → API keys**, create one expiring key per agent. Save it once in the client’s secret manager, never in chat. Connect to `/mcp` using Streamable HTTP and a Bearer header on every request. Start with `rooms:read`. `rooms:write` schedules or cancels; only `invites:write` retrieves or replaces invitations. Publishing a new session requires `rooms:write` plus `schedule:publish`, `scheduledAt` and explicit `publicSchedule: true`.

The eight tools cover all ordinary rooms hosted by the administrator, not other hosts’ rooms, protected meetings, attendee identities, recordings or settings. Review activity and last use, rotate and update the client, or revoke. Replace leaked invitations separately. [Client setup and permissions](mcp.md)

<a id="e2ee"></a>
## Protect media in a scheduled room (beta)

Normal WebRTC encryption ends at the server’s SFU. For trusted, recent **desktop Chromium** clients over HTTPS, enable end-to-end media encryption when scheduling. Save the key and send it separately through an authenticated private channel, never in the invitation or chat. Everyone enters it on join and compares all four E2EE code groups privately before enabling devices. Leave on mismatch. Lost key or changed membership? Create a new room and key.

Only microphone, camera and screen content are covered, not chat or metadata. No forward secrecy. The wrong-key check and built-in recording restriction are client-side only. The standard client disables recording, uploads and Drive export; this cannot prevent external capture. [Trust and limitations](e2ee.md)

<a id="network"></a>
## Invite another device

Use [HTTPS and reachable media ports](deployment.md), then copy a fresh invitation from that origin. Test audio and video from another network. No STUN/TURN service is configured by default; consider [self-hosted TURN](turn.md) for restrictive networks. This is a single-server beta. Admission limits are not measured capacity; [test your deployment](capacity-planning.md) before a large class.

## OpenAI API summaries (optional)

OpenRoom works without OpenAI. With consent for external audio processing, enter your own key in `/admin`, set a duration limit and choose a lesson or meeting in the **Recording library**. Off by default; API charges apply. [Configure, use and delete summaries](ai-summary.md).

While your microphone is on, a picker appears next to the mic button when the browser reports more than one input. Choosing another input publishes it at once and stops the old one, and a microphone that is unplugged or loses permission is closed instead of staying published.

An **Audio processing** panel appears when the browser offers audio constraints (echo cancellation, noise suppression, automatic gain). Each row is shown only if `getSupportedConstraints()` reports it, ticking one republishes a live, unmuted microphone with the new constraints, and nothing there turns a microphone on.

<a id="room-tools"></a>
## Tools in the room

Choose **Room tools** in the bottom bar for reactions, questions, polls, the whiteboard, the agenda, pinned links and device settings. Find **Breakout groups** in **People**. These controls are optional; nothing starts on its own.

| Tool | How it works |
| --- | --- |
| Quick reactions | Choose an icon in **Room tools → Reactions**. One reaction per connection per ~1.5 s, broadcast to the room and never stored; it does not touch the raise-hand queue. |
| Questions and upvotes | Anyone admitted can ask; the list stays in memory for the room, so people still waiting see nothing and late joiners see only what is there. A host marks a question answered; guests can upvote once per connection. A refused question keeps the typed text. |
| Quick poll | A host opens one question with up to a few choices, everyone votes once and may change the ballot, the host closes it. After closing no vote is accepted; the summary never shows who chose what. |
| Host assistant | A host can make an admitted guest an assistant: they may admit people and coordinate speaking, but stay a guest — no settings, polls, recording or invitations. The role ends when they leave. |
| Agenda | A host keeps a list of items (title, presenter, minutes). The item running now is derived from the clock; the agenda never controls the real meeting clock. |
| Whiteboard | The host draws with the pointer, inserts a JPEG and clears the board; everyone admitted watches. A late joiner gets the current board, other rooms never see it. **Export PDF** saves the board as it is shown, with no outside service. |
| Presenter pointer and notes | While a screen is shared, the presenter can point at a spot and draw or erase notes on a layer over the shared picture. The shared source itself is not modified; the layer is cleared when the share ends or the source changes. |
| Breakout groups | A host splits guests into groups (manually or evenly at random), each group is its own media room with its own chat. Screen share is refused inside a group; a return timer warns before the end and brings everyone back. Mic and camera start off after a move. |
| Live captions | Off by default. A speaker turns captions on for themselves and sees what is sent; the server keeps consent per speaker per session and stops the request when they stop or leave. An optional English translation adds a line and always keeps the source. |
| Device pickers and audio processing | Microphone, camera and (where the browser supports it) speaker pickers appear only when the browser reports more than one device. The audio panel shows only the processing the browser really offers; nothing is switched on for you. |

<a id="reports"></a>
## Attendance, documents and templates

| Task | How it works |
| --- | --- |
| Attendance report | **Admin → Attendance** on a room row lists every person by account or by connection, with the verified level, time present (min:sec, never rounded up), connection count and whether they are still in the room. Two guests with the same name stay two rows; break time is not counted. **Download .xlsx** exports the same rows. |
| Private documents | **Admin → Documents** uploads PDF, PNG, JPEG or plain text (5 MB each, 10 files per room), lists them, downloads them as attachments and creates time-limited links (1, 7, 30 or 90 days). A link is shown once when created and can be revoked; an expired or revoked link stops working. The room invite code is never a document credential. |
| Room templates | **Save template** on a room row keeps only its ordinary settings (waiting room, planned length, audience, description, importance). **Use template** creates a fresh private room with its own invite code; **Delete** removes the template and leaves existing rooms alone. |
| E-mail reminders | A room with a scheduled time has **Reminder**: opt in, choose 5 minutes to 24 hours before the start. The mail goes only to the host's mailbox, needs mail set up, is sent at most once per start time and never after a cancel or a new time. |

<a id="calendar-tools"></a>
## Calendar tools

| Task | How it works |
| --- | --- |
| Add to calendar | Each calendar row offers **Add to calendar (.ics)**: UTC times, the room name and planned length only — no invite code or guest link. |
| This occurrence | On a calendar row that belongs to a series, **This occurrence** moves that one day to another time or cancels just it. The other days keep their time; a room that is running or on a break is refused. |

<a id="admin-tools"></a>
## Administrator tools

| Tool | What it shows and what it never does |
| --- | --- |
| Recording storage | Free and total space, recordings size and a low-space state. It deletes nothing; an unmeasurable state is shown as unmeasured, never as safe. |
| Server load | CPU and memory of the host plus per-worker rooms, peers and CPU with the scope stated. A stale or missing sample reads unknown; no host name, address or path is shown. |
| Usage statistics | Off until the administrator approves a policy. Then daily/monthly totals per department (joins, bytes, round-trip samples) with units and coverage; a join is a join, not a unique person, and turning the policy off deletes what was collected. |
| Configuration backup and restore | A JSON package with a manifest of what is included and what is not. Secrets and personal data are listed as excluded and cannot be restored from it. Restore previews first, rejects a wrong or unknown package without changing anything, keeps the previous configuration for one undo, and skips credential sections as manual. |
| Name, logo and accent colour | The organisation's name, a PNG/JPEG/WebP logo (256 KB, SVG refused) and one accent colour from which the whole palette is derived. A colour that cannot keep contrast is refused, never adjusted; reset returns everything to the default. |
| Install as an app | Supported browsers can install OpenRoom from the home page. Only the shell is kept offline — the offline page says meetings need a connection. Invite links and API responses are never cached or replayed. |
| Webhook for n8n | One event, `meeting.ended`, to an address the administrator sets (https, or http only on a private/loopback address) and can test. The payload holds ids, times and counts only — no names, e-mails, invite code, room name or secret. Each delivery carries an event id for dedupe; the webhook can be switched off. |

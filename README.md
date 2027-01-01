# OpenRoom

[Tiếng Việt](README.vi.md) · [Project site](https://nhhaituhpy-hue.github.io/openroom/?lang=en) · [Five-minute install](docs/install.md) · [Usage guide](docs/usage.md) · [Schedules](#class-and-meeting-schedules) · [Connect an AI agent](docs/mcp.md) · [Roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md)

OpenRoom is an open-source (MIT) WebRTC classroom and meeting app you host on your own server. Create a room in Admin or ask an AI agent to schedule it through MCP. Guests follow a link or scan a QR code, enter a name and wait for admission if the waiting room is on. No student accounts needed.

**Beta on `main`** · For pilot use. No independent penetration test yet. [Deploy on a server](docs/deployment.md) · [Test results](docs/distributed-qa.md) · [Join the beta test](https://github.com/nhhaituhpy-hue/openroom/issues/3)

[![OpenRoom: a guest requests to speak in a sample room](site/class.png)](https://nhhaituhpy-hue.github.io/openroom/?lang=en)

## Lesson recaps and meeting minutes with the OpenAI API

In **Admin → Recording library**, select one recording session and request a draft in English or Vietnamese. A lesson recap covers concepts, examples and assignments. Meeting minutes separate proposals from decisions and include owners and deadlines when mentioned. Administrators can review, copy, download, regenerate or delete notes independently.

Off by default. After the administrator confirms consent, the server extracts audio from ordered WebM parts on the server or Google Drive. It sends audio to OpenAI for transcription and text to the Responses API for summarization. No video is sent to OpenAI. Bring your own API key; charges apply. Check the draft before sharing. Hosting and recording do not require OpenAI.

[Setup and walkthrough](docs/ai-summary.md) · [Illustrative examples](https://nhhaituhpy-hue.github.io/openroom/?lang=en#ai-summaries) · [Implementation](server/src/openaiSummary.ts) · [Provider-mocked integration test](server/test/summary-api.mjs)

## In the classroom

Watch the **People** button for guests waiting to join and requests to speak or share a screen. A short visual cue draws attention to a new request. Approval never turns on a guest’s devices. A brief TV-style transition marks camera changes. Enable reduced motion on your device to skip these effects.

In **People**, turn on **Stop admitting guests** to clear the queue and silence join requests without interrupting anyone already connected. Turn it off to accept guests again.

[Accounts and departments](docs/departments.md) — Create departments in Admin and give hosts individual accounts. Managers can run ordinary rooms across their own department. No mail server is required.

[Guest protection](docs/protection.md) — Rate limits help keep guest entry available during bursts. Automatic verification uses local ALTCHA. Cloudflare Turnstile is optional. Review protection settings and totals in Admin, or verify every new guest from People.

Use the same link after lunch or the next morning while it remains valid. A break stops the meeting clock, recording and media connections. Everyone sees the return time in their own time zone. Only a host can resume, and devices stay off until each person turns them on.

![OpenRoom during a break: the host can resume, and the microphone and camera are off](assets/break.png)

[Watch the classroom walkthrough](site/walkthrough.mp4) · The video shows an earlier build. Use the steps below for installation.

## Try it on one computer

On a trusted computer with Git, Docker Engine 28+, Compose 2.24+ and Chromium, start from a clean clone. No `.env`, domain or mail service required.

> [!IMPORTANT]
> **Set up immediately after deployment.** The first person to finish step 1 becomes the administrator. Setup then closes permanently. No VPN or fixed IP is required. Setup expires 15 minutes after first boot, even across restarts.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose up
```

1. Open [http://localhost:8088](http://localhost:8088). On first run you go to `/admin`. Enter your name, email and a unique password (15–128 characters, at least 6 distinct). You sign in immediately; no OTP.
2. Choose **Skip, set up later** if you don’t need email. Create a room in Admin with the waiting room on. Copy the guest link or download its QR code, then select **Join as host**.
3. Open the link in a private window on the **same computer**. Enter a guest name and admit the guest as host. Try raising a hand, approving it and switching on the guest microphone.

Press `Ctrl+C` to stop; keep `./data` for your next sign-in. [Five-minute guide and troubleshooting](docs/install.md) · [Upgrading an existing server](docs/auth.md#upgrading-an-existing-installation)

## What can I do in OpenRoom?

[Browse the usage guide](docs/usage.md) or jump to a task. In a self-hosted dashboard, **About OpenRoom & guides** opens the project site in a new tab.

| Task | Controls and limits |
| --- | --- |
| [Join a class](docs/usage.md#join) | Enter a code, follow a guest link or scan a QR. Wait for admission if required. You start as a listener. Test the speaker, microphone, camera and server connection before joining. |
| [Manage invitations](docs/usage.md#invites) | Find rooms on `/home`, copy a code or a full link, print a QR, require admission, replace an expiring link or revoke it. Revocation doesn’t disconnect admitted guests. |
| [Moderate](docs/usage.md#classroom) | Chat, pin a tile, switch to Spotlight or page through admitted guests. Approve speaking and screen sharing separately. Guests can finish a turn; hosts can remove a guest without banning them. **Listen only** stops camera video on your device but keeps audio and screen sharing, and **Connection** shows your own round-trip time, audio packet loss and a weak-link hint that suggests **Listen only**. [Breaks](docs/usage.md#breaks) support a return time and a private one-line message. |
| [Record with consent](docs/usage.md#record) | The host browser saves numbered WebM parts. Watch for two-hour, last-guest and sign-in warnings. Recording never restarts automatically. |
| [Manage recordings](docs/usage.md#library) | Administrators can filter sessions, play parts in order, download from either source, retry uploads and free server space. [Storage options](docs/usage.md#drive): server, both, Drive only or Drive with a temporary server copy. Removing an entry doesn’t delete a Google file. |
| [Administer access](docs/usage.md#accounts) | Password login, optional SMTP or Resend, host domains and optional organization sign-in (OIDC). Review activity, session history and media requests. [History retention](docs/usage.md#privacy) does not delete recordings. |
| [Tools in the room](docs/usage.md#room-tools) | Quick reactions, questions with upvotes, a quick poll, a host assistant, an agenda, a whiteboard with PDF export, a presenter pointer and notes over a shared screen, breakout groups with a return timer, live captions with optional English translation, and device pickers. |
| [Attendance, documents and templates](docs/usage.md#reports) | Attendance by account or connection with an `.xlsx` export, private documents with time-limited links, room templates, and opt-in e-mail reminders. |
| [Calendar tools](docs/usage.md#calendar-tools) | Download one scheduled room as an `.ics` file; move or cancel a single occurrence of a series. |
| [Administrator tools](docs/usage.md#admin-tools) | Recording storage headroom, server load, approved usage statistics, configuration backup and restore, name/logo/accent colour, install as an app, and an optional n8n webhook. |

## Class and meeting schedules

### Monthly calendar for administrators · `/calendar`

Open **Admin → Monthly calendar**. Each date with scheduled sessions shows a count and short titles. Use the arrows to change months or **Today** to return to the current month. Select a date to see every session, edit one or choose **Schedule a session** with the date already filled in.

Both day views show the full week from **Monday to Sunday**. Select any day to see its sessions below. The arrows move one week at a time, keeping the selected weekday even across month boundaries.

### Public schedule for attendees · `/schedule`

**Every session starts private.** When creating or editing one, enter an **Audience**, optionally select **Mark as important**, then enable **Show on the public calendar** and save. Clear that option and save to unlist the session without cancelling the room.

At 09:15, for example, two sessions that started at 09:00 are easy to tell apart:

| Local time | Session | Audience | Scheduled status |
| --- | --- | --- | --- |
| 09:00–09:45 | **Physics 10 · Important** | Class A students | Live now |
| 09:00–09:30 | Start-of-term meeting | Parents | Live now |
| 10:00–10:30 | Orientation | New students | Upcoming |

Share `/schedule` on your server. Anyone can browse by day or month without signing in. **Upcoming → Live now → Ended** updates automatically at the planned start and end times, not when people join or leave.

**Viewing the schedule does not grant admission.** The board excludes internal notes, attendee emails, invitation codes, guest links and QR codes. Use group labels in public fields and send invitations separately. [Schedule guide](docs/schedule.md) · [See the example on the project site](https://nhhaituhpy-hue.github.io/openroom/?lang=en#schedule)

## Connect an AI agent through MCP

> “Schedule a 45-minute physics class next Monday at 8 a.m. Vietnam time. Enable the waiting room and give me a QR code for students.”

In **Settings → API keys → Create API key**, name the key, set an expiry and select only the permissions the agent needs. The example above needs `rooms:write` and `invites:write`. For a calendar lookup, keep the read-only default, `rooms:read`.

| Scope | Eight built-in tools |
| --- | --- |
| `rooms:read` | `rooms_list`, `rooms_get`, `rooms_status` — inspect rooms and activity without invitation codes |
| `rooms:write` | `rooms_create`, `rooms_reschedule`, `rooms_cancel` — schedule, move or cancel a session |
| `invites:write` | `invites_get`, `invites_rotate` — retrieve or replace a guest code, link and PNG QR |

To publish a new session with `rooms_create`, grant both `rooms:write` and `schedule:publish`. Supply `scheduledAt` with a time zone and explicitly set `publicSchedule: true`. Use `audience` for the group label and `important` for priority. The `description` stays internal. Existing keys do not gain publishing rights.

The key appears once. Save it in your client’s secret manager, not in chat. Check last use, rotate or revoke it in Admin. Permissions cover all ordinary rooms hosted by the administrator. They exclude end-to-end encrypted rooms, key management and system settings.

Connect over **Streamable HTTP** at `http://localhost:8088/mcp` on the same machine. For remote access, set `MCP_PUBLIC_ORIGIN=https://room.example.com` to your own HTTPS origin and connect at `/mcp`. [Codex, VS Code and Bearer authentication guide](docs/mcp.md)

## Run a class over the internet

Follow the [deployment guide](docs/deployment.md). Configure HTTPS and reachable WebRTC ports, then test sound and video from another network. Copy the invite from the HTTPS site: a localhost link or QR works only on the original computer.

| Task | Guide |
| --- | --- |
| Start or schedule a class, invite guests, grant the floor | [First meeting](docs/getting-started.md) · [Access rules](docs/auth.md) |
| Relay media on restrictive networks (self-hosted TURN; not yet tested on public NAT or real school networks) | [Optional self-hosted TURN and firewall rules](docs/turn.md) |
| Return after a break or a restart | [Multi-day rooms](docs/long-sessions.md) |
| Record a lesson, manage WebM parts or export to Drive | [Recording and storage](docs/recording.md) |
| Understand the media path or plan a larger room | [Architecture](docs/architecture.md) · [Capacity](docs/capacity-planning.md) |
| Report a problem or propose a change | [Support](SUPPORT.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) |
| Release checks and review status (signed images and SBOM are planned for 1.0; none published yet, and no independent pentest yet) | [Release checks and review status](docs/release-security.md#english) |

## What has been tested?

A [controlled test](docs/distributed-qa.md) used one host and 30 separate Chromium guests with synthetic microphones and cameras. All 30 received the host's audio and video. The server received media from all 31 publishers, but the guest machines hit their CPU limits when everyone spoke at once. The three-speaker test was much more consistent. These are test clients, not usage or adoption figures.

OpenRoom runs on one server. By default, the mediasoup selective forwarding unit (SFU) forwards up to three active microphones and six cameras per viewer, plus screen shares. Each forwarded microphone plays as a separate voice, so several people can be heard at the same time. `MAX_PEERS_PER_ROOM=500` is a configurable admission limit, **not** a verified capacity. [Measure your own deployment](docs/load-testing.md) before inviting a large audience.

## Where data goes

Private files store settings, invitations, room history, API key hashes and recent agent activity. The server keeps OTPs and login sessions in memory only. Both expire on restart. [Back up the store and keys before upgrading](docs/auth.md#upgrading-an-existing-installation).

Recordings are optional. Each part goes to the server first; enabled Drive exports send copies to Google. After verified local cleanup, Drive may hold the only copy. Optional mail uses SMTP or Resend. By default WebRTC encrypts media only as far as the SFU. For scheduled meetings, see [optional end-to-end media encryption (beta)](docs/e2ee.md): recent desktop Chromium, audio and video only (including screen sharing). Chat is not end-to-end encrypted, there is no forward secrecy, and the recording ban and wrong-key check are enforced by the client only, not the server. An invite is a bearer link: keep it out of public channels.

## Development

**Built with GPT assistance. Hosted by you.**

OpenRoom is an independent open-source project. We use OpenAI’s GPT models to help write code, test changes and prepare guides in English and Vietnamese. You can host a class without an OpenAI account or API key.

The [server](server/) is Node.js, TypeScript, Socket.IO and mediasoup. The [web client](client/) uses Vite and TypeScript with English and Vietnamese translations. See [the contributor guide](CONTRIBUTING.md) for build commands, an isolated integration test and ways to help without writing code.

[MIT license](LICENSE) · [Project priorities](ROADMAP.md) · [Change history](CHANGELOG.md)

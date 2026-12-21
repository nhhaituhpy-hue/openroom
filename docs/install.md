# OpenRoom in five minutes

[Tiếng Việt](install.vi.md) · [Usage guide](usage.md) · [Already have rooms? Upgrade instead](auth.md#upgrading-an-existing-installation)

Try a meeting in two browser windows on **one trusted computer**. You need Git, Docker Engine 28+ with Compose 2.24+ (Linux containers) and a Chromium browser. You don't need a domain, `.env` or a mail service. The first build may take longer if downloads are slow.

## Start

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose up
```

Leave the terminal running. Open [http://localhost:8088](http://localhost:8088) when the client starts. If the page isn't ready, check [health](http://localhost:8088/health) for `ok: true`. The web and media ports listen on loopback only.

## Set up once

**Set up immediately after deployment.** The first person to finish step 1 becomes the administrator. Setup then closes permanently. No SSH, WireGuard or fixed IP is required. IP restrictions, VPNs and the environment lock are [optional hardening](deployment.md#setup-window).

On an unclaimed server, `/` takes you to `/admin`.

1. **Administrator account.** Enter your name, an email address you control and a unique password (15–128 characters, at least 6 distinct). Save it in a password manager, then choose **Create account & continue**. The email is your login ID, not a mailbox verification step. You sign in immediately, without an OTP.
2. **Email (optional).** Choose **Skip, set up later** to meet now or **Set up email in Settings** for SMTP or Resend. You can return to settings later to send a test, turn mail off or choose which domains may host.

## Try a meeting

In `/admin`, leave the waiting room on and choose **Create room**. OpenRoom generates a guest link and QR code. Use **Copy link** or **Download PNG**. Choose **Join as host**, then paste the guest link, not the host address, into a private window on this computer. A phone scanning a `localhost` QR would try to reach itself.

Enter a guest name and request entry. In the host window, look for the waiting count and admit the guest in **People**. Turn on the host camera and check playback. The TV-style transition is optional: with reduced motion enabled, check the live picture itself. The guest joins as a listener. Raise a hand, approve it as host and then turn on the guest microphone. Use headphones to avoid feedback. [First class checklist](getting-started.md)

To test **Stop admitting guests**, turn it on under **People** and try the link in a new private window. Confirm that no notification appears, then turn it off.

[Accounts and departments](departments.md) — Hosts manage their own rooms. Department managers can run their team’s ordinary rooms without system administration rights. The management interface is not included yet.

[Guest protection](protection.md) — Rate limits help keep guest entry available during bursts. Automatic verification uses local ALTCHA. Cloudflare Turnstile is optional. Review protection settings and totals in Admin, or verify every new guest from People.

Press `Ctrl+C` in the terminal to stop. Run `docker compose up` again in the same directory and sign in at `/admin` with your email and password. Keep `./data` private and intact; it holds the administrator account and rooms.

## After your first call

[Use OpenRoom](usage.md) to [schedule a class](usage.md#schedule), [manage guest access](usage.md#invites) or [record and replay a lesson](usage.md#record). [Mail and organization sign-in](usage.md#accounts), [Drive export](usage.md#drive) and [MCP](usage.md#mcp) are optional. None is needed to host your first meeting.

## If setup won't open

- **Time expired?** The 15-minute window starts at first server boot, not when you open the page. A restart doesn't renew it. Only on a never-claimed server, follow [operator recovery](deployment.md#setup-window). Never delete data to reset access.
- **Already set up?** Sign in at `/admin`. If an existing server unexpectedly shows setup, isolate it and check the data mount instead of creating another administrator account.
- **Port busy?** Stop the conflicting service if it's yours or [choose other ports](deployment.md#ports). For a different web port only, use `HTTP_PORT=127.0.0.1:8090 docker compose up` in a POSIX shell and visit `http://localhost:8090`.

For another device, use [HTTPS and reachable media ports](deployment.md). Generate or copy invitations from the final HTTPS address, not from localhost.

## OpenAI API summaries (optional)

OpenRoom works without OpenAI. With consent for external audio processing, enter your own key in `/admin`, set a duration limit and choose a lesson or meeting in the **Recording library**. Off by default; API charges apply. [Configure, use and delete summaries](ai-summary.md).

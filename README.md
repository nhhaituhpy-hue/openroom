# OpenRoom

**v1.0.0-beta.1** · [Roadmap](ROADMAP.md) · [Watch the walkthrough](site/walkthrough.mp4) · [Join the beta test](https://github.com/nhhaituhpy-hue/openroom/issues/3)

[Tiếng Việt](README.vi.md) · [Run locally](#try-it-on-one-computer) · [Deploy (beta, no independent pentest yet)](docs/deployment.md) · [Test results](docs/distributed-qa.md) · [Contribute](CONTRIBUTING.md)

OpenRoom is a self-hosted WebRTC classroom for workshops, lectures and meetings where a few people speak at a time. A teacher signs in by email and shares a link. Students join without accounts, listen, chat and raise a hand. When the teacher approves a request, the student chooses whether to turn on their microphone or camera.

Use the same link after lunch or the next morning. A break stops the meeting clock, recording and media connections. Everyone sees the return time in their own time zone. Only a host can resume, and devices stay off until each person turns them on.

**Built with GPT assistance. Hosted by you.**

OpenRoom is an independent open-source project. We use OpenAI’s GPT models to help write code, test changes and prepare guides in English and Vietnamese. You can host a class without an OpenAI account or API key.

![OpenRoom during a break: the host can resume, and the microphone and camera are off](assets/break.png)

## Try it on one computer

You need Git, a current Docker Engine (28 or newer) with the Compose plugin, and a Chromium-based browser. The example uses Linux containers. You do not need an email provider or a domain for this trial.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose -f compose.demo.yaml up -d --build --wait
```

**Local test only.** The [demo](compose.demo.yaml) binds to `127.0.0.1`, has its own data volume and allows eight participants. It returns login codes in API responses and fills them in automatically. Do not expose it through a tunnel or reverse proxy. Use a trusted computer and fictional data.

1. Open [the setup wizard](http://127.0.0.1:8080/admin). Set the admin email to `teacher@example.test` and the allowed domain to `example.test`. Leave the email service fields empty and choose **Save & finish**.
2. Go to [Host (Teacher)](http://127.0.0.1:8080/?tab=host), enter that address and select **Send OTP**. Confirm the automatically filled code. The demo does not send email.
3. Select **New meeting**. Turn on the host camera. Open the invite link in a private window on the **same computer** and join with a display name. Use headphones to avoid feedback.
4. Raise a hand in the private window. In the host window, open **People** and select **Approve**. The guest can now turn on a microphone. Try **Take a break** and **Resume meeting**.

If setup is already complete, skip step 1 and use the original demo account. Check [health](http://127.0.0.1:8080/health) or [troubleshooting](SUPPORT.md) if the page does not load.

```sh
# Stop the demo. The next start reuses its setup and recordings.
docker compose -f compose.demo.yaml down
```

## Run a class over the internet

Use the [deployment guide](docs/deployment.md), **not the demo file**. Set up HTTPS, a reachable media address and ports, and a verified sender for email codes. Complete admin setup privately before opening access. Test with a guest on another network: a working join screen alone does not prove media can flow.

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

OpenRoom runs on one server. By default, the mediasoup selective forwarding unit (SFU) forwards up to three active microphones and six cameras per viewer, plus screen shares. `MAX_PEERS_PER_ROOM=500` is a configurable admission limit, **not** a verified capacity. [Measure your own deployment](docs/load-testing.md) before inviting a large audience.

## Where data goes

The private JSON file holds admin preferences, invites and room history. The server keeps OTPs and login sessions in memory only. Both expire on restart. Before upgrading, [move credentials to the server environment and plan to reconnect Drive](docs/auth.md#upgrading-an-existing-installation).

Recordings are optional and stored on disk. Email delivery uses your own SMTP server when SMTP_HOST is set, or Resend as a fallback; connecting Google Drive sends recording copies to Google. By default WebRTC encrypts media only as far as the SFU. For scheduled meetings, see [optional end-to-end media encryption (beta)](docs/e2ee.md): Chromium-based browsers, audio and video only. Chat is not end-to-end encrypted, there is no forward secrecy, and the recording ban and wrong-key check are enforced by the client only, not the server. An invite is a bearer link: keep it out of public channels.

## Development

The [server](server/) is Node.js, TypeScript, Socket.IO and mediasoup. The [web client](client/) uses Vite and TypeScript with English and Vietnamese translations. See [the contributor guide](CONTRIBUTING.md) for build commands, an isolated integration test and ways to help without writing code.

[MIT license](LICENSE) · [Project priorities](ROADMAP.md) · [Change history](CHANGELOG.md)

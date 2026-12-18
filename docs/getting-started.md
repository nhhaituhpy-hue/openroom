# Your first class

If you have not started the app, choose the [local trial](../README.md#try-it-on-one-computer) or the [server installation](deployment.md). A loopback demo cannot host students on other computers.

## Set up once

Open `/admin` while the instance is private. Enter one administrator address and the domains allowed to **host**, not the domains your students use. For example, `faculty.example.org` permits `teacher@faculty.example.org` and addresses on its subdomains. Guests do not need email.

For a shared server, configure a sending key and a verified sender before inviting anyone. In Resend, add a domain you control, publish the DNS records shown for it and wait for verification. Create a sending-only key. Set it via the server environment or the wizard, not in client code. Check that a code arrives in your admin inbox. Never paste a real key into an issue.

## Run two browser sessions

1. **Teacher:** open `/?tab=host`, request an OTP and verify it. The host home page is `/home`. Choose **New meeting** for an immediate session, or schedule one with a name and date. A schedule is not an access restriction.
2. **Teacher:** copy the invite from the meeting header or the room list. Share it privately. Turn on your microphone and camera intentionally; accept the browser prompts. Use headphones for a two-window test.
3. **Student:** use a private window or another browser profile. Follow the invite or enter the code at `/`, type a name and join. Check that you can see and hear the teacher. If playback is blocked, use the audio prompt.
4. **Student:** raise a hand. **Teacher:** open People and approve. **Student:** turn on a device. **Teacher:** confirm that the remote picture moves and the microphone is audible, then revoke permission. A guest should return to listening.
5. **Teacher:** choose **Take a break**, set the return time, and confirm. The student can wait or leave and follow the same link. Resume explicitly. Check that neither browser starts capturing on its own.

[Breaks and restarts](long-sessions.md) · [Recordings](recording.md) · [Troubleshooting](../SUPPORT.md)

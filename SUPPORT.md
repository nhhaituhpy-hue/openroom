# Get help

For a public question or bug, [open an issue](https://github.com/nhhaituhpy-hue/openroom/issues/new/choose) in English or Vietnamese. Include the commit (`git rev-parse --short HEAD`), OS, browser, role and steps. A short description of what each browser saw is better than a full log. Never post invite URLs, email addresses, IPs, OTPs, credentials, raw WebRTC dumps or recordings. [Report security issues privately](SECURITY.md).

| Symptom | First check |
| --- | --- |
| Demo fails to start | Check `docker compose -f compose.demo.yaml ps`. Ports 8080 and 52100–52131 must be free on loopback. Confirm Docker can download the mediasoup worker during the build. |
| Setup shows a login instead of a wizard | This data volume is already initialized. Use its admin account. Do not erase a shared volume. |
| No email in the demo | Select **Send OTP** on the host tab and read the latest code locally with `docker compose -f compose.demo.yaml logs --tail=20 server`. The demo does not send mail. |
| No email on a server | Check the allowed domain, sender verification, Resend delivery logs and the request cooldown. Do not enable debug login on a public host. |
| Guest cannot speak | Ask the host to approve the hand, then turn on the microphone. Rejoining may require a new approval. |
| No mic or camera prompt | Confirm HTTPS or loopback, site permissions, OS privacy settings and device availability. Approval alone never starts capture. |
| Roster works but media is missing | Check the announced IP and the same UDP/TCP port range on the server, NAT and firewall. Test with a different network. HTTPS alone does not transport WebRTC media. |
| Can see video but cannot hear | Click the audio prompt, check the output device and have one person speak continuously. The default policy does not forward every microphone. |
| Recording stops or upload fails | Check disk space and proxy upload limits. Download any offered local part before closing the tab. See [recording](docs/recording.md). |

For a managed deployment, ask its operator about account access and missing recordings. The upstream project does not control your server.

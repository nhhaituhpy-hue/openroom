# Guest access protection

Admission controls reduce repeated join requests. They do **not** absorb a network attack, prove a guest’s identity or replace a private invitation.

## During a meeting

- If an invitation leaks, open **People → Stop admitting guests**. This cancels pending requests and blocks guest reconnections, not connected participants. Replace the invitation from Home, share the new code privately and then reopen entry. Never admit someone on display name alone.
- If you see a rate warning, wait before retrying. Repeated attempts may extend the wait. A shared campus or office connection may count as one source. Keep the host signed in while guests enter.

## Installation

No account or external service is required. Use the bundled web proxy and keep Node private. Apply any additional traffic protection to the public edge, not to the audio/video ports. Never trust forwarding headers from an untrusted client. Check how your proxy identifies shared networks before lowering limits.

Counters and short-lived limits are local to each server process. Restarting resets them. An application-level limit cannot protect an exhausted uplink. On a public deployment, plan upstream capacity and filtering separately.

## Guest verification

**Auto** is the default. When a room receives a burst of requests, a new guest may need to complete a check before joining or entering the queue. **Always** checks every guest; **Off** disables the check, not the independent admission limits. Hosts still use authenticated sessions. A fresh guest connection can require a new check. Completing it does not grant admission or enable devices.

ALTCHA runs locally over HTTPS (or localhost for development), with no external account. It asks the guest’s browser to perform work; slower devices may take longer. Allow JavaScript and web workers. Cancel and try again if the challenge expires. Proof of work raises the cost of automated requests, not a guarantee that the visitor is human.

Cloudflare Turnstile is optional. Register the public hostname, use a dedicated widget and keep its secret on the server. Only when selected and a check is required does the browser contact Cloudflare. Cloudflare receives connection and browser information; review privacy requirements before enabling it. The server verifies the response with Siteverify. If verification is unavailable, entry requiring verification is denied; sign in as an administrator to select ALTCHA instead. Do not put keys in links, logs or screenshots.

Use the real widget keys for the same hostname. Public Cloudflare test keys can render the widget, but their generic response lacks the hostname, action and challenge binding required for admission. Selecting Turnstile trusts a third-party script on this origin. Use ALTCHA if that is not acceptable. Back up the private `protection-settings.vault` and `protection-settings.key` together with the rest of `data/`.

## Controls

In Admin, open guest protection. Review aggregate totals since restart, then adjust the behavioral limits and verification mode. Start with the defaults. Test a group on a shared network before reducing thresholds. Set the room’s ten-second warning threshold below its one-minute ceiling. For Turnstile, enter the site key and secret together. A saved secret is never displayed. Save, then verify in a new private window before inviting people. Keep an admin session open to correct misconfiguration.

In **Auto**, a host can enable **People → Verify every guest** for the current live room. It applies to new attempts, not guests already in the queue. Turning it off restores automatic checks. It does not override the administrator’s Off or Always policy. Alerts group unusual requests; they are not a verdict about a person. To stop all new guests, use **Stop admitting guests** instead.

# Guest access protection

Admission controls reduce repeated join requests. They do **not** absorb a network attack, prove a guest’s identity or replace a private invitation.

## During a meeting

- If an invitation leaks, open **People → Stop admitting guests**. This cancels pending requests and blocks guest reconnections, not connected participants. Replace the invitation from Home, share the new code privately and then reopen entry. Never admit someone on display name alone.
- If you see a rate warning, wait before retrying. Repeated attempts may extend the wait. A shared campus or office connection may count as one source. Keep the host signed in while guests enter.

## Installation

No account or external service is required. Use the bundled web proxy and keep Node private. Apply any additional traffic protection to the public edge, not to the audio/video ports. Never trust forwarding headers from an untrusted client. Check how your proxy identifies shared networks before lowering limits.

Counters and short-lived limits are local to each server process. Restarting resets them. An application-level limit cannot protect an exhausted uplink. On a public deployment, plan upstream capacity and filtering separately.

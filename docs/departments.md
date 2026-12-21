# Accounts and departments

Hosts manage their own rooms. Department managers can run their team’s ordinary rooms without system administration rights. The management interface is not included yet.

## Account lifecycle

- Existing domain-based access stays available by default. Explicit accounts can sign in with a password without SMTP. Setting a password does not verify control of a mailbox. Never reassign an email to a different person. Domain membership does not transfer old rooms.
- Activation links are single-use and expire after 24 hours. If lost or misdirected, lock the account and issue a replacement after confirming the recipient. Password resets invalidate existing sessions. Revoke sessions for a lost device; lock the account when someone leaves. Disabling a department blocks its accounts without deleting schedules or recordings.
- OTP and organization sign-in still require their respective provider configuration. A locked account cannot switch sign-in methods to keep hosting. Guest invitations are independent: rotate them or pause admission if necessary.

## Scope and handover

Hosts manage rooms they create. Managers can run ordinary rooms in their department, including rotating invitations, changing the time and duration of private sessions, approving guests and closing rooms. A managerial role alone does not grant access to end-to-end protected rooms, the recording library, administrator reports, AI summaries, system settings or API keys. A schedule listing never grants admission.

Administrators can transfer individual ordinary private rooms to an activated account in the same department. End the meeting first: do not transfer an occupied or paused room. Check the recipient, confirm, then verify from the new owner’s account. Reload before retrying a stale change. Review the management history and rotate the invitation if appropriate.

[Authentication](auth.md) · [Usage guide](usage.md) · [Guest protection](protection.md)

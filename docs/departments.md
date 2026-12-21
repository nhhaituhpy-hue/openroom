# Accounts and departments

Give each organizer a separate account without sharing the administrator password. Outgoing email is optional. The management interface is not included yet.

## Account lifecycle

- Existing domain-based access stays available by default. Explicit accounts can sign in with a password without SMTP. Setting a password does not verify control of a mailbox. Never reassign an email to a different person. Domain membership does not transfer old rooms.
- Activation links are single-use and expire after 24 hours. If lost or misdirected, lock the account and issue a replacement after confirming the recipient. Password resets invalidate existing sessions. Revoke sessions for a lost device; lock the account when someone leaves. Disabling a department blocks its accounts without deleting schedules or recordings.
- OTP and organization sign-in still require their respective provider configuration. A locked account cannot switch sign-in methods to keep hosting. Guest invitations are independent: rotate them or pause admission if necessary.

[Authentication](auth.md) · [Usage guide](usage.md) · [Guest protection](protection.md)

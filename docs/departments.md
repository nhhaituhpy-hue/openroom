# Accounts and departments

Create departments in Admin and give hosts individual accounts. Managers can run ordinary rooms across their own department. No mail server is required.

## Run a first meeting

1. Sign in at `/admin` and open **Accounts & Departments**. Add a department, such as *Engineering*. Each person has one account in one department. Never share a password.
2. Enter a name and sign-in email. Choose **Department manager** only if they need to run colleagues’ rooms. Copy the activation link and deliver it privately to the right person through a trusted channel. After copying, select **Close** or **×**, or press **Esc**. This hides the link permanently in Admin without revoking it. Do not put it in a group, screenshot or calendar. OpenRoom does not send activation emails.
3. The recipient opens the link in a separate browser, sets a unique password and signs in on the **Host** tab (`/?tab=host`). Use `/home` to create or schedule a room. Share only a guest link or QR code. Guests need no account.
4. To restrict hosting to provisioned accounts, enable managed-only access. Check current OTP and SSO users first: anyone without an account loses host access. Test with two departments before a wider rollout.

## Account lifecycle

- Existing domain-based access stays available by default. Explicit accounts can sign in with a password without SMTP. Setting a password does not verify control of a mailbox. Never reassign an email to a different person. Domain membership does not transfer old rooms.
- Activation links are single-use and expire after 24 hours. If lost or misdirected, lock the account and issue a replacement after confirming the recipient. Password resets invalidate existing sessions. Revoke sessions for a lost device; lock the account when someone leaves. Disabling a department blocks its accounts without deleting schedules or recordings.
- OTP and organization sign-in still require their respective provider configuration. A locked account cannot switch sign-in methods to keep hosting. Guest invitations are independent: rotate them or pause admission if necessary.

## Scope and handover

Hosts manage rooms they create. Managers can run ordinary rooms in their department, including rotating invitations, changing the time and duration of private sessions, approving guests and closing rooms. A managerial role alone does not grant access to end-to-end protected rooms, the recording library, administrator reports, AI summaries, system settings or API keys. A schedule listing never grants admission.

Administrators can transfer individual ordinary private rooms to an activated account in the same department. End the meeting first: do not transfer an occupied or paused room. Check the recipient, confirm, then verify from the new owner’s account. Reload before retrying a stale change. Review the management history and rotate the invitation if appropriate.

[Authentication](auth.md) · [Usage guide](usage.md) · [Guest protection](protection.md)

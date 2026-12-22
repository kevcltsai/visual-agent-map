# VAM feedback receiver

A Google Apps Script web app. VAM's "Report a problem or an idea" window and its survey post to it, and it mails what it
gets to the mailbox of the Google account it runs in. It keeps no copy.

## Set it up once

Signed in to Google as the VAM mailbox:

1. Open <https://script.google.com>, choose New project, replace everything in the editor with `Code.gs`, and save.
2. Deploy > New deployment > type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Deploy, and allow the access Google asks for.
3. Copy the web app address (it ends in `/exec`) into `FEEDBACK_ENDPOINT` in `core/feedback/delivery.ts`.

While `FEEDBACK_ENDPOINT` is empty, VAM shows no feedback entry and never invites to the survey.

To change the script later: Deploy > Manage deployments > edit > New version. The address stays the same.

## Limits

- A request over 3 MB, an unknown format or an attachment that is not a ZIP file is refused.
- At most 80 mails a day; VAM then says that it was not sent and keeps what the user wrote.
- The address is public, as the plugin is. Someone can send junk to the mailbox; they cannot read anything or mail anyone else.

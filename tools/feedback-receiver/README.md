# VAM feedback receiver

A Google Apps Script web app. VAM's "Report a problem or an idea" window and its survey post to it, and it mails what it
gets to the mailbox of the Google account it runs in. It can also open a public GitHub issue for each problem report. It
keeps no copy.

## Set it up once

Signed in to Google as the VAM mailbox:

1. Open <https://script.google.com>, choose New project, replace everything in the editor with `Code.gs`, and save.
2. Choose `testMail` in the toolbar and press Run. Tick **every** permission Google asks for. Go on once the mailbox has the test mail.
3. Deploy > New deployment > type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Deploy, and allow the access Google asks for.
4. Copy the web app address (it ends in `/exec`) into `FEEDBACK_ENDPOINT` in `core/feedback/delivery.ts`.

While `FEEDBACK_ENDPOINT` is empty, VAM shows no feedback entry and never invites to the survey.

## Open an issue for each problem report

Off until a key is stored. Survey answers are never public.

1. On GitHub: Settings > Developer settings > Fine-grained tokens > Generate new token. Repository access: only
   `visual-agent-map`. Permissions: **Issues: Read and write**, nothing else.
2. In the script: Project Settings > Script properties > add `GITHUB_KEY` with that token. It stays in Google; never put it in the plugin.
3. Choose `testGitHub` in the toolbar, press Run and allow what Google asks. The log must say 「GitHub 正常」. It opens no issue.

The issue holds what the user wrote, the VAM version and the kind of error. Email addresses, links, file names and paths,
keys and long numbers it recognizes are replaced first; a note name typed as plain words is not. The user's address and the ZIP are only in the mail, which also
links the issue. The issues appear under the name of whoever made the key.

To stop at once: choose `stopIssues` in the editor and press Run; `startIssues` turns it on again. Mails keep arriving.

## Change it

To change the script later: Deploy > Manage deployments > edit > New version. The address stays the same.

## When VAM says it was not sent

VAM's log (`log.txt` in a report) names the reason: `failed: permission` means a permission was not ticked (run `testMail` again),
`failed: quota` or `full` that no more mail goes out today.

## Limits

- A request over 3 MB, an unknown format or an attachment that is not a ZIP file is refused.
- At most 80 mails a day; VAM then says that it was not sent and keeps what the user wrote.
- At most 10 issues a day; further reports arrive as mail only. If GitHub does not answer, the mail says so.
- The address is public, as the plugin is. Someone can send junk to the mailbox; they cannot read anything or mail anyone else, and
  at most 10 of them a day can become issues.

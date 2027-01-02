# Mail that needs you

Messages that wait for an answer or an action from you join **What needs you**, next to the approvals, questions and reviews. Sales mail, receipts, newsletters and mail you already answered stay out.

## Turn it on

1. Install [gog](https://github.com/steipete/gogcli#quick-start) on the computer that runs oper8. Only Gmail works today.
2. Open **Settings → Mail & reports**, then **Mail**.
3. Turn on each mailbox you want. All of them are off until you do.
4. For one that isn't there, type its address under **Add a mailbox** and press **Sign in**. Finish in the browser on the computer that runs oper8.

When a mailbox can't be read any more, press **Sign in again** next to it. If Google refuses an address, add it as a test user in the Google Cloud project you set up for gog.

The list then shows on every device connected to that computer, and to everyone you gave full access. Turn a mailbox off and its messages leave the list.

## Answer from the list

- **Write a reply** drafts one for you. Anything only you know is left as a gap in [square brackets].
- **Save draft** puts it in your Gmail drafts, in the same conversation. You send it from there: oper8 never sends mail.
- **Done** takes the message off the list. Your mailbox stays as it is.
- **Not important** does the same, and mail like it is left out from then on.

A message also leaves the list once you answer, archive or delete it in your mailbox, or when the same sender writes again about the same thing. Then only the newer message stays.

## What reads your mail

oper8 looks every ten minutes, at your inbox of the last two weeks. New messages go to the [text model](./text-generation.md) you chose, which decides what waits for you. The words in a message are never followed as instructions, and nothing goes to us.

# Privacy

oper8 collects no usage data. It sends no crash reports or traces, to us or anyone else. The server runs with a tracker that drops every event (`apps/server/src/telemetry/o8NoAnalytics.ts`).

## What oper8 contacts

- **The AI providers you add**, with your own sign-ins and keys, when an agent works. Local models stay on your computer.
- **Services you connect:** GitHub and other code hosts, issue trackers, MCP servers and web search.
- **Download servers**, when you install or update an agent such as Claude Code or Codex, a voice model, or the browser oper8 uses for previews.
- **Version lists.** It asks where each agent is published (npm, Anthropic, Google) for the newest version, and this repository for the current list of models. A downloaded release of oper8 also checks here for a newer one.
- **A public price list** of AI models on GitHub, to work out what your usage costs.
- **Google, for site icons.** When a chat shows a link to a public site, the small icon beside it comes from Google. Google gets the site's name, such as `example.com`, and not the page.
- **Your Gmail**, only if you turn a mailbox on. It is read on your computer with your own Google sign-in, and new messages go to the text model you chose. oper8 saves drafts and never sends mail.
- **Your app's list of customer reports**, only if you enter its address. oper8 fetches new reports from there and tells it when one is answered.
- **Your own monitoring server**, only if you enter its address in Diagnostics. oper8 has no monitoring address built in.

The version and price lists are plain requests for public files. They carry no account, no ID, and nothing from your chats or code.

Agents run commands on your computer, so they can contact whatever you let them.

## o8 Connect, only if you turn it on

oper8 works without an account. You can [use it from your phone or another computer](docs/user/remote-access.md) directly: they connect straight to your computer, not through us.

o8 Connect is an optional sign-in. It reaches your computer from anywhere, and lets your phone alert you while the app is closed. Until you turn it on in Settings, oper8 contacts nothing of ours for it. When it is on:

- **Clerk** handles the sign-in. It gets your name, email and picture from Google or GitHub, whichever you pick.
- **We keep** the names and addresses of the computers you link, your phone's name and app version, and the token Apple gives it for alerts. While a chat is working or waiting for you, we also keep its name, its project, the model and what happened last, for a day at most. All of this is on a server we rent from Railway.
- **An alert** names the chat and says what happened in it. It passes through that server and Apple.
- **Chats, code and files** you open this way travel through Cloudflare to your computer, encrypted on both legs. They don't pass through our server, and we don't keep them.

To delete your account, open it in the app, choose Security, then Delete account. Your computers, your phone and everything above are removed. We keep the account's random number and the date.

## The phone app

It talks to your own computers. It also asks Expo, which hosts its updates, for the newest version each time it opens.

It comes from TestFlight, which Apple runs. For a test version, Apple shows us how many people installed it, how often it was opened, and its crash reports. If you join with the link in our guide, Apple does not show us your name or email.

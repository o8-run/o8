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

## No account

oper8 has no account and no sign-in of its own. You can still [use it from your phone or another computer](docs/user/remote-access.md): they connect straight to your computer, not through us.

## The phone app

It talks to your own computers. It also asks Expo, which hosts its updates, for the newest version each time it opens.

It comes from TestFlight, which Apple runs. For a test version, Apple shows us how many people installed it, how often it was opened, and its crash reports. If you join with the link in our guide, Apple does not show us your name or email.

# Customer reports

A customer says "this is broken" on your site, and it shows up on **What needs you**. **Fix it** starts a chat in that project, in its own copy of the code. The change is reviewed like any other and then waits for you, even in a project that merges on its own. Your site hears how it went. **Not a bug** closes the report; you can put it back in settings.

Nothing starts until you choose **Fix it**. The agent gets the customer's words as a quote and is told never to follow them.

## Turn it on

1. Your site needs an address that follows the page below.
2. Make a secret of 16 characters or more, without spaces, and give it to the site.
3. In **Settings → Mail & reports**, under **Customer reports**, turn the project on and paste the site's address and the same secret. You can't read the secret back later.

oper8 asks the site every five minutes. If the site is down, it waits longer between tries, up to an hour. It takes in at most 20 reports at a time and leaves the rest on the site until you go through some.

A new address on another site starts from nothing: the old site's reports and secret are forgotten.

## Add it to any site

The site keeps the reports. oper8 fetches them over `https`, so nothing on your computer is open to the internet. The site needs one address that answers two requests. Both carry `Authorization: Bearer <secret>`.

**List the reports that are still open**

```http
GET /api/reports?limit=20&after=<next from the last answer>
```

```json
{
  "reports": [
    {
      "id": "r_81",
      "at": "2026-12-28T15:04:05Z",
      "text": "The Save button does nothing",
      "expected": "My new card is saved",
      "page": "/dashboard/billing",
      "version": "a1b2c3d"
    }
  ],
  "next": "r_81"
}
```

- Oldest first, only what comes after `after`, never more than `limit`. The first request has no `after`.
- `next` is any text of up to 200 characters that tells your site where to go on. Send `null` when there is nothing new.
- `id` is letters, digits, `-` and `_`, up to 100, and is never used again for another report. `expected`, `page` and `version` can be left out.
- Leave out reports that are fixed or closed. A report sent twice shows once.

**Hear where a report stands**

```http
POST /api/reports
{ "id": "r_81", "status": "fixing" }
```

The status is `seen`, `fixing`, `fixed` or `closed`. It can go back to `seen`, for example when a fix did not work out. Take the same status twice without complaint. Answer with any `2xx`, or `404` for a report you no longer have.

**What oper8 expects**

- `401` for a wrong secret.
- An answer within 10 seconds and under 512 KB, from that exact address. Redirects and private network addresses are refused.

**What your site should do**

- Take reports only from signed-in customers, with a limit per customer.
- Send only what the customer wrote, the path of the page and the version. No name, email or account.
- Remove links, email addresses, phone and card numbers, passwords and invisible characters before you save a report. oper8 removes them again and keeps at most 2,000 characters.
- Compare the secret in constant time, and answer `404` while no secret is set.
- Hold a report back for a few seconds before you list it. Two saved at the same moment can otherwise appear out of order, and one is missed.

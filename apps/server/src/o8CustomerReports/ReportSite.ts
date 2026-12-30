/**
 * The only way oper8 talks to a site that sends reports. It goes to the address the owner typed
 * and nowhere else: no redirects, no private addresses, and no answer that is too big or too slow.
 */
import { O8ReportSiteTrouble } from "@oper8/contracts/o8CustomerReports";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { readCapped } from "../mcp/McpServerIcons.ts";
import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";

const MAX_BYTES = 512 * 1024;
const TIMEOUT = "10 seconds";
/** The most a site may send at once, whatever it was asked for. */
const MAX_REPORTS = 50;

/** Where a report stands, as its site hears it. */
export const ToldStatus = Schema.Literals(["seen", "fixing", "fixed", "closed"]);
export type ToldStatus = typeof ToldStatus.Type;

export class ReportSiteFailed extends Schema.TaggedError<ReportSiteFailed>()("ReportSiteFailed", {
  trouble: O8ReportSiteTrouble,
}) {}

/** Private or plain `http:` hosts a test may use. The app allows none. */
export class ReportSiteTestHosts extends Context.Reference<ReadonlyArray<string>>(
  "oper8/o8CustomerReports/ReportSiteTestHosts",
  { defaultValue: () => [] },
) {}

export interface SiteAccess {
  readonly address: string;
  readonly secret: Redacted.Redacted<string>;
}

const Answer = Schema.fromJsonString(
  Schema.Struct({
    reports: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(MAX_REPORTS)),
    next: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))),
  }),
);
const decodeAnswer = Schema.decodeUnknownEffect(Answer);

export class ReportSite extends Context.Service<
  ReportSite,
  {
    /** The address as it will be used, or null when it is not one a site can have. */
    readonly parseAddress: (address: string) => URL | null;
    readonly list: (
      site: SiteAccess,
      page: { readonly after: string | null; readonly limit: number },
    ) => Effect.Effect<typeof Answer.Type, ReportSiteFailed>;
    /** Succeeds too when the site will never take it, such as for a report it no longer has. */
    readonly tell: (
      site: SiteAccess,
      id: string,
      status: ToldStatus,
    ) => Effect.Effect<void, ReportSiteFailed>;
  }
>()("oper8/o8CustomerReports/ReportSite") {}

const isFailed = Schema.is(ReportSiteFailed);
const failed = (trouble: O8ReportSiteTrouble) => new ReportSiteFailed({ trouble });

const troubleOf = (status: number): O8ReportSiteTrouble => {
  if (status === 401 || status === 403) return "wrong-secret";
  if (status === 404 || status === 405) return "not-found";
  return status >= 300 && status < 400 ? "moved" : "unreachable";
};

/** The client errors that say nothing about the one report that was sent. */
const TRY_AGAIN: ReadonlySet<number> = new Set([401, 403, 405, 408, 429]);

const make = Effect.gen(function* () {
  const guard = McpWebhookTransport.make(yield* ReportSiteTestHosts);
  const http = Context.get(yield* Layer.build(guard.layerClient), HttpClient.HttpClient);

  const parseAddress: ReportSite["Service"]["parseAddress"] = (address) => {
    if (!URL.canParse(address)) return null;
    const url = new URL(address);
    const secure =
      url.protocol === "https:" || (url.protocol === "http:" && guard.allowsPlaintext(url));
    return secure && url.username === "" && url.password === "" && url.hash === "" ? url : null;
  };

  const call = Effect.fn("ReportSite.call")(
    function* (site: SiteAccess, request: (url: URL) => HttpClientRequest.HttpClientRequest) {
      const url = parseAddress(site.address);
      if (url === null) return yield* failed("not-found");
      yield* guard.check(url).pipe(
        // A name that does not resolve is a site that is down, not one with a private address.
        Effect.mapError((error) =>
          failed(error.cause === undefined ? "not-public" : "unreachable"),
        ),
      );
      const response = yield* http.execute(
        request(url).pipe(
          HttpClientRequest.bearerToken(site.secret),
          HttpClientRequest.setHeader("accept", "application/json"),
        ),
      );
      const body = yield* readCapped(response.stream, MAX_BYTES);
      return { status: response.status, body };
    },
    Effect.scoped,
    Effect.timeout(TIMEOUT),
    Effect.mapError((error) => (isFailed(error) ? error : failed("unreachable"))),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  );

  return ReportSite.of({
    parseAddress,
    list: Effect.fn("ReportSite.list")(function* (site, { after, limit }) {
      const { status, body } = yield* call(site, (url) => {
        url.searchParams.set("limit", String(limit));
        if (after !== null) url.searchParams.set("after", after);
        return HttpClientRequest.get(url);
      });
      if (status !== 200) return yield* failed(troubleOf(status));
      if (body === undefined) return yield* failed("unclear");
      return yield* decodeAnswer(new TextDecoder().decode(body)).pipe(
        Effect.mapError(() => failed("unclear")),
      );
    }),
    tell: Effect.fn("ReportSite.tell")(function* (site, id, status) {
      const answer = yield* call(site, (url) =>
        HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe({ id, status })),
      );
      if (answer.status >= 200 && answer.status < 300) return;
      if (answer.status < 400 || answer.status >= 500 || TRY_AGAIN.has(answer.status)) {
        return yield* failed(troubleOf(answer.status));
      }
      yield* Effect.logInfo("a site did not take a report's status", { status: answer.status });
    }),
  });
});

export const layer = Layer.effect(ReportSite, make);

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import * as ReportSite from "./ReportSite.ts";

const secret = Redacted.make("a-secret-for-tests");
const page = { after: null, limit: 20 };
const withHosts = (hosts: ReadonlyArray<string>) =>
  ReportSite.layer.pipe(Layer.provide(Layer.succeed(ReportSite.ReportSiteTestHosts, hosts)));

describe("ReportSite", () => {
  it.effect("goes nowhere but the address, and gives up on an answer it should not read", () =>
    Effect.gen(function* () {
      const reached: Array<string> = [];
      const asked = yield* Deferred.make<void>();
      const answer = (path: `/${string}`, reply: HttpServerResponse.HttpServerResponse) =>
        HttpRouter.add(
          "*",
          path,
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            reached.push(`${path} ${request.headers.authorization}`);
            return reply;
          }),
        );
      yield* HttpRouter.serve(
        Layer.mergeAll(
          answer("/moved", HttpServerResponse.redirect("/target")),
          answer("/target", HttpServerResponse.jsonUnsafe({ reports: [] })),
          answer("/big", HttpServerResponse.text(`{"reports":["${"x".repeat(600 * 1024)}"]}`)),
          answer("/page", HttpServerResponse.text("<html>Sign in</html>")),
          answer("/locked", HttpServerResponse.empty({ status: 401 })),
          answer("/broken", HttpServerResponse.empty({ status: 500 })),
          answer("/refuses", HttpServerResponse.empty({ status: 422 })),
          HttpRouter.add(
            "GET",
            "/slow",
            Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never)),
          ),
        ),
        { disableListenLog: true, disableLogger: true },
      ).pipe(Layer.build);
      const { port } = new URL(HttpServer.formatAddress((yield* HttpServer.HttpServer).address));
      const at = (path: string, host = "127.0.0.1") => ({
        address: `http://${host}:${port}${path}`,
        secret,
      });

      yield* Effect.gen(function* () {
        const site = yield* ReportSite.ReportSite;
        const trouble = (path: string) =>
          site.list(at(path), page).pipe(
            Effect.flip,
            Effect.map((error) => error.trouble),
          );
        expect(yield* site.list(at("/target"), page)).toEqual({ reports: [] });
        expect(reached).toEqual(["/target Bearer a-secret-for-tests"]);
        expect(yield* trouble("/moved")).toBe("moved");
        expect(reached.filter((path) => path.startsWith("/target"))).toHaveLength(1);
        expect(yield* trouble("/big")).toBe("unclear");
        expect(yield* trouble("/page")).toBe("unclear");
        expect(yield* trouble("/locked")).toBe("wrong-secret");
        expect(yield* trouble("/nothing-here")).toBe("not-found");
        expect(yield* trouble("/broken")).toBe("unreachable");
        // A site that will never take one report's status must not hold up the others.
        yield* site.tell(at("/refuses"), "r1", "seen");
        yield* site.tell(at("/nothing-here"), "r1", "seen");
        expect((yield* Effect.flip(site.tell(at("/locked"), "r1", "seen"))).trouble).toBe(
          "wrong-secret",
        );

        const slow = yield* Effect.forkChild(trouble("/slow"));
        yield* Deferred.await(asked);
        yield* TestClock.adjust("10 seconds");
        expect(yield* Fiber.join(slow)).toBe("unreachable");
      }).pipe(Effect.provide(withHosts(["127.0.0.1"])));

      // As the app runs it, nothing private is asked, whatever the site is called.
      const before = reached.length;
      yield* Effect.gen(function* () {
        const site = yield* ReportSite.ReportSite;
        expect(yield* Effect.flip(site.list(at("/target"), page))).toMatchObject({
          trouble: "not-found",
        });
        for (const address of [
          `https://localhost:${port}/`,
          "https://[::1]/",
          "https://10.0.0.8/",
        ]) {
          expect((yield* Effect.flip(site.list({ address, secret }, page))).trouble).toBe(
            "not-public",
          );
        }
        for (const address of [
          "http://shop.example/",
          "https://a:b@shop.example/",
          "file:///etc",
        ]) {
          expect(site.parseAddress(address)).toBeNull();
        }
      }).pipe(Effect.provide(withHosts([])));
      expect(reached).toHaveLength(before);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
  );
});

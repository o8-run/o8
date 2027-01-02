import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8MailState } from "@oper8/contracts/o8Mail";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Mail } from "../../state/o8Mail";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

const GOG_SETUP = "https://github.com/steipete/gogcli#quick-start";

function O8MailSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const { data } = useEnvironmentQuery(
    environmentId === null ? null : o8Mail.live({ environmentId, input: {} }),
    m,
  );
  const setAccount = useAtomCommand(o8Mail.setAccount, { label: "oper8 mail account" });
  if (environmentId === null) return null;

  const turn = async (email: string, on: boolean) => {
    const result = await setAccount({ environmentId, input: { email, on } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change this mailbox`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsSection
      id="mail"
      title={gt`Mail`}
      description={gt`Mail that waits for you joins What needs you, on every device you connected. Your text model reads new messages. Nothing is ever sent for you.`}
    >
      {data?.ready === false ? (
        <SettingsRow
          title={gt`Connect Gmail`}
          description={gt`oper8 reads Gmail through gog, a free tool that keeps your sign-in on this computer. Your mailboxes show up here once you are signed in.`}
          control={
            <Button
              size="sm"
              variant="outline"
              render={<a href={GOG_SETUP} target="_blank" rel="noopener noreferrer" />}
            >
              {gt`Set up gog`}
            </Button>
          }
        />
      ) : (
        <>
          {(data?.accounts ?? []).map((account) => (
            <Mailbox
              key={account.email}
              environmentId={environmentId}
              account={account}
              onTurn={(on) => void turn(account.email, on)}
            />
          ))}
          {data ? <AddMailbox environmentId={environmentId} /> : null}
        </>
      )}
    </SettingsSection>
  );
}

/** Google asks the owner in the browser of the computer that runs oper8. */
function useSignIn(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const addAccount = useAtomCommand(o8Mail.addAccount, {
    label: "oper8 mail sign-in",
    reportFailure: false,
  });
  const [signingIn, setSigningIn] = useState(false);
  const stopRef = useRef<AbortController | null>(null);

  const signIn = async (email: string): Promise<boolean> => {
    const stop = new AbortController();
    stopRef.current = stop;
    setSigningIn(true);
    const result = await addAccount({ environmentId, input: { email } }, { signal: stop.signal });
    setSigningIn(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not sign in to this mailbox`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
    return result._tag === "Success";
  };
  return { signingIn, signIn, stop: () => stopRef.current?.abort() };
}

function StopSignIn(props: { readonly onStop: () => void }) {
  const gt = useGT();
  return (
    <Button size="sm" variant="outline" onClick={props.onStop}>
      {gt`Cancel`}
    </Button>
  );
}

function Mailbox(props: {
  readonly environmentId: EnvironmentId;
  readonly account: O8MailState["accounts"][number];
  readonly onTurn: (on: boolean) => void;
}) {
  const gt = useGT();
  const { email, on, failing } = props.account;
  const { signingIn, signIn, stop } = useSignIn(props.environmentId);
  const broken = on && failing;
  return (
    <SettingsRow
      title={email}
      description={
        signingIn
          ? gt`Finish the sign-in in the browser on the computer that runs oper8.`
          : broken
            ? gt`This mailbox could not be read. It is tried again every ten minutes. If that keeps failing, sign in again.`
            : undefined
      }
      control={
        <div className="flex items-center gap-3">
          {signingIn ? (
            <StopSignIn onStop={stop} />
          ) : broken ? (
            <Button size="sm" variant="outline" onClick={() => void signIn(email)}>
              {gt`Sign in again`}
            </Button>
          ) : null}
          <Switch
            aria-label={gt`Show mail from ${{ email }}`}
            checked={on}
            onCheckedChange={(checked) => props.onTurn(Boolean(checked))}
          />
        </div>
      }
    />
  );
}

function AddMailbox(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [email, setEmail] = useState("");
  const { signingIn, signIn, stop } = useSignIn(props.environmentId);
  return (
    <SettingsRow
      title={gt`Add a mailbox`}
      description={
        signingIn
          ? gt`Finish the sign-in in the browser on the computer that runs oper8.`
          : gt`Any Gmail or Google Workspace address. Google opens in the browser on the computer that runs oper8.`
      }
      control={
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void signIn(email.trim()).then((done) => done && setEmail(""));
          }}
        >
          <Input
            type="email"
            size="compact"
            className="w-48"
            value={email}
            disabled={signingIn}
            required
            autoComplete="off"
            placeholder="name@gmail.com"
            aria-label={gt`Address of the mailbox`}
            onChange={(event) => setEmail(event.target.value)}
          />
          {signingIn ? (
            <StopSignIn onStop={stop} />
          ) : (
            <Button type="submit" size="sm" variant="outline">
              {gt`Sign in`}
            </Button>
          )}
        </form>
      }
    />
  );
}

export const O8MailWebFeature = defineO8WebFeature({
  id: "o8.mail",
  settings: { page: "/settings/inbox", section: O8MailSettingsSection },
});

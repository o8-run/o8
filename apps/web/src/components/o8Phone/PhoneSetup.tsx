import { toServerClock } from "@oper8/client-runtime/clock";
import { errorDisplayMessage, thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  createdPairingLinkEnded,
  isTailscaleHttpsEndpoint,
  resolveDirectPairingUrl,
  selectPairingEndpoint,
} from "@oper8/client-runtime/environment-access";
import { rereadAuthAccess } from "@oper8/client-runtime/state/auth";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import {
  type AuthAccessSnapshot,
  AuthAccessWriteScope,
  AuthStandardClientScopes,
} from "@oper8/contracts/auth";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { defineO8WebFeature } from "../../o8/webFeature";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { authEnvironment } from "../../state/auth";
import { desktopNetworkAccessStateAtom } from "../../state/desktopNetworkAccess";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";
import { reopenAfterRestart, usePhoneSetup } from "./phoneSetupStore";

const PHONE_APP_NAME = "o8";
/** Our page: it opens TestFlight on an iPhone and the phone guide anywhere else. */
const PHONE_APP_URL = "https://o8.run/phone";
const PHONE_GUIDE_URL = "https://github.com/o8-run/oper8/blob/main/docs/user/remote-access.md";

const close = () => usePhoneSetup.setState({ open: false });

function Step(props: {
  readonly title: string;
  readonly description: ReactNode;
  readonly children?: ReactNode;
  readonly footer: ReactNode;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription>{props.description}</DialogDescription>
      </DialogHeader>
      {props.children ? (
        <DialogPanel>
          <div className="flex flex-col items-center gap-4 text-center text-sm text-muted-foreground">
            {props.children}
          </div>
        </DialogPanel>
      ) : null}
      <DialogFooter variant="bare">{props.footer}</DialogFooter>
    </>
  );
}

function Code({ value, title }: { readonly value: string; readonly title: string }) {
  return (
    <div className="rounded-xl bg-white p-2">
      <QRCodeSvg value={value} size={208} level="M" marginSize={2} title={title} />
    </div>
  );
}

function GetTheApp() {
  const gt = useGT();
  return (
    <Step
      title={gt`Get the app on your phone`}
      description={gt`Scan this with your iPhone. The app is called ${{ app: PHONE_APP_NAME }}.`}
      footer={
        <Button onClick={() => usePhoneSetup.setState({ step: "code" })}>
          <T>I have the app</T>
        </Button>
      }
    >
      <Code value={PHONE_APP_URL} title={gt`Get the phone app`} />
      <p>
        <T>On Android, skip this. The next code opens oper8 in your phone's browser.</T>
      </p>
    </Step>
  );
}

function OpenTheNetwork() {
  const gt = useGT();
  const m = useMessages();
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setRestarting(true);
    setError(null);
    reopenAfterRestart(true);
    try {
      await window.desktopBridge?.setServerExposureMode("network-accessible");
    } catch (failure) {
      reopenAfterRestart(false);
      setRestarting(false);
      setError(
        failure instanceof Error
          ? (thrownErrorMessage(failure, m) ?? failure.message)
          : gt`Failed to update network exposure.`,
      );
    }
  };
  return (
    <Step
      title={gt`Let your phone reach this computer`}
      description={gt`Your phone connects straight to it, with no account. Nothing gets in without a code from you. oper8 restarts, then this window comes back.`}
      footer={
        <Button disabled={restarting} onClick={() => void open()}>
          {restarting ? gt`Restarting…` : gt`Turn on and restart`}
        </Button>
      }
    >
      {error ? <p className="text-destructive">{error}</p> : null}
    </Step>
  );
}

interface PhoneCode {
  readonly id: string;
  readonly credential: string;
  readonly expiresAt: string;
  readonly staleSnapshot: AuthAccessSnapshot | null;
}

function ScanTheCode(props: {
  readonly environmentId: EnvironmentId;
  readonly endpointUrl: string;
  readonly overTailscale: boolean;
  readonly access: AuthAccessSnapshot;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const createCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const [code, setCode] = useState<PhoneCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const nowMs = toServerClock(environmentId, useNowSecond(!connected));

  const make = async () => {
    setError(null);
    setCode(null);
    const result = await createCredential({
      environmentId,
      input: {
        label: gt`Phone`,
        scopes: AuthStandardClientScopes.filter((scope) =>
          readEnvironmentScope(environmentId, scope),
        ),
      },
    });
    if (result._tag === "Success") {
      const { id, credential, expiresAt } = result.value;
      setCode({
        id,
        credential,
        expiresAt: DateTime.formatIso(expiresAt),
        staleSnapshot: rereadAuthAccess(
          appAtomRegistry,
          authEnvironment.accessChanges({ environmentId, input: null }),
        ),
      });
    } else if (!isAtomCommandInterrupted(result)) {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Failed to create pairing URL.`,
      );
    }
  };
  const started = useRef(false);
  const start = useEffectEvent(() => {
    if (started.current) return;
    started.current = true;
    void make();
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- asks the server for a code when the step appears, which after a restart no click does
  useEffect(() => start(), []);

  const expired = code !== null && Date.parse(code.expiresAt) <= nowMs;
  // A code leaves the server's list when it is used; an old one also ends, so check that first.
  if (code && !connected && !expired && createdPairingLinkEnded(code, props.access, nowMs)) {
    setConnected(true);
  }

  if (connected) {
    return (
      <Step
        title={gt`Your phone is connected`}
        description={gt`Your projects and chats are on it now. This computer has to be on, with oper8 open.`}
        footer={
          <Button onClick={close}>
            <T>Done</T>
          </Button>
        }
      >
        <CheckIcon aria-hidden className="size-10 text-success-foreground" />
      </Step>
    );
  }
  return (
    <Step
      title={gt`Scan this in the app`}
      description={gt`Tap Connect to your computer, or Add environment, then Scan QR code.`}
      footer={
        <>
          <Button
            variant="ghost-muted"
            render={<a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer" />}
          >
            <T>Use it away from home</T>
          </Button>
          {expired || error ? (
            <Button onClick={() => void make()}>
              <T>New code</T>
            </Button>
          ) : null}
        </>
      }
    >
      {error ? (
        <p className="text-destructive">{error}</p>
      ) : expired ? (
        <p>
          <T>That code ran out. Make a new one.</T>
        </p>
      ) : (
        <>
          {code ? (
            <Code
              value={resolveDirectPairingUrl(props.endpointUrl, code.credential)}
              title={gt`Code to connect your phone`}
            />
          ) : (
            <div className="size-56" />
          )}
          <p>
            {props.overTailscale
              ? gt`Works once, for five minutes. Your phone has to have Tailscale on.`
              : gt`Works once, for five minutes. Your phone has to be on the same Wi-Fi as this computer.`}
          </p>
        </>
      )}
    </Step>
  );
}

function ConnectThePhone() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const network = useEnvironmentQuery(desktopNetworkAccessStateAtom, m);
  const access = useEnvironmentQuery(
    environmentId === null ? null : authEnvironment.accessChanges({ environmentId, input: null }),
    m,
  );
  // After a restart this window is up before the app knows its own permissions, and a code asked
  // for with none is refused.
  const canMakeCode = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const preferred = useUiStateStore((state) => state.defaultAdvertisedEndpointKey);
  const exposure = network.data?.serverExposureState;
  if (exposure && exposure.mode !== "network-accessible") return <OpenTheNetwork />;

  const endpoint = selectPairingEndpoint(
    (network.data?.advertisedEndpoints ?? []).filter(
      (candidate) => candidate.reachability !== "loopback" && !isTailscaleHttpsEndpoint(candidate),
    ),
    preferred,
  );
  const endpointUrl = endpoint?.httpBaseUrl ?? exposure?.endpointUrl;
  if (environmentId !== null && canMakeCode && access.data?.type === "snapshot" && endpointUrl) {
    return (
      <ScanTheCode
        environmentId={environmentId}
        endpointUrl={endpointUrl}
        overTailscale={endpoint?.id.startsWith("tailscale-ip:") ?? false}
        access={access.data.payload}
      />
    );
  }
  const problem = network.error ?? access.error;
  const offline = exposure !== undefined && !endpointUrl;
  return (
    <Step
      title={gt`Scan this in the app`}
      description={
        problem ??
        (offline
          ? gt`This computer is not on a network. Connect it to Wi-Fi, then open this again.`
          : gt`Getting your code ready…`)
      }
      footer={
        problem || offline ? (
          <Button variant="outline" onClick={close}>
            <T>Close</T>
          </Button>
        ) : null
      }
    />
  );
}

function PhoneSetupHost() {
  const { open, step } = usePhoneSetup();
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => usePhoneSetup.setState({ open: next })}>
      <DialogContent ref={popupRef} initialFocus={popupRef} className="max-w-sm">
        {step === "app" ? <GetTheApp /> : <ConnectThePhone />}
      </DialogContent>
    </Dialog>
  );
}

export const O8PhoneSetupWebFeature = defineO8WebFeature({
  id: "phone-setup",
  host: PhoneSetupHost,
});

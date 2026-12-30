import {
  describeO8Review,
  o8ReviewFactKey,
  type O8ReviewFact,
} from "@oper8/client-runtime/o8-reviews";
import { O8_ASK_ALLOW, o8AskIsHeld } from "@oper8/client-runtime/state/o8-ask-question";
import { o8ReportWords } from "@oper8/client-runtime/state/o8-customer-reports";
import {
  type O8Need,
  type O8NeedOf,
  o8QuestionTitle,
} from "@oper8/client-runtime/state/o8-needs-you";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@oper8/client-runtime/state/pending-user-input";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  type ThreadUserInputQuestion,
} from "@oper8/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, AuthTerminalOperateScope } from "@oper8/contracts/auth";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8MailVerdict } from "@oper8/contracts/o8Mail";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CircleAlertIcon, ClockIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useO8Ask } from "../../state/o8Ask";
import { o8CustomerReports } from "../../state/o8CustomerReports";
import { o8Mail } from "../../state/o8Mail";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { ApprovalText } from "../chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "../chat/PushHooksApprovalDetails";
import { AskFacts } from "../o8Ask/AskFacts";
import { useAskWords } from "../o8Ask/askText";
import { useStillHere } from "../o8SetAside/useStillHere";
import { DismissReview, useReviewActions, useReviewerName } from "../o8/O8ReviewCard";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { ReviewPictures } from "../o8/ReviewPictures";
import { useJobDetail, useStoppedText } from "../o8JobLine/jobText";
import { useLineCommands } from "../o8JobLine/useLineCommands";
import { useWorked } from "../o8/useWorked";
import { Button } from "../ui/button";
import { answerClassName, HoldAnswer, HoldButton } from "../ui/hold-button";
import { Textarea } from "../ui/textarea";

export interface NeedBodyProps<Kind extends O8Need["kind"]> extends ReviewOpens {
  readonly need: O8NeedOf<Kind>;
  /** The owner answered; says what they did. */
  readonly onDone: (did: string) => void;
}

/** Enter presses the button that carries this. */
const MAIN = { "data-needs-main": "" };

function Actions(props: { readonly children: ReactNode }) {
  return <div className="-mr-2.5 flex flex-wrap items-center gap-2 pt-1">{props.children}</div>;
}

function Leads(props: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <Button size="sm" variant="ghost-muted" onClick={props.onClick}>
      {props.children}
    </Button>
  );
}

const FACT: Record<
  O8ReviewFact["tone"],
  { readonly Icon: typeof CheckIcon; readonly look: string }
> = {
  good: { Icon: CheckIcon, look: "text-success-foreground" },
  waits: { Icon: ClockIcon, look: "text-warning-foreground" },
  bad: { Icon: CircleAlertIcon, look: "text-destructive-foreground" },
  small: { Icon: CircleAlertIcon, look: "text-muted-foreground" },
};

function Fact(props: { readonly is: keyof typeof FACT; readonly children: ReactNode }) {
  const { Icon, look } = FACT[props.is];
  return (
    <li className="flex gap-2 text-sm leading-5">
      <Icon aria-hidden className={cn("mt-0.75 size-3.5 shrink-0", look)} />
      <span className="min-w-0 break-words" dir="auto">
        {props.children}
      </span>
    </li>
  );
}

/** A fact about a review in words. */
function useFactWords(reviewer: string) {
  const gt = useGT();
  return (fact: O8ReviewFact): string => {
    switch (fact.says) {
      case "test":
        switch (fact.outcome) {
          case null:
            return gt`Its test is still running`;
          case "passed":
            return gt`Its test passed on the newest version`;
          case "conflict":
            return gt`It conflicts with the newest version of the project`;
          case "timed-out":
            return gt`Its test did not finish in time`;
          case "could-not-run":
            return gt`Its test could not run here`;
          default:
            return gt`It did not pass its test`;
        }
      case "breaks-noticed":
        return gt`${plural(
          { count: fact.count },
          {
            one: part`Its tests caught a mistake made on purpose`,
            other: part`Its tests caught ${{ count: fact.count }} mistakes made on purpose`,
          },
        )}`;
      case "break-missed":
        return gt`Its tests missed a mistake made on purpose: ${{ what: fact.what }}`;
      case "found": {
        const { found, fixed } = fact;
        return found === 0
          ? gt`${{ reviewer }} found nothing to fix`
          : fixed === found
            ? gt`${plural(
                { count: found },
                {
                  one: part`${{ reviewer }} found ${{ count: found }} problem, and it is fixed`,
                  other: part`${{ reviewer }} found ${{ count: found }} problems, all fixed`,
                },
              )}`
            : gt`${plural(
                { count: found },
                {
                  one: part`${{ reviewer }} found ${{ count: found }} problem, ${{ fixed }} fixed`,
                  other: part`${{ reviewer }} found ${{ count: found }} problems, ${{ fixed }} fixed`,
                },
              )}`;
      }
      case "open":
        return fact.title;
      case "more-open":
        return gt`and ${{ count: fact.count }} more`;
      case "asked": {
        const met =
          fact.met === "partly" ? gt`Does part of what you asked` : gt`Does not do what you asked`;
        return fact.note === "" ? met : `${met}: ${fact.note}`;
      }
      case "repair": {
        const failed =
          fact.kind === "conflict"
            ? gt`Its author could not settle a conflict`
            : gt`Its author could not fix a failed check`;
        return fact.how === null ? failed : `${failed}: ${fact.how}`;
      }
      case "reason":
        return fact.text;
    }
  };
}

function ReviewNeed(props: NeedBodyProps<"review">) {
  const { need, onDone } = props;
  const { environmentId, loop } = need;
  const gt = useGT();
  const actions = useReviewActions(environmentId, loop);
  const reviewer = useReviewerName(environmentId, loop) ?? gt`The reviewer`;
  const { note, setNote } = actions;

  const factWords = useFactWords(reviewer);
  const { waiting, risk, summary, facts, chat } = describeO8Review(loop);
  const clean = risk === null;

  const merged = async (options?: { readonly confirmed: boolean }) => {
    const status = await actions.approve(options);
    if (status === null) return;
    onDone(
      status === "merged"
        ? gt`Merged`
        : status === "fixing"
          ? gt`Not merged yet, its author settles a conflict first`
          : status === "reviewing"
            ? gt`Not merged yet, it changed and is reviewed again`
            : status === "merging"
              ? gt`Merges once its host lets it`
              : gt`Not merged`,
    );
  };
  const sendBack = async () => {
    if (await actions.sendBack()) onDone(gt`Sent back`);
  };

  return (
    <>
      {summary === "" ? null : (
        <p className="text-sm leading-5 text-muted-foreground" dir="auto">
          {summary}
        </p>
      )}
      <ul className="flex flex-col gap-1.5">
        {facts.map((fact) => (
          <Fact key={o8ReviewFactKey(fact)} is={fact.tone}>
            {factWords(fact)}
            {fact.says !== "reason" || fact.details === "" ? null : (
              <span className="mt-0.5 line-clamp-3 text-xs leading-4 text-muted-foreground">
                {fact.details}
              </span>
            )}
          </Fact>
        ))}
      </ul>
      <ReviewPictures environmentId={environmentId} loop={loop} />
      {note === null ? null : (
        <Textarea
          autoFocus
          aria-label={
            loop.reviewOnly === true ? gt`Note for the reviewer` : gt`Note for the author`
          }
          placeholder={gt`What should change? You can leave this empty.`}
          rows={2}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
      )}
      <Actions>
        {clean ? (
          <HoldButton
            key={loop.headSha}
            size="sm"
            label={gt`Hold to merge`}
            question={actions.mergeQuestion}
            disabled={!actions.canApprove}
            {...MAIN}
            onHeld={() => void merged({ confirmed: true })}
          />
        ) : null}
        <Button
          size="sm"
          variant={clean ? "outline" : "default"}
          disabled={!actions.canSendBack}
          {...(clean ? {} : MAIN)}
          onClick={() => (note === null ? setNote("") : void sendBack())}
        >
          {note !== null ? gt`Send` : loop.reviewOnly === true ? gt`Review again` : gt`Send back`}
        </Button>
        {waiting && !clean ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!actions.canApprove}
            onClick={() => void merged()}
          >
            {gt`Merge anyway`}
          </Button>
        ) : null}
        {loop.status === "failed" ? (
          <DismissReview environmentId={environmentId} loop={loop} />
        ) : null}
        <div className="ml-auto flex">
          <Leads
            onClick={() =>
              props.onOpenPullRequest({
                environmentId,
                threadId: null,
                projectId: loop.projectId,
                host: loop.host,
                repository: loop.repository,
                number: loop.number,
                url: loop.url,
              })
            }
          >
            {gt`See the change`}
          </Leads>
          {clean || chat === null ? null : (
            <Leads onClick={() => props.onOpenThread(environmentId, chat)}>
              {gt`Open the chat`}
            </Leads>
          )}
        </div>
      </Actions>
    </>
  );
}

function OpenChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpenThread: ReviewOpens["onOpenThread"];
}) {
  return (
    <div className="ml-auto">
      <Leads onClick={() => props.onOpenThread(props.environmentId, props.threadId)}>
        <T>Open the chat</T>
      </Leads>
    </div>
  );
}

function ApprovalNeed(props: NeedBodyProps<"approval">) {
  const { need, onDone } = props;
  const { approval, thread } = need;
  const gt = useGT();
  const m = useMessages();
  const worked = useWorked();
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const live = approval.responseCapability === "live";
  return (
    <>
      <div className="flex flex-col gap-1.5 text-sm">
        {approval.pushHooks ? (
          <>
            <p>{m(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
            <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
          </>
        ) : (
          <ApprovalText
            text={approval.detail || approval.requestKind}
            className="rounded-md bg-accent/60 px-2.5 py-1.5"
          />
        )}
        {[
          approval.appName,
          approval.reason,
          approval.fullAccessOverride &&
            fullAccessOverrideExplanation(approval.fullAccessOverride, m),
        ].map((line) =>
          line ? (
            <p key={line} className="leading-5 text-muted-foreground" dir="auto">
              {line}
            </p>
          ) : null,
        )}
        {live ? null : (
          <p className="text-warning-foreground">
            <T>The agent that asked is no longer running. Open the chat to carry on.</T>
          </p>
        )}
      </div>
      <Actions>
        <ComposerPendingApprovalActions
          environmentId={thread.environmentId}
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={live}
          disabled={!allowed}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (responding) return;
            setResponding(true);
            const result = await respond({
              environmentId: thread.environmentId,
              input: { threadId: thread.threadId, requestId, decision },
            });
            setResponding(false);
            if (worked(gt`Could not answer`, result)) {
              onDone(decision === "decline" || decision === "cancel" ? gt`Said no` : gt`Allowed`);
            }
          }}
        />
        <OpenChat {...thread} onOpenThread={props.onOpenThread} />
      </Actions>
    </>
  );
}

function Question(props: {
  readonly question: ThreadUserInputQuestion;
  readonly requestId: string;
  readonly titled: boolean;
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly writing: boolean;
  readonly onPick: (value: string) => void;
  readonly onWrite: (text: string) => void;
}) {
  const { question, draft } = props;
  const gt = useGT();
  const ask = useO8Ask(props.requestId);
  const askWords = useAskWords();
  return (
    <div className={cn("flex flex-col", ask === undefined ? "gap-2" : "gap-3")}>
      {ask !== undefined ? (
        <AskFacts action={ask.action} titled />
      ) : props.titled ? null : (
        <ChatMarkdown text={question.question} cwd={undefined} lineBreaks className="text-sm" />
      )}
      {question.options.length === 0 ? null : (
        <div className="grid gap-2 sm:grid-cols-2">
          {question.options.map((option) => {
            const value = option.value ?? option.label;
            const picked = isPendingUserInputOptionSelected(question, draft, value);
            const help =
              (ask === undefined ? null : askWords.answerHelp(option.label)) ?? option.description;
            if (ask !== undefined && option.label === O8_ASK_ALLOW && o8AskIsHeld(ask.action)) {
              return (
                <HoldAnswer
                  key={value}
                  label={askWords.holdToAllow}
                  question={askWords.allowQuestion(ask.action)}
                  disabled={props.disabled}
                  picked={picked}
                  stacked
                  onHeld={() => props.onPick(value)}
                >
                  <span aria-hidden className="text-xs leading-4 text-muted-foreground" dir="auto">
                    {help}
                  </span>
                </HoldAnswer>
              );
            }
            return (
              <button
                key={value}
                type="button"
                aria-pressed={picked}
                disabled={props.disabled}
                className={answerClassName({ picked, stacked: true })}
                onClick={() => props.onPick(value)}
              >
                <span className="text-sm" dir="auto">
                  {ask === undefined ? option.label : askWords.answer(option.label)}
                </span>
                {help === option.label ? null : (
                  <span className="text-xs leading-4 text-muted-foreground" dir="auto">
                    {help}
                  </span>
                )}
                {option.preview === undefined ? null : (
                  <ChatMarkdown
                    text={option.preview}
                    cwd={undefined}
                    className="mt-1 max-h-40 w-full overflow-hidden text-xs"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
      {props.writing || question.options.length === 0 ? (
        <Textarea
          autoFocus={props.writing}
          aria-label={gt`Your answer`}
          placeholder={gt`Your answer`}
          rows={2}
          disabled={props.disabled}
          value={draft?.customAnswer ?? question.initialAnswer ?? ""}
          onChange={(event) => props.onWrite(event.currentTarget.value)}
        />
      ) : null}
    </div>
  );
}

function QuestionNeed(props: NeedBodyProps<"question">) {
  const { need, onDone } = props;
  const { request, thread } = need;
  const { questions } = request;
  const gt = useGT();
  const worked = useWorked();
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [writing, setWriting] = useState(false);
  const [sending, setSending] = useState(false);
  const live = request.responseCapability !== "not_resumable";
  const disabled = !allowed || !live || sending;
  const [only] = questions;
  // One question with one answer needs no second click.
  const picksAtOnce = questions.length === 1 && only?.multiSelect === false;
  const canWrite = questions.some(
    ({ allowCustomAnswer, options }) => allowCustomAnswer !== false && options.length > 0,
  );
  const answers = buildPendingUserInputAnswers(questions, drafts);

  const send = async (what: Record<string, PendingUserInputAnswer>) => {
    if (disabled) return;
    setSending(true);
    const result = await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId: request.requestId, answers: what },
    });
    setSending(false);
    if (worked(gt`Could not send your answer`, result)) onDone(gt`Answered`);
  };
  const drop = async () => {
    setSending(true);
    const result = await dismiss({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId: request.requestId },
    });
    setSending(false);
    if (worked(gt`Could not drop the question`, result)) onDone(gt`Dropped`);
  };

  return (
    <>
      {request.setAside ? (
        <p className="text-sm leading-5 text-muted-foreground">
          <T>Set aside. The agent went on without it and picks it up when you answer.</T>
        </p>
      ) : null}
      {questions.map((question) => (
        <Question
          key={question.id}
          question={question}
          requestId={request.requestId}
          titled={o8QuestionTitle(request) !== null}
          draft={drafts[question.id]}
          disabled={disabled}
          writing={writing && question.allowCustomAnswer !== false}
          onPick={(value) => {
            const draft = togglePendingUserInputOptionSelection(
              question,
              drafts[question.id],
              value,
            );
            const next = { ...drafts, [question.id]: draft };
            setDrafts(next);
            if (!picksAtOnce) return;
            const picked = buildPendingUserInputAnswers(questions, next);
            if (picked !== null) void send(picked);
          }}
          onWrite={(text) =>
            setDrafts({
              ...drafts,
              [question.id]: setPendingUserInputCustomAnswer(question, drafts[question.id], text),
            })
          }
        />
      ))}
      {live ? null : (
        <p className="text-sm text-warning-foreground">
          <T>The agent that asked is no longer running. Open the chat to carry on.</T>
        </p>
      )}
      <Actions>
        {picksAtOnce && !writing && only.options.length > 0 ? null : (
          <Button
            size="sm"
            disabled={disabled || answers === null}
            {...MAIN}
            onClick={() => answers !== null && void send(answers)}
          >
            {gt`Send`}
          </Button>
        )}
        {canWrite && !writing ? (
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => setWriting(true)}>
            {gt`Say something else`}
          </Button>
        ) : null}
        {request.setAside ? (
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={!allowed || sending}
            onClick={() => void drop()}
          >
            {gt`Drop it`}
          </Button>
        ) : null}
        <OpenChat {...thread} onOpenThread={props.onOpenThread} />
      </Actions>
    </>
  );
}

function ChatNeed(props: NeedBodyProps<"chat">) {
  const { waitsFor, thread } = props.need;
  return (
    <>
      {waitsFor.map((what) => (
        <p key={what} className="text-sm leading-5" dir="auto">
          {what}
        </p>
      ))}
      <Actions>
        <Button
          size="sm"
          {...MAIN}
          onClick={() => props.onOpenThread(thread.environmentId, thread.threadId)}
        >
          <T>Open the chat</T>
        </Button>
      </Actions>
    </>
  );
}

function JobNeed(props: NeedBodyProps<"job">) {
  const { need, onDone } = props;
  const { environmentId, projectId, job } = need;
  const gt = useGT();
  const commands = useLineCommands(environmentId);
  const detail = useJobDetail()(job, { next: false, paused: false });
  const [busy, setBusy] = useState(false);
  const steer = async (type: "retry" | "skip", did: string) => {
    setBusy(true);
    const done = await commands.steer({ projectId, move: { type, jobId: job.id } });
    setBusy(false);
    if (done) onDone(did);
  };
  const { threadId } = job;
  return (
    <>
      <p className="text-sm leading-5 break-words" dir="auto">
        {detail}
      </p>
      <Actions>
        {job.existing ? null : (
          <Button
            size="sm"
            disabled={busy || !commands.allowed}
            {...MAIN}
            onClick={() => void steer("retry", gt`Trying again`)}
          >
            {gt`Try again`}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !commands.allowed}
          onClick={() => void steer("skip", gt`Skipped`)}
        >
          {gt`Skip it`}
        </Button>
        {threadId === null ? null : (
          <OpenChat
            environmentId={environmentId}
            threadId={threadId}
            onOpenThread={props.onOpenThread}
          />
        )}
      </Actions>
    </>
  );
}

function ReportNeed(props: NeedBodyProps<"report">) {
  const { need, onDone } = props;
  const { environmentId, report } = need;
  const { projectId, id, threadId } = report;
  const gt = useGT();
  const worked = useWorked();
  const stopped = useStoppedText();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const command = useAtomCommand(o8CustomerReports.move, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const { rest } = o8ReportWords(report);
  const move = async (to: "fix" | "close", did: string) => {
    setBusy(true);
    const result = await command({ environmentId, input: { projectId, id, move: to } });
    setBusy(false);
    if (worked(gt`Could not change the report`, result)) onDone(did);
  };
  return (
    <>
      {rest === null ? null : (
        <p className="text-sm leading-5 break-words whitespace-pre-line" dir="auto">
          {rest}
        </p>
      )}
      {report.expected === null ? null : (
        <div className="text-sm leading-5">
          <p className="text-xs text-muted-foreground">{gt`What they expected`}</p>
          <p className="break-words whitespace-pre-line" dir="auto">
            {report.expected}
          </p>
        </div>
      )}
      {report.stopped === null ? null : (
        <ul>
          <Fact is="bad">{stopped(report)}</Fact>
        </ul>
      )}
      <Actions>
        <Button
          size="sm"
          disabled={busy || !allowed}
          {...MAIN}
          onClick={() => void move("fix", gt`Being fixed`)}
        >
          {gt`Fix it`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !allowed}
          onClick={() => void move("close", gt`Not a bug`)}
        >
          {gt`Not a bug`}
        </Button>
        {threadId === null ? null : (
          <OpenChat
            environmentId={environmentId}
            threadId={threadId}
            onOpenThread={props.onOpenThread}
          />
        )}
      </Actions>
    </>
  );
}

/** One message: a reply is written here, and sent by the owner from their own mail. */
function MailNeed(props: NeedBodyProps<"mail">) {
  const { need, onDone } = props;
  const { environmentId, item } = need;
  const gt = useGT();
  const worked = useWorked();
  const allowed = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const answer = useAtomCommand(o8Mail.answer, { reportFailure: false });
  const writeReply = useAtomCommand(o8Mail.draft, { reportFailure: false });
  const saveReply = useAtomCommand(o8Mail.saveDraft, { reportFailure: false });
  const [reply, setReply] = useState<string | null>(null);
  const [step, setStep] = useState<"writing" | "saving" | "saved" | null>(null);
  const [answering, setAnswering] = useState(false);
  const busy = answering || step === "writing" || step === "saving";
  const input = { itemId: item.id };

  const say = async (verdict: O8MailVerdict, did: string) => {
    setAnswering(true);
    const result = await answer({ environmentId, input: { ...input, verdict } });
    setAnswering(false);
    if (worked(gt`Could not change this`, result)) onDone(did);
  };
  const write = async () => {
    setStep("writing");
    const result = await writeReply({ environmentId, input });
    setStep(null);
    if (worked(gt`Could not write a reply`, result) && result._tag === "Success") {
      setReply(result.value.text);
    }
  };
  const save = async (text: string) => {
    setStep("saving");
    const result = await saveReply({ environmentId, input: { ...input, text } });
    setStep(worked(gt`Could not save the reply`, result) ? "saved" : null);
  };
  const link = <a href={item.url} target="_blank" rel="noopener noreferrer" />;

  return (
    <>
      <div className="flex flex-col gap-1.5 text-sm leading-5" dir="auto">
        {item.subject === "" ? null : <p className="font-medium break-words">{item.subject}</p>}
        <p className="line-clamp-10 break-words whitespace-pre-line text-muted-foreground">
          {item.text}
        </p>
      </div>
      {reply === null || step === "saved" ? null : (
        <Textarea
          autoFocus
          aria-label={gt`Your reply`}
          rows={5}
          disabled={busy}
          value={reply}
          onChange={(event) => setReply(event.currentTarget.value)}
        />
      )}
      {step === "saved" ? (
        <ul>
          <Fact is="good">{gt`Your reply is in your drafts. Send it from there.`}</Fact>
        </ul>
      ) : null}
      <Actions>
        {step === "saved" ? (
          <Button size="sm" render={link} {...MAIN}>
            {gt`Open the mail`}
          </Button>
        ) : reply === null ? (
          <Button size="sm" disabled={busy || !allowed} {...MAIN} onClick={() => void write()}>
            {step === "writing" ? gt`Writing a reply…` : gt`Write a reply`}
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={busy || !allowed || reply.trim() === ""}
            {...MAIN}
            onClick={() => void save(reply)}
          >
            {step === "saving" ? gt`Saving…` : gt`Save draft`}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !allowed}
          onClick={() => void say("done", gt`Done`)}
        >
          {gt`Done`}
        </Button>
        {reply === null ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !allowed}
            onClick={() => void say("not-important", gt`Less mail like this`)}
          >
            {gt`Not important`}
          </Button>
        ) : null}
        {step === "saved" ? null : (
          <div className="ml-auto">
            <Button size="sm" variant="ghost-muted" render={link}>
              {gt`Open the mail`}
            </Button>
          </div>
        )}
      </Actions>
    </>
  );
}

/** Reading or using the card tells the server that the owner is there. */
function StillHere(props: {
  readonly need: O8NeedOf<"approval" | "question">;
  readonly children: ReactNode;
}) {
  const { need } = props;
  const supported =
    useServerConfigs().get(need.environmentId)?.environment.capabilities.o8SetAside === true;
  const stillHere = useStillHere({
    threadRef: need.thread,
    waiting: supported && (need.kind === "approval" || need.request.setAside !== true),
  });
  return (
    <div className="contents" {...stillHere}>
      {props.children}
    </div>
  );
}

export function NeedBody({ need, ...props }: NeedBodyProps<O8Need["kind"]>) {
  switch (need.kind) {
    case "review":
      return <ReviewNeed need={need} {...props} />;
    case "approval":
      return (
        <StillHere need={need}>
          <ApprovalNeed need={need} {...props} />
        </StillHere>
      );
    case "question":
      return (
        <StillHere need={need}>
          <QuestionNeed need={need} {...props} />
        </StillHere>
      );
    case "chat":
      return <ChatNeed need={need} {...props} />;
    case "job":
      return <JobNeed need={need} {...props} />;
    case "report":
      return <ReportNeed need={need} {...props} />;
    case "mail":
      return <MailNeed need={need} {...props} />;
  }
}

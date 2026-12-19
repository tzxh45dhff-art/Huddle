import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  LifeBuoy,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Cpu,
  Play,
  ShieldQuestion,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useDefaultLayout, type PanelImperativeHandle } from 'react-resizable-panels'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import * as studyApi from '@/features/study/api'
import { useStudyDark } from '@/features/study/useStudyDark'
import { useTutor } from '@/features/study/tutorContext'
import {
  Blank,
  PaneShell,
  Problem,
  Spinner,
  type PaneProps,
} from '@/features/study/panes/shared'
import { gateReason } from '@/features/study/useCapabilities'
import { TopicPicker } from '@/features/study/TopicPicker'
import { ResizableGroup, ResizableHandle, ResizablePanel } from '@/components/ui/resizable'
import { runCases, runsOnDevice, sameOutput, warmUp } from '@/features/study/runner/device'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cn } from '@/lib/utils'
import { lazyChunk } from '@/lib/lazyChunk'

/* The editor is the heaviest thing in the app after the 3D scenes. Loaded when
   a problem is actually opened, never when the list is merely browsed. */
const Editor = lazyChunk(() =>
  import('@monaco-editor/react').then((module) => ({ default: module.default })),
)

const DIFFICULTY: Record<string, string> = {
  easy: 'text-[var(--study-good)]',
  medium: 'text-[var(--study-accent)]',
  hard: 'text-[var(--study-bad)]',
}

/** Problems for the subject, and the judge that marks them. */
export default function CodingPane({ roomId, subject, caps, capsProblem, announce, seed }: PaneProps) {
  const [rows, setRows] = useState<studyApi.ProblemSummary[] | null>(null)
  const [open, setOpen] = useState<studyApi.Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const subjectId = subject?.id ?? null

  const load = useCallback(async () => {
    if (!subjectId) return
    try {
      const { problems } = await studyApi.problems(roomId, subjectId)
      setRows(problems)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the problems.')
      setRows([])
    }
  }, [roomId, subjectId])

  useEffect(() => {
    /* What this subject showed last time, at once; the fresh list follows. */
    setRows(subjectId ? (studyApi.problems.peek(roomId, subjectId)?.problems ?? null) : null)
    setOpen(null)
    void load()
  }, [load, roomId, subjectId])

  const generate = async (topic: string, difficulty: string, count: number, resourceIds?: string[]) => {
    if (!subjectId) return
    setBusy(true)
    setError(null)
    try {
      const { problem } = await studyApi.createProblem(roomId, {
        subjectId,
        topic,
        difficulty,
        resourceIds,
        count,
      })
      await load()
      announce('coding', subjectId)
      const { problem: full } = await studyApi.problem(roomId, problem.id)
      setOpen(full)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not work.')
    } finally {
      setBusy(false)
    }
  }

  if (!subject) return <Blank title="No subject" body="Pick or add a subject first." />

  if (open) {
    return (
      <Workspace
        roomId={roomId}
        problem={open}
        canRun={Boolean(caps?.judge)}
        canReview={Boolean(caps?.ai)}
        languages={caps?.judgeLanguages ?? []}
        onBack={() => {
          setOpen(null)
          void load()
        }}
        onRefresh={setOpen}
      />
    )
  }

  return (
    <PaneShell
      title="Problems"
      description="Coding questions on this subject, with visible examples and hidden cases behind them."
    >
      <TopicPicker
        roomId={roomId}
        subjectId={subjectId}
        disabled={!caps?.ai}
        reason={gateReason(caps, capsProblem, 'ai') ?? undefined}
        busy={busy}
        seed={seed}
        label="Write problems"
        showDifficulty
        showCount
        countOptions={[
          [1, '1 problem'],
          [2, '2 problems'],
          [3, '3 problems'],
          [5, '5 problems'],
        ]}
        onSubmit={(topic, options) => void generate(topic, options.difficulty, options.count, options.resourceIds)}
      />

      {caps && caps.ai && !caps.judge && (
        <p className="mt-3 text-[0.76rem] text-[var(--study-faint)]">
          No judge configured on this server — problems can be written and read, but not run.
        </p>
      )}

      {error && (
        <div className="py-4">
          <Problem message={error} />
        </div>
      )}

      {rows === null ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Blank title="No problems yet" body="Pick a topic above and one will be written for it." />
      ) : (
        <ul className="space-y-2 pb-4">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="group flex items-center gap-3 rounded-[0.9rem] border border-[var(--study-line)] bg-[var(--study-card)] p-3 transition-colors hover:bg-[var(--study-card-strong)]">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const { problem } = await studyApi.problem(roomId, row.id)
                      setOpen(problem)
                    } catch (cause) {
                      setError(cause instanceof Error ? cause.message : 'Could not open that.')
                    }
                  }}
                  className="min-w-0 flex-1 text-left outline-none"
                >
                  <p className="truncate text-[0.88rem] text-[var(--study-text)]">{row.title}</p>
                  <p className="mt-1 flex items-center gap-2 text-[0.72rem]">
                    <span className={cn('capitalize', DIFFICULTY[row.difficulty] ?? 'text-[var(--study-faint)]')}>
                      {row.difficulty}
                    </span>
                    {row.lastSubmission && (
                      <>
                        <span aria-hidden className="text-[var(--study-faint)]">·</span>
                        <span
                          className={
                            row.lastSubmission.status === 'passed' ? 'text-[var(--study-good)]' : 'text-[var(--study-faint)]'
                          }
                        >
                          {row.lastSubmission.status === 'passed'
                            ? 'solved'
                            : `${row.lastSubmission.passedCount}/${row.lastSubmission.totalCount}`}
                        </span>
                      </>
                    )}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    await studyApi.deleteProblem(roomId, row.id).catch(() => undefined)
                    await load()
                  }}
                  aria-label="Delete this problem"
                  className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--study-faint)] opacity-0 outline-none transition-all hover:bg-[var(--study-bad-soft)] hover:text-[var(--study-bad)] focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 aria-hidden className="size-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PaneShell>
  )
}

/**
 * One problem, in the shape people already know.
 *
 * Statement on the left, editor on the right, cases underneath — the layout
 * every competitive-programming site converged on, because it is the one that
 * lets you read the constraints while typing the solution.
 */
function Workspace({
  roomId,
  problem,
  canRun,
  canReview,
  languages,
  onBack,
  onRefresh,
}: {
  roomId: string
  problem: studyApi.Problem
  canRun: boolean
  canReview: boolean
  languages: string[]
  onBack: () => void
  onRefresh: (problem: studyApi.Problem) => void
}) {
  /* Python and JavaScript run on this device, judge or no judge. */
  const offered = problem.languages.filter((entry) => runsOnDevice(entry) || languages.includes(entry))
  /*
   * One draft per language, kept in this browser.
   *
   * Switching language used to swap the code only if nothing had been typed,
   * so after a single keystroke in Java, picking JavaScript changed the label
   * and left the Java on screen — and it then ran as JavaScript. Now each
   * language has its own draft: switching puts this one away and brings that
   * one back (or its starter), so the editor always holds the language it
   * says, and nothing written is ever thrown away. Kept across reloads too.
   */
  const draftKey = (entry: string) => `huddle.coding.draft.${problem.id}.${entry}`
  const draftFor = (entry: string) => safeStorage.getItem(draftKey(entry)) ?? problem.starters[entry] ?? ''
  const choices = offered.length ? offered : problem.languages
  const [language, setLanguage] = useState(() => {
    const last = safeStorage.getItem(`huddle.coding.language.${problem.id}`)
    return last && choices.includes(last) ? last : (choices[0] ?? 'python')
  })
  const [code, setCode] = useState(() => draftFor(language))
  const edit = (next: string) => {
    setCode(next)
    /* Back to the starter is the same as no draft at all. */
    if (next.trim() === (problem.starters[language] ?? '').trim()) safeStorage.removeItem(draftKey(language))
    else safeStorage.setItem(draftKey(language), next)
  }
  const [verdict, setVerdict] = useState<studyApi.Verdict | null>(null)
  const [running, setRunning] = useState<'samples' | 'submit' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [remarks, setRemarks] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [recheck, setRecheck] = useState<string | null>(null)
  const [focus, setFocus] = useState(false)
  /* Drag-to-resize needs the width for it; below that it is one column. */
  const wide = useMediaQuery('(min-width: 1024px)')
  const problemPanel = useRef<PanelImperativeHandle | null>(null)
  /* Each person's sizes, remembered in this browser. */
  const outer = useDefaultLayout({ id: 'huddle.coding.columns', storage: safeStorage })
  const inner = useDefaultLayout({ id: 'huddle.coding.rows', storage: safeStorage })
  /* Which run the panel is showing — so a new run that fails the same way as
     the last one is still visibly a new run, not the old result left up. */
  const [ran, setRan] = useState<{ count: number; at: Date; ms: number; kind: 'samples' | 'submit' } | null>(null)
  const tutor = useTutor()
  const dark = useStudyDark()
  const local = runsOnDevice(language)
  const runnable = local || canRun

  /* Start Python's interpreter while the problem is being read, so the first
     Run does not sit through the download. */
  useEffect(() => warmUp(language), [language])

  /* The draft being left is already saved by `edit`; bring the other one back. */
  const switchLanguage = (next: string) => {
    if (next === language) return
    setLanguage(next)
    setCode(draftFor(next))
    safeStorage.setItem(`huddle.coding.language.${problem.id}`, next)
    /* A verdict is about the code that ran, which is no longer on screen. */
    setVerdict(null)
    setRemarks(null)
  }

  const run = async (samplesOnly: boolean) => {
    setRunning(samplesOnly ? 'samples' : 'submit')
    setError(null)
    setVerdict(null)
    /* Remarks belong to the run they were written about. Leaving them up
       through the next one would have them discussing output that is no
       longer on screen. */
    setRemarks(null)
    setRecheck(null)
    const started = performance.now()
    try {
      if (local && samplesOnly) {
        /* The examples and their answers are already on this page, so a Run
           never leaves the device. */
        const outputs = await runCases(language, code, problem.samples.map((sample) => sample.input))
        setVerdict(localVerdict(problem.samples, outputs))
      } else if (local) {
        /* Run here on every case's input; the server, which alone has the
           hidden answers, marks what came out. */
        const { cases } = await studyApi.problemInputs(roomId, problem.id)
        const results = await runCases(language, code, cases.map((entry) => entry.input))
        const { verdict: got } = await studyApi.submitCode(roomId, problem.id, {
          language,
          code,
          samplesOnly: false,
          outputs: results.map((result, index) => ({ id: cases[index]!.id, stdout: result.stdout, error: result.error })),
        })
        setVerdict(got)
      } else {
        const { verdict: got } = await studyApi.submitCode(roomId, problem.id, {
          language,
          code,
          samplesOnly,
        })
        setVerdict(got)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not run.')
    } finally {
      setRan((last) => ({
        count: (last?.count ?? 0) + 1,
        at: new Date(),
        ms: Math.round(performance.now() - started),
        kind: samplesOnly ? 'samples' : 'submit',
      }))
      setRunning(null)
    }
  }

  const recheckCases = async () => {
    setRechecking(true)
    setError(null)
    try {
      const { removed, corrected = 0, remaining } = await studyApi.recheckCases(roomId, problem.id)
      const changes = [
        corrected > 0 && `fixed the expected output of ${corrected} case${corrected === 1 ? '' : 's'}`,
        removed > 0 && `removed ${removed} that could not be confirmed`,
      ].filter(Boolean)
      setRecheck(
        changes.length === 0
          ? `All ${remaining} cases check out. The fault is in the code, not in them.`
          : `Two independent solutions ${changes.join(' and ')}. ${remaining} cases now — run it again.`,
      )
      if (removed > 0 || corrected > 0) {
        setVerdict(null)
        /* The header counts hidden cases, and it has just changed. Refetched
           rather than adjusted by hand so the count comes from the same place
           it always does. */
        const { problem: fresh } = await studyApi.problem(roomId, problem.id)
        onRefresh(fresh)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The cases could not be checked.')
    } finally {
      setRechecking(false)
    }
  }

  const review = async () => {
    if (!verdict) return
    setReviewing(true)
    setError(null)
    try {
      const { remarks: written } = await studyApi.reviewCode(roomId, problem.id, {
        language,
        code,
        verdict,
      })
      setRemarks(written)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The review did not come back.')
    } finally {
      setReviewing(false)
    }
  }

  const problemPane = (
    <div data-lenis-prevent className="h-full min-h-0 overflow-y-auto pr-2">
      <h3 className="font-display text-[1.15rem] font-semibold tracking-[-0.02em] text-[var(--study-text)]">
        {problem.title}
      </h3>
      <p className="mt-1 flex items-center gap-2 text-[0.74rem]">
        <span className={cn('capitalize', DIFFICULTY[problem.difficulty] ?? 'text-[var(--study-faint)]')}>
          {problem.difficulty}
        </span>
        <span aria-hidden className="text-[var(--study-faint)]">·</span>
        <span className="inline-flex items-center gap-1 text-[var(--study-faint)]">
          <Lock aria-hidden className="size-3" />
          {problem.hiddenCount} hidden cases
        </span>

      </p>

      <div className="study-prose mt-4">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{problem.description}</ReactMarkdown>
      </div>

      <div className="mt-5 space-y-2">
        <p className="text-[0.78rem] text-[var(--study-soft)]">Examples</p>
        {problem.samples.map((sample, index) => (
          <div
            key={index}
            className="rounded-[0.9rem] border border-[var(--study-line)] bg-[var(--study-card)] p-3 font-mono text-[0.74rem] leading-relaxed"
          >
            <p className="text-[var(--study-faint)]">input</p>
            <pre className="overflow-x-auto whitespace-pre-wrap text-[var(--study-text)]">{sample.input}</pre>
            <p className="mt-2 text-[var(--study-faint)]">expected</p>
            <pre className="overflow-x-auto whitespace-pre-wrap text-[var(--study-text)]">{sample.expected}</pre>
          </div>
        ))}
      </div>
    </div>
  )

  /* The editor is the work surface. */
  const editorPane = (
    <div className="relative h-full min-h-[22rem] overflow-hidden rounded-[0.9rem] border border-[var(--study-line)] lg:min-h-0">
      <span
        className={cn(
          'pointer-events-none absolute bottom-2 right-3 z-10 flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.66rem]',
          local ? 'bg-emerald-500/15 text-emerald-500' : 'bg-[var(--study-card)] text-[var(--study-faint)]',
        )}
      >
        <Cpu aria-hidden className="size-3" />
        {local ? 'Runs on this device' : 'Runs on the server'}
      </span>
      <Suspense
        fallback={
          <div className="grid h-full place-items-center">
            <Loader2 aria-hidden className="size-4 animate-spin text-[var(--study-soft)]" />
          </div>
        }
      >
        <Editor
          height="100%"
          language={monacoLanguage(language)}
          /* Follows the page. A black editor punched into a light page
             is the single most jarring thing a themed tab can do. */
          theme={dark ? 'vs-dark' : 'light'}
          value={code}
          onChange={(next) => edit(next ?? '')}
          options={{
            minimap: { enabled: false },
            fontSize: 14,
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            padding: { top: 12, bottom: 12 },
          }}
        />
      </Suspense>
    </div>
  )

  /* What the run said: the verdict, and the offer to check the cases. */
  const resultsPane = (
    <div data-lenis-prevent className="h-full min-h-0 space-y-3 overflow-y-auto pr-1">
      {!runnable && (
        /* Said here, not only as a tooltip on a greyed button. A
           disabled control with no visible reason reads as broken,
           and the reason is one a person can act on. */
        <p className="rounded-[0.9rem] border border-[var(--study-line)] px-3 py-2.5 text-[0.76rem] leading-relaxed text-[var(--study-soft)]">
          No judge is configured on this server, so this cannot be run. Set{' '}
          <code className="text-[var(--study-text)]">JUDGE_URL</code> to a
          Judge0-compatible API and the buttons above come alive.
        </p>
      )}

      {error && <Problem message={error} />}
      {verdict && ran && (
        <p key={ran.count} className="study-ran flex items-center gap-1.5 text-[0.7rem] text-[var(--study-faint)]">
          {ran.kind === 'samples' ? 'Examples' : 'Submission'} run #{ran.count} · {ran.ms < 1000 ? `${ran.ms} ms` : `${(ran.ms / 1000).toFixed(1)} s`} ·{' '}
          {ran.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
        </p>
      )}
      {verdict && (
        <div key={ran?.count ?? 0} className="study-ran">
          <Result verdict={verdict} />
        </div>
      )}

      {/*
        * Offered when the evidence points at the cases rather than at
        * the code: earlier cases ran, then one stopped the program.
        * That is what a case declaring rows it never supplies looks
        * like from in here — the examples pass, so the code looks
        * right, and then a hidden case kills it.
        *
        * Offered, not asserted. A later case can also be bigger than
        * the earlier ones and find a genuine bug, and this is the way
        * to tell those two apart rather than a claim about which it
        * is.
        */}
      {(recheck || (verdict && verdict.status !== 'passed' && (verdict.status === 'failed' || verdict.passedCount > 0))) && (
        <div className="study-card p-3">
          {verdict && (
            <p className="text-[0.78rem] leading-relaxed text-[var(--study-soft)]">
              {verdict.status === 'failed'
                ? 'Sure your answer is right? Generated test cases can be wrong. This has two independent solutions check every case and removes any they both disagree with.'
                : `It ran on ${verdict.passedCount} case${verdict.passedCount === 1 ? '' : 's'} and then stopped. If a test case is itself faulty — one that asks for more input than it provides — this finds it.`}
            </p>
          )}
          {recheck ? (
            <p className="text-[0.8rem] leading-relaxed text-[var(--study-text)]">
              {recheck}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => void recheckCases()}
              disabled={rechecking}
              className="study-btn mt-2.5 w-full"
            >
              {rechecking ? (
                <Loader2 aria-hidden className="size-4 animate-spin" />
              ) : (
                <ShieldQuestion aria-hidden className="size-4" />
              )}
              {rechecking ? 'Checking the cases…' : 'Check the test cases'}
            </button>
          )}
        </div>
      )}
      {runnable && !error && !verdict && !recheck && (
        <Empty icon={<Play aria-hidden className="size-4" />} text={running ? 'Running…' : 'Run the examples or submit — the result shows up here.'} />
      )}
    </div>
  )

  /* What the model makes of it, once there is a run to talk about. */
  const insightsPane = (
    <div data-lenis-prevent className="h-full min-h-0 space-y-3 overflow-y-auto pr-1">
      <p className="flex items-center gap-2 text-[0.72rem] uppercase tracking-[0.07em] text-[var(--study-faint)]">
        <Sparkles aria-hidden className="size-3.5" />
        AI insights
      </p>
      {/* Offered after a run rather than before one, and never
          automatically: a review is a billed call, and one written
          without knowing whether the code even compiles is guesswork
          dressed as feedback. */}
      {verdict && canReview && (
        remarks ? (
          <div className="study-card p-3.5">
            <p className="mb-2 flex items-center gap-2 text-[0.72rem] uppercase tracking-[0.07em] text-[var(--study-faint)]">
              <Sparkles aria-hidden className="size-3.5" />
              Review
            </p>
            <div className="study-prose study-prose-tight">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{remarks}</ReactMarkdown>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void review()}
            disabled={reviewing}
            className="study-btn w-full"
          >
            {reviewing ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : (
              <Sparkles aria-hidden className="size-4" />
            )}
            {reviewing
              ? 'Reading your code…'
              : verdict.status === 'passed'
                ? 'What could be better?'
                : 'Why did this fail?'}
          </button>
        )
      )}
      {!verdict && (
        <Empty
          icon={<Sparkles aria-hidden className="size-4" />}
          text={canReview ? 'After a run, ask why it failed or what could be better.' : 'AI review is not available on this server.'}
        />
      )}
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pb-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 text-[0.82rem] text-[var(--study-soft)] outline-none transition-colors hover:text-[var(--study-text)]"
        >
          <ArrowLeft aria-hidden className="size-4" />
          All problems
        </button>

        <span className="flex flex-wrap items-center gap-2">
          {/* Sends what has been typed so far along with the statement. Help
              with a half-written attempt is help with *that* attempt — where
              it went wrong, not a fresh lecture on the topic. The server's
              coding mode is written to refuse to finish it. */}
          {tutor && (
            <button
              type="button"
              onClick={() =>
                tutor.ask({
                  mode: 'coding',
                  focus: {
                    kind: 'problem',
                    title: problem.title,
                    body: `${problem.description}\n\n---\n\nWhat I have written so far (${language}):\n\n\`\`\`${monacoLanguage(language)}\n${code.slice(0, 8_000)}\n\`\`\`${
                      verdict && verdict.status !== 'passed'
                        ? `\n\n---\n\nThe judge said: ${verdict.passedCount} of ${verdict.totalCount} cases passed.${verdict.detail ? `\n${verdict.detail.slice(0, 1_500)}` : ''}`
                        : ''
                    }`,
                  },
                })
              }
              disabled={!tutor.available}
              title={tutor.available ? undefined : (tutor.reason ?? undefined)}
              className="flex h-9 items-center gap-2 rounded-full border border-[var(--study-line)] bg-[var(--study-card)] px-3.5 text-[0.78rem] text-[var(--study-text)] outline-none transition-colors hover:bg-[var(--study-card-strong)] disabled:opacity-40"
            >
              <LifeBuoy aria-hidden className="size-3.5" />
              Help
            </button>
          )}

          <select
            value={language}
            aria-label="Language"
            onChange={(event) => switchLanguage(event.target.value)}
            className="h-9 rounded-full border border-[var(--study-line)] bg-[var(--study-card)] px-3 text-[0.78rem] text-[var(--study-text)] outline-none focus-visible:border-[var(--study-accent)]"
          >
            {choices.map((entry) => (
              <option key={entry} value={entry} className="bg-[var(--study-bg)] text-[var(--study-text)]">
                {LANGUAGE_NAME[entry] ?? entry}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void run(true)}
            disabled={!runnable || running !== null}
            title={runnable ? undefined : 'No judge configured on this server'}
            className="flex h-9 items-center gap-2 rounded-full border border-[var(--study-line)] bg-[var(--study-card)] px-3.5 text-[0.78rem] text-[var(--study-text)] outline-none transition-colors hover:bg-[var(--study-card-strong)] disabled:opacity-40"
          >
            {running === 'samples' ? (
              <Loader2 aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <Play aria-hidden className="size-3.5" />
            )}
            Run examples
          </button>

          <button
            type="button"
            onClick={() => void run(false)}
            disabled={!runnable || running !== null}
            title={runnable ? undefined : 'No judge configured on this server'}
            className="h-9 rounded-full bg-[var(--study-accent)] px-4 text-[0.78rem] font-medium text-[var(--study-on-accent)] outline-none transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {running === 'submit' ? 'Running…' : 'Submit'}
          </button>

          <button
            type="button"
            onClick={() => {
              const panel = problemPanel.current
              if (!panel) return
              if (panel.isCollapsed()) panel.expand()
              else panel.collapse()
            }}
            aria-pressed={focus}
            title={focus ? 'Show the problem' : 'Hide the problem and give the editor the room'}
            className="hidden size-9 place-items-center rounded-full border border-[var(--study-line)] bg-[var(--study-card)] text-[var(--study-text)] outline-none transition-colors hover:bg-[var(--study-card-strong)] lg:grid"
          >
            {focus ? <Minimize2 aria-hidden className="size-3.5" /> : <Maximize2 aria-hidden className="size-3.5" />}
          </button>
        </span>
      </div>

      {wide ? (
        <ResizableGroup orientation="horizontal" className="min-h-0 flex-1" {...outer}>
          <ResizablePanel
            id="problem"
            defaultSize="40%"
            minSize="18%"
            collapsible
            collapsedSize="0%"
            panelRef={problemPanel}
            onResize={(size) => setFocus(size.asPercentage === 0)}
          >
            {problemPane}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel id="work" minSize="35%">
            <ResizableGroup orientation="vertical" {...inner}>
              <ResizablePanel id="editor" defaultSize="62%" minSize="20%">
                {editorPane}
              </ResizablePanel>
              <ResizableHandle vertical />
              <ResizablePanel id="results" defaultSize="23%" minSize="8%">
                {resultsPane}
              </ResizablePanel>
              <ResizableHandle vertical />
              <ResizablePanel id="insights" defaultSize="15%" minSize="8%">
                {insightsPane}
              </ResizablePanel>
            </ResizableGroup>
          </ResizablePanel>
        </ResizableGroup>
      ) : (
        /* Phones and narrow windows: one column, no dragging. */
        <div data-lenis-prevent className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          <div className="max-h-[45vh] shrink-0">{problemPane}</div>
          <div className="h-[60vh] shrink-0">{editorPane}</div>
          <div className="shrink-0">{resultsPane}</div>
          <div className="shrink-0 pb-4">{insightsPane}</div>
        </div>
      )}
    </div>
  )
}

/** localStorage, or nothing — a private window must not break the page. */
const safeStorage = {
  getItem(key: string) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* Sizes and drafts are a convenience; not remembering them is fine. */
    }
  },
  removeItem(key: string) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      /* Nothing to forget. */
    }
  },
}

/** What a panel says before there is anything in it. */
function Empty({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex h-full min-h-[4rem] items-center justify-center gap-2 rounded-[0.9rem] border border-dashed border-[var(--study-line)] px-4 text-center text-[0.76rem] text-[var(--study-faint)]">
      <span aria-hidden className="shrink-0 opacity-70">
        {icon}
      </span>
      {text}
    </div>
  )
}

/** The same verdict the server gives, for a Run that never left this device. */
function localVerdict(
  samples: { input: string; expected: string }[],
  outputs: { stdout: string; error: string | null }[],
): studyApi.Verdict {
  let passed = 0
  let shown: studyApi.CaseView | null = null
  for (const [index, sample] of samples.entries()) {
    const output = outputs[index]
    if (!output || output.error) {
      return { status: 'error', passedCount: passed, totalCount: samples.length, detail: output?.error ?? 'The program did not finish.', shown }
    }
    const view = { input: sample.input, expected: sample.expected, got: output.stdout, passed: sameOutput(output.stdout, sample.expected) }
    if (!view.passed) return { status: 'failed', passedCount: passed, totalCount: samples.length, detail: null, shown: view }
    passed += 1
    shown ??= view
  }
  return { status: 'passed', passedCount: passed, totalCount: samples.length, detail: null, shown }
}

/** How each language is written for people, rather than as the judge's id. */
const LANGUAGE_NAME: Record<string, string> = {
  python: 'Python',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  java: 'Java',
  cpp: 'C++',
  c: 'C',
}

/** Judge language ids and Monaco's grammar names are not quite the same set. */
function monacoLanguage(language: string) {
  if (language === 'cpp') return 'cpp'
  if (language === 'c') return 'c'
  if (language === 'javascript') return 'javascript'
  if (language === 'typescript') return 'typescript'
  return language
}

/**
 * What the judge said, laid out to be compared rather than read.
 *
 * Expected and Your output sit side by side because that is the shape of the
 * question a run raises — not "what happened" but "where do these two
 * differ". They used to arrive as one block of pre-formatted text with the
 * actual output last, below the fold of a short scrolling box, which is the
 * one part you needed.
 *
 * Shown on a pass as well as a failure. "All 3 cases passed" is a verdict,
 * not a look at what the program printed, and wanting to see that is not a
 * strange thing to want — it is how you notice the trailing space that
 * happens not to have been tested.
 */
function Result({ verdict }: { verdict: studyApi.Verdict }) {
  const passed = verdict.status === 'passed'
  const shown = verdict.shown

  return (
    <div
      className={cn(
        'rounded-[0.9rem] border',
        passed
          ? 'border-[var(--study-good)] bg-[var(--study-good-soft)]'
          : 'border-[var(--study-bad)] bg-[var(--study-bad-soft)]',
      )}
    >
      <p className="flex items-center gap-2 p-3 text-[0.84rem]">
        {passed ? (
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-[var(--study-good)]" />
        ) : (
          <XCircle aria-hidden className="size-4 shrink-0 text-[var(--study-bad)]" />
        )}
        <span className={passed ? 'text-[var(--study-good)]' : 'text-[var(--study-bad)]'}>
          {passed
            ? `All ${verdict.totalCount} cases passed`
            : verdict.status === 'error'
              ? 'It did not run'
              : `${verdict.passedCount} of ${verdict.totalCount} passed`}
        </span>
      </p>

      {shown && (
        <div className="border-t border-[var(--study-line)] p-3 pt-2.5">
          {/*
            * Which case this is has to be said, not implied.
            *
            * When a run stops on a later case, the one shown here is an
            * earlier one that went fine — and printing it under "It did not
            * run" with no explanation reads as though this input caused the
            * error, which sends people looking at the wrong three lines.
            */}
          <Block
            label={
              verdict.status === 'error' && shown.passed
                ? `Ran fine on this — the error came after it`
                : shown.passed
                  ? 'Input — first example'
                  : 'Input — the case that failed'
            }
            text={shown.input}
          />
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
            <Block label="Expected" text={shown.expected} tone="good" />
            <Block
              label="Your output"
              text={shown.got}
              /* Green when it matched. Painting it red on a pass would say
                 something went wrong when nothing did. */
              tone={shown.passed ? 'good' : 'bad'}
            />
          </div>
        </div>
      )}

      {/* Compiler and runtime output. Whitespace preserved and left
          unwrapped — a javac error points at a column with a caret on the
          line below, and reflowing it puts the caret under the wrong word. */}
      {verdict.detail && (
        <pre className="max-h-40 overflow-auto border-t border-[var(--study-line)] p-3 font-mono text-[0.72rem] leading-relaxed text-[var(--study-soft)]">
          {verdict.detail}
        </pre>
      )}
    </div>
  )
}

function Block({
  label,
  text,
  tone = 'plain',
}: {
  label: string
  text: string
  tone?: 'plain' | 'good' | 'bad'
}) {
  return (
    <div className="min-w-0">
      <p
        className={cn(
          'text-[0.68rem] uppercase tracking-[0.07em]',
          tone === 'good' && 'text-[var(--study-good)]',
          tone === 'bad' && 'text-[var(--study-bad)]',
          tone === 'plain' && 'text-[var(--study-faint)]',
        )}
      >
        {label}
      </p>
      <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-[0.5rem] bg-[var(--study-card)] px-2.5 py-2 font-mono text-[0.74rem] leading-relaxed">
        {/* An empty output is a fact worth stating. A blank box reads as a
            rendering bug, where "(nothing)" reads as "it printed nothing",
            which is usually the whole diagnosis. */}
        {text.trim() ? text : '(nothing)'}
      </pre>
    </div>
  )
}

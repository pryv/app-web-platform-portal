import { ApiError, type CoreRef } from "../../contract";

/**
 * "Apply on all cores": the workers of each core that needs it are restarted
 * one core after the other. On each core, `POST /system/admin/core/restart-workers`
 * starts the rolling restart (the core replaces its workers one at a time and
 * keeps serving), `GET` of the same path tells how far it is, then the
 * platform configuration list is read again until the core leaves
 * `restartPending`. The first core whose restart fails stops the run: the cores
 * after it are not touched. A core that cannot be reached (not in the core
 * list, not joined to the platform, or not answering before it is asked anything: a
 * core removed from the platform stays in `restartPending`) is left out, and
 * the others go on.
 */

/** `restart` of the core's answer. */
export interface RestartState {
  state: "idle" | "running" | "done" | "failed" | "unavailable" | string;
  startedAt?: number;
  finishedAt?: number;
  total?: number;
  replaced?: number;
  error?: string;
  /**
   * When the core's main process started: the state lives there, so `idle`
   * with a later start than before the request means the service restarted
   * (every worker with it), and `idle` with the same one that no restart was
   * started on it.
   */
  masterStartedAt?: number;
}

export type StepStatus = "waiting" | "restarting" | "confirming" | "done" | "failed" | "skipped";

/** Why a core failed. */
export type FailReason =
  /** The core is not in the portal's core list (the roles do not reach it). */
  | "unlisted"
  /** The core has not joined the platform (`joined: false`): nothing answers there. A core closed to new accounts is restarted. */
  | "not-joined"
  /** The core does not answer (asked its state before anything else). */
  | "unreachable"
  /** The core answers 404: the roles do not let this administrator restart it. */
  | "not-here"
  /** The core cannot restart its workers itself (503): restart the service on its host. */
  | "no-master"
  /** The core's main process does not answer its workers. */
  | "no-answer"
  /** The core's main process was asked, but no restart started on it. */
  | "not-started"
  /** The administrator cancelled the second-factor prompt. */
  | "cancelled"
  /** The core reports the restart failed (`restart.error`). */
  | "restart-failed"
  /** No end of the restart was seen in time. */
  | "timeout"
  /** The restart ended, but the core is still listed as needing one. */
  | "still-pending"
  /** Any other refusal or error (`message`). */
  | "error";

export interface RestartStep {
  coreId: string;
  status: StepStatus;
  replaced?: number;
  total?: number;
  reason?: FailReason;
  message?: string;
}

/** `partial`: every core that could be reached is done, at least one could not be reached. */
export type RunOutcome = "done" | "partial" | "failed";

export interface RestartDeps {
  start(core: CoreRef): Promise<unknown>;
  /** Rejects when the core does not answer in `RESTART_TIMING.readMs`. */
  status(core: CoreRef): Promise<unknown>;
  /** The cores the platform configuration list says need a restart now. */
  pending(): Promise<string[]>;
  sleep(ms: number): Promise<void>;
  onStep(step: RestartStep): void;
}

/** Timing of the run (tests set `pollMs` to 0). */
export const RESTART_TIMING = {
  /** Between two reads of a core's restart state. */
  pollMs: 2000,
  /** Reads before giving up on a core (with `pollMs`, ten minutes; a core waits up to two minutes for each new worker). */
  maxPolls: 300,
  /** A read of a core's restart state waits this long for the answer. */
  readMs: 15_000,
  /** Reads that show no restart after the request (it may still reach the main process) before saying it did not start. */
  unseenReads: 5,
  /** Reads of the state that fail in a row before giving up (a worker being replaced may not answer once). */
  maxErrors: 10,
  /** Reads of the list, after the restart, waiting for the core to leave `restartPending`. */
  confirmTries: 10,
};

/** The error of a state read the main process did not answer. */
const NO_ANSWER = "core-restart-no-answer";

function restartOf(body: unknown): RestartState | null {
  const r = (body as { restart?: unknown } | null)?.restart;
  return r != null && typeof r === "object" && typeof (r as RestartState).state === "string" ? (r as RestartState) : null;
}

/** The core did not answer (no connection, no answer in time, or a proxy with no core behind it). */
function notReached(err: unknown): boolean {
  if (err instanceof ApiError) return err.id === "unreachable" || (err.id == null && [502, 503, 504].includes(err.status));
  const name = (err as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** The POST may have reached the main process or not: its answer did not come. */
function unknownStart(err: unknown): boolean {
  return notReached(err) || (err instanceof ApiError && err.status === 503 && (err.data as { noAnswer?: unknown } | null)?.noAnswer === true);
}

function failure(err: unknown): { reason: FailReason; message?: string } {
  if (err instanceof ApiError) {
    if (err.id === "step-up-cancelled") return { reason: "cancelled" };
    if (err.status === 404) return { reason: "not-here" };
    if (err.id === "core-restart-unavailable") return { reason: "no-master" };
    // `status` answers `unavailable` (after the POST was accepted: the main process does not answer in time).
    if (err.id === NO_ANSWER) return { reason: "no-answer" };
  }
  return { reason: "error", message: err instanceof Error ? err.message : String(err) };
}

/** Restart one core's workers and wait until the platform configuration says it is current. */
async function restartCore(core: CoreRef, deps: RestartDeps): Promise<"done" | "failed" | "unreachable"> {
  const fail = (f: { reason: FailReason; message?: string }) => {
    deps.onStep({ coreId: core.id, status: "failed", ...f });
    return "failed" as const;
  };
  deps.onStep({ coreId: core.id, status: "restarting" });
  // What the core says before it is asked: tells its answer to the request from an earlier run, on the core's own clock.
  let before: RestartState | null;
  try {
    before = restartOf(await deps.status(core));
  } catch (err) {
    if (!notReached(err)) return fail(failure(err));
    fail({ reason: "unreachable" });
    return "unreachable";
  }
  const askedAt = Date.now();
  let state: RestartState | null = null;
  try {
    state = restartOf(await deps.start(core));
  } catch (err) {
    // A restart already running on that core (another administrator): wait for it.
    if (err instanceof ApiError && err.status === 409) state = restartOf({ restart: (err.data as { restart?: unknown } | null)?.restart });
    // It may have started or not: its state says, it is not asked twice.
    else if (!unknownStart(err)) return fail(failure(err));
  }
  const masterBefore = before?.masterStartedAt ?? askedAt;
  /** The service restarted since the request (its workers started anew). */
  const serviceRestarted = (s: RestartState) => s.masterStartedAt != null && s.masterStartedAt > masterBefore;
  /** A run that had ended before the request. */
  const earlierRun = (s: RestartState) =>
    before != null && before.state !== "running" && s.startedAt != null && s.startedAt === before.startedAt && !serviceRestarted(s);
  let errors = 0;
  let unseen = 0;
  for (let polls = 0; ; polls++) {
    if (state != null) {
      if (state.state === "idle" ? serviceRestarted(state) : state.state === "done" && !earlierRun(state)) break;
      if (state.state === "failed" && !earlierRun(state)) return fail({ reason: "restart-failed", message: state.error });
      if (state.state === "idle" || earlierRun(state)) {
        unseen += 1;
        if (unseen > RESTART_TIMING.unseenReads) return fail({ reason: "not-started" });
      }
      if (state.state === "running" && polls > 0) {
        deps.onStep({ coreId: core.id, status: "restarting", replaced: state.replaced, total: state.total });
      }
    }
    if (polls >= RESTART_TIMING.maxPolls) return fail({ reason: "timeout" });
    await deps.sleep(RESTART_TIMING.pollMs);
    try {
      state = restartOf(await deps.status(core));
      // The POST was not refused for want of a main process: this one did not answer in time.
      if (state?.state === "unavailable") throw new ApiError(0, NO_ANSWER, "the core's main process did not answer in time");
      errors = 0;
    } catch (err) {
      state = null;
      errors += 1;
      if (errors >= RESTART_TIMING.maxErrors) return fail(failure(err));
    }
  }
  // A service that restarted has no run to count.
  const { replaced, total } = state;
  deps.onStep({ coreId: core.id, status: "confirming", replaced, total });
  for (let tries = 0; ; tries++) {
    let pending: string[];
    try {
      pending = await deps.pending();
    } catch (err) {
      return fail(failure(err));
    }
    if (!pending.includes(core.id)) break;
    if (tries + 1 >= RESTART_TIMING.confirmTries) return fail({ reason: "still-pending" });
    await deps.sleep(RESTART_TIMING.pollMs);
  }
  deps.onStep({ coreId: core.id, status: "done", replaced, total });
  return "done";
}

/**
 * Restart the workers of `coreIds`, in that order, one core at a time. A core
 * that cannot be reached is left out; the first core whose restart fails stops
 * the run, the cores after it are marked `skipped`.
 */
export async function applyOnAllCores(coreIds: readonly string[], cores: readonly CoreRef[], deps: RestartDeps): Promise<RunOutcome> {
  for (const id of coreIds) deps.onStep({ coreId: id, status: "waiting" });
  let leftOut = false;
  for (let i = 0; i < coreIds.length; i++) {
    const core = cores.find((c) => c.id === coreIds[i]);
    let result: "done" | "failed" | "unreachable";
    if (core == null || core.joined === false) {
      deps.onStep({ coreId: coreIds[i], status: "failed", reason: core == null ? "unlisted" : "not-joined" });
      result = "unreachable";
    } else {
      result = await restartCore(core, deps);
    }
    if (result === "unreachable") leftOut = true;
    if (result === "failed") {
      for (const rest of coreIds.slice(i + 1)) deps.onStep({ coreId: rest, status: "skipped" });
      return "failed";
    }
  }
  return leftOut ? "partial" : "done";
}

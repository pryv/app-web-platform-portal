import { ApiError, type CoreRef } from "../../contract";

/**
 * "Apply on all cores": the workers of each core that needs it are restarted
 * one core after the other. On each core, `POST /system/admin/core/restart-workers`
 * starts the rolling restart (the core replaces its workers one at a time and
 * keeps serving), `GET` of the same path tells how far it is, then the
 * platform configuration list is read again until the core leaves
 * `restartPending`. The first core that fails stops the run: the cores after it
 * are not touched.
 */

/** `restart` of the core's answer. */
export interface RestartState {
  state: "idle" | "running" | "done" | "failed" | "unavailable" | string;
  startedAt?: number;
  finishedAt?: number;
  total?: number;
  replaced?: number;
  error?: string;
}

export type StepStatus = "waiting" | "restarting" | "confirming" | "done" | "failed" | "skipped";

/** Why a core failed. */
export type FailReason =
  /** The core is not in the portal's core list (the roles do not reach it). */
  | "unlisted"
  /** The core list marks it unavailable. */
  | "unavailable"
  /** The core answers 404: the roles do not let this administrator restart it. */
  | "not-here"
  /** The core cannot restart its workers itself (503): restart the service on its host. */
  | "no-master"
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

export interface RestartDeps {
  start(core: CoreRef): Promise<unknown>;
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
  /** Reads of the state that fail in a row before giving up (a worker being replaced may not answer once). */
  maxErrors: 10,
  /** Reads of the list, after the restart, waiting for the core to leave `restartPending`. */
  confirmTries: 10,
};

function restartOf(body: unknown): RestartState | null {
  const r = (body as { restart?: unknown } | null)?.restart;
  return r != null && typeof r === "object" && typeof (r as RestartState).state === "string" ? (r as RestartState) : null;
}

function failure(err: unknown): { reason: FailReason; message?: string } {
  if (err instanceof ApiError) {
    if (err.id === "step-up-cancelled") return { reason: "cancelled" };
    if (err.status === 404) return { reason: "not-here" };
    if (err.status === 503 || err.id === "core-restart-unavailable") return { reason: "no-master" };
  }
  return { reason: "error", message: err instanceof Error ? err.message : String(err) };
}

/** Restart one core's workers and wait until the platform configuration says it is current. True when it is. */
async function restartCore(core: CoreRef, deps: RestartDeps): Promise<boolean> {
  const fail = (f: { reason: FailReason; message?: string }) => {
    deps.onStep({ coreId: core.id, status: "failed", ...f });
    return false;
  };
  deps.onStep({ coreId: core.id, status: "restarting" });
  let state: RestartState | null = null;
  try {
    state = restartOf(await deps.start(core));
  } catch (err) {
    // A restart already running on that core (another administrator): wait for it.
    if (!(err instanceof ApiError && err.status === 409)) return fail(failure(err));
    state = restartOf({ restart: (err.data as { restart?: unknown } | null)?.restart });
  }
  let errors = 0;
  for (let polls = 0; state?.state !== "done"; polls++) {
    if (state?.state === "failed") return fail({ reason: "restart-failed", message: state.error });
    if (state?.state === "unavailable") return fail({ reason: "no-master" });
    if (polls >= RESTART_TIMING.maxPolls) return fail({ reason: "timeout" });
    await deps.sleep(RESTART_TIMING.pollMs);
    try {
      state = restartOf(await deps.status(core));
      errors = 0;
    } catch (err) {
      errors += 1;
      if (errors >= RESTART_TIMING.maxErrors) return fail(failure(err));
      continue;
    }
    if (state?.state === "running") deps.onStep({ coreId: core.id, status: "restarting", replaced: state.replaced, total: state.total });
  }
  const { replaced, total } = state ?? {};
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
  return true;
}

/**
 * Restart the workers of `coreIds`, in that order, one core at a time. Stops
 * at the first core that fails; the cores after it are marked `skipped`.
 * Answers true when every core is done.
 */
export async function applyOnAllCores(coreIds: readonly string[], cores: readonly CoreRef[], deps: RestartDeps): Promise<boolean> {
  for (const id of coreIds) deps.onStep({ coreId: id, status: "waiting" });
  for (let i = 0; i < coreIds.length; i++) {
    const core = cores.find((c) => c.id === coreIds[i]);
    let ok: boolean;
    if (core == null) {
      deps.onStep({ coreId: coreIds[i], status: "failed", reason: "unlisted" });
      ok = false;
    } else if (!core.available) {
      deps.onStep({ coreId: core.id, status: "failed", reason: "unavailable" });
      ok = false;
    } else {
      ok = await restartCore(core, deps);
    }
    if (!ok) {
      for (const rest of coreIds.slice(i + 1)) deps.onStep({ coreId: rest, status: "skipped" });
      return false;
    }
  }
  return true;
}

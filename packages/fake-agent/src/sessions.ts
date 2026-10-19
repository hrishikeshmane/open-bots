/**
 * The fake agent's ACP sessions and the prompt running in each.
 *
 * Session ids are unique across every agent process. T3 builds provider-turn
 * and turn-item ids from (instance, native session id, turn, native item id),
 * with no thread in them. When every process's first session was
 * `fake-session-1`, threads on one instance wrote the same ids and the later
 * thread took the earlier one's items: a burst of sessions "went silent", a
 * thread's first message "got no reply", and turns around a Stop lost their
 * replies or left the run "completed".
 *
 * Each prompt gets its own cancellation marker. A cancel, a close or a newer
 * prompt in the same session ends the running one. (A per-session flag that
 * the next prompt cleared let a late cancel or a quick follow-up revive a
 * stopped prompt.)
 */
import * as NodeCrypto from "node:crypto";

import type { SessionInstructions } from "./instructions.ts";

export interface RunningPrompt {
  cancelled: boolean;
}

export interface Session {
  readonly id: string;
  /** Short unique token for this session's tool-call and message ids. */
  readonly token: string;
  readonly cwd: string;
  prompts: number;
  running: RunningPrompt | null;
  /** The instruction files this session read when it started (instructions.ts), for `/persona`. */
  instructions: SessionInstructions | null;
  /** This conversation's messages so far, one line each (`/recall`; kept across a resume with `--resume`). */
  history: Array<string>;
}

export class SessionRegistry {
  readonly #sessions = new Map<string, Session>();
  readonly #uuid: () => string;
  readonly #load: (cwd: string) => SessionInstructions | null;

  /** `load`: what a session reads from its folder when it starts (main.ts: loadSessionInstructions). */
  constructor(uuid: () => string = () => NodeCrypto.randomUUID(), load: (cwd: string) => SessionInstructions | null = () => null) {
    this.#uuid = uuid;
    this.#load = load;
  }

  /** A new session (`id` only for a prompt on a session this process never created). */
  create(cwd: string, id?: string): Session {
    const uuid = this.#uuid();
    const session: Session = { id: id ?? `fake-session-${uuid}`, token: uuid.slice(0, 8), cwd, prompts: 0, running: null, instructions: this.#load(cwd), history: [] };
    this.#sessions.set(session.id, session);
    return session;
  }

  get(id: string): Session | undefined {
    return this.#sessions.get(id);
  }

  /** Starts a prompt: ends any prompt still running in the session. */
  startPrompt(id: string, fallbackCwd: string) {
    const session = this.#sessions.get(id) ?? this.create(fallbackCwd, id);
    const superseded = session.running !== null;
    if (session.running !== null) session.running.cancelled = true;
    const running: RunningPrompt = { cancelled: false };
    session.running = running;
    session.prompts += 1;
    return { session, running, prompt: session.prompts, superseded, idPrefix: `fake-${session.token}-${session.prompts}` };
  }

  /** Clears the session's marker only if it is still this prompt's (a newer one may own it). */
  finishPrompt(session: Session, running: RunningPrompt): void {
    if (session.running === running) session.running = null;
  }

  /** Cancels the prompt running now; true if there was one. */
  cancel(id: string): boolean {
    const running = this.#sessions.get(id)?.running ?? null;
    if (running !== null) running.cancelled = true;
    return running !== null;
  }

  /** Cancels whatever runs and forgets the session. */
  close(id: string): void {
    this.cancel(id);
    this.#sessions.delete(id);
  }
}

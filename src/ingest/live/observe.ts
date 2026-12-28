import type { Spoken } from "./spoken";

export type Snapshot = {
  /** The item's URI: a track, or an episode or chapter when `spoken` is set. */
  trackUri: string;
  spoken?: Spoken;
  durationMs: number;
  progressMs: number;
  isPlaying: boolean;
  shuffle: boolean;
  deviceName: string;
  deviceType: string;
  contextUri: string | null;
};

export type Observation = Omit<Snapshot, "progressMs" | "isPlaying"> & {
  startedAt: number;
  lastSeenAt: number;
  lastProgressMs: number;
  playedMs: number;
  wasPlaying: boolean;
  reasonStart: string | null;
};

export type ReasonEnd = "trackdone" | "fwdbtn" | "endplay";

export type FinishedPlay = Omit<Observation, "lastSeenAt" | "lastProgressMs" | "playedMs" | "wasPlaying"> & {
  endedAt: number;
  msPlayed: number;
  skipped: boolean | null;
  reasonEnd: ReasonEnd | null;
};

export type StepResult = { current: Observation | null; finished: FinishedPlay[] };

const END_MARGIN_MS = 5000;
const SEEK_SLACK_MS = 2000;
const BACKWARD_JUMP_MS = 5000;

/**
 * A song seen for the first time was played from its start. A podcast or audiobook usually resumes where it was
 * left, so it counts at most the time since the last look at the player.
 */
function begin(snap: Snapshot, now: number, reasonStart: string | null, sinceLastLookMs: number): Observation {
  const { progressMs, isPlaying, ...rest } = snap;
  const playedMs = snap.spoken ? Math.min(progressMs, isPlaying ? sinceLastLookMs : 0) : progressMs;
  return { ...rest, startedAt: now - playedMs, lastSeenAt: now, lastProgressMs: progressMs, playedMs, wasPlaying: isPlaying, reasonStart };
}

function close(obs: Observation, endPosition: number | null, endedAt: number, trackChanged: boolean): FinishedPlay {
  const { lastSeenAt: _seen, lastProgressMs, playedMs, wasPlaying: _playing, ...rest } = obs;
  if (endPosition === null) return { ...rest, endedAt, msPlayed: playedMs, skipped: null, reasonEnd: null };
  const position = Math.min(endPosition, obs.durationMs);
  const reachedEnd = position >= obs.durationMs - END_MARGIN_MS;
  return {
    ...rest,
    endedAt,
    msPlayed: playedMs + Math.max(0, position - lastProgressMs),
    skipped: trackChanged && !reachedEnd,
    reasonEnd: reachedEnd ? "trackdone" : trackChanged ? "fwdbtn" : "endplay",
  };
}

function nextReasonStart(play: FinishedPlay): string | null {
  return play.reasonEnd === "trackdone" || play.reasonEnd === "fwdbtn" ? play.reasonEnd : null;
}

export function step(prev: Observation | null, snap: Snapshot | null, now: number, staleMs: number, sinceLastLookMs = 0): StepResult {
  if (!prev) return { current: snap ? begin(snap, now, null, Math.min(sinceLastLookMs, staleMs)) : null, finished: [] };
  const elapsed = now - prev.lastSeenAt;
  const gap = Math.min(elapsed, staleMs);
  const stale = elapsed > staleMs;
  const projected = prev.lastProgressMs + (prev.wasPlaying ? elapsed : 0);

  if (!snap) {
    const play = close(prev, stale ? null : projected, prev.lastSeenAt + (stale ? 0 : projected - prev.lastProgressMs), false);
    return { current: null, finished: [play] };
  }

  if (snap.trackUri !== prev.trackUri) {
    const nextStartedAt = begin(snap, now, null, gap).startedAt;
    const tail = prev.wasPlaying ? Math.min(Math.max(0, nextStartedAt - prev.lastSeenAt), elapsed) : 0;
    const play = stale ? close(prev, null, prev.lastSeenAt, true) : close(prev, prev.lastProgressMs + tail, prev.lastSeenAt + tail, true);
    return { current: begin(snap, now, nextReasonStart(play), gap), finished: [play] };
  }

  const delta = snap.progressMs - prev.lastProgressMs;
  const wrapped = delta < -BACKWARD_JUMP_MS && projected >= prev.durationMs - END_MARGIN_MS;
  const implausible = stale && (delta < 0 || delta > elapsed + SEEK_SLACK_MS);
  if (wrapped || implausible) {
    const play = implausible ? close(prev, null, prev.lastSeenAt, false) : close(prev, prev.durationMs, prev.lastSeenAt + (prev.durationMs - prev.lastProgressMs), false);
    return { current: begin(snap, now, implausible ? null : "trackdone", gap), finished: [play] };
  }

  const { progressMs, isPlaying, ...latest } = snap;
  return {
    current: {
      ...prev,
      ...latest,
      lastSeenAt: now,
      lastProgressMs: progressMs,
      playedMs: prev.playedMs + Math.min(Math.max(0, delta), elapsed + (snap.spoken ? 0 : SEEK_SLACK_MS)),
      wasPlaying: isPlaying,
    },
    finished: [],
  };
}

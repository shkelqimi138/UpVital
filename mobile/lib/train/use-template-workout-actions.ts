// Shared one-tap logging, online Undo and PR feedback for Today and Train.
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { friendlyMessage } from "../api/client";
import type { Template } from "../api/templates";
import type { HealthWorkoutSuggestion } from "../api/today";
import { deleteSession, getTemplatePrefill, type NewPr } from "../api/training-sessions";
import { useAuth } from "../auth/auth-context";
import { newClientId } from "./live-draft";
import { formFromDraft, oneTapInput, timedHealthWorkoutInput } from "./session-form";
import { localSessionDate } from "./session-format";
import { useStartLive } from "./use-start-live";
import { healthWorkoutIdForSave, pendingOneTapTemplateIds, type WorkoutSave } from "./workout-outbox";
import { getWorkoutOutbox } from "./workout-sync";

type LoggableTemplate = Pick<Template, "id" | "name" | "kind" | "defaultDurationMinutes" | "draft">;
type LoggedWorkout = { id: string; name: string; healthWorkoutId?: string };
const LOGGED_NOTICE_MS = 5_000;

export function useTemplateWorkoutActions(afterUndo: () => Promise<void>) {
  const router = useRouter();
  const { session, isGuest } = useAuth();
  const userId = session?.user.id;
  const { start, starting, openLive } = useStartLive();
  const [logging, setLogging] = useState<string | null>(null);
  const [logged, setLogged] = useState<LoggedWorkout | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [prs, setPrs] = useState<NewPr[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const loggingRef = useRef(false);

  useEffect(() => {
    // Leave time to Undo after the PR sheet is closed.
    if (!logged || prs.length > 0) return;
    const timer = setTimeout(() => setLogged(null), LOGGED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [logged, prs.length]);

  async function submitLog(id: string, makeSave: () => WorkoutSave | Promise<WorkoutSave>) {
    if (loggingRef.current || !userId) return;
    loggingRef.current = true;
    setLogging(id);
    setActionError(null);
    setLogged(null);
    try {
      const save = await makeSave();
      const saved = await getWorkoutOutbox(userId).submit(save);
      if (saved) {
        setLogged({ id: saved.id, name: save.name, healthWorkoutId: healthWorkoutIdForSave(save) });
        setPrs(saved.newPrs);
      }
    } catch (err) {
      setActionError(friendlyMessage(err));
    } finally {
      loggingRef.current = false;
      setLogging(null);
    }
  }

  async function logNow(template: LoggableTemplate) {
    if (template.kind === "timed" && !template.defaultDurationMinutes) {
      router.push({ pathname: "/train/session/[id]", params: { id: "new", templateId: template.id } });
      return;
    }
    if (!userId) return;
    const now = new Date();
    const { entries } = getWorkoutOutbox(userId).getSnapshot();
    if (pendingOneTapTemplateIds(entries, localSessionDate(now)).has(template.id)) return;
    await submitLog(template.id, async () => {
      const input = oneTapInput(template.draft ?? (await getTemplatePrefill(template.id)));
      return {
        kind: "session",
        clientId: newClientId(),
        name: input.name,
        templateId: template.id,
        startedAt: now.toISOString(),
        input,
      };
    });
  }

  async function logHealthWorkout(
    workout: HealthWorkoutSuggestion,
    label: string,
    template?: Pick<Template, "id" | "name">,
  ) {
    if (!userId || isGuest || (!template && workout.kind !== "timed")) return;
    const outbox = getWorkoutOutbox(userId);
    const { entries, resolvedHealthWorkoutIds } = outbox.getSnapshot();
    if (
      resolvedHealthWorkoutIds.has(workout.workoutId) ||
      entries.some(({ save }) => healthWorkoutIdForSave(save) === workout.workoutId)
    ) {
      return;
    }
    await submitLog(workout.workoutId, () => {
      const common = {
        clientId: newClientId(),
        startedAt: workout.startedAt,
        name: template?.name ?? label,
      };
      return template
        ? {
            ...common,
            kind: "template",
            templateId: template.id,
            durationSeconds: workout.durationSeconds ?? undefined,
            healthWorkoutId: workout.workoutId,
          }
        : { ...common, kind: "session", templateId: null, input: timedHealthWorkoutInput(workout, label) };
    });
  }

  async function undoLog() {
    if (!logged || undoing || !userId) return;
    setUndoing(true);
    setActionError(null);
    try {
      await deleteSession(logged.id, userId);
      if (logged.healthWorkoutId) getWorkoutOutbox(userId).allowHealthWorkout(logged.healthWorkoutId);
      setLogged(null);
      void afterUndo();
    } catch (err) {
      setActionError(friendlyMessage(err));
    } finally {
      setUndoing(false);
    }
  }

  function editLog() {
    if (!logged) return;
    setLogged(null);
    router.push({ pathname: "/train/session/[id]", params: { id: logged.id } });
  }

  async function startTemplate(template: LoggableTemplate) {
    setActionError(null);
    const message = await start(template.id, async (unit) =>
      formFromDraft(await getTemplatePrefill(template.id), unit, false),
    );
    if (message) setActionError(message);
  }

  return {
    logging,
    logged,
    undoing,
    prs,
    closePrs: () => setPrs([]),
    actionError,
    logNow,
    logHealthWorkout,
    undoLog,
    editLog,
    startTemplate,
    starting,
    openLive,
  };
}

// Shared Log / Start, online Undo and PR feedback for template cards in Today and Train.
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { friendlyMessage } from "../api/client";
import type { Template } from "../api/templates";
import { deleteSession, getTemplatePrefill, type NewPr } from "../api/training-sessions";
import { useAuth } from "../auth/auth-context";
import { newClientId } from "./live-draft";
import { formFromDraft, oneTapInput } from "./session-form";
import { localSessionDate } from "./session-format";
import { useStartLive } from "./use-start-live";
import { getWorkoutOutbox } from "./workout-sync";

type LoggableTemplate = Pick<Template, "id" | "name" | "kind" | "defaultDurationMinutes" | "draft">;
const LOGGED_NOTICE_MS = 10_000;

export function useTemplateWorkoutActions(afterUndo: () => Promise<void>) {
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id;
  const { start, starting, openLive } = useStartLive();
  const [logging, setLogging] = useState<string | null>(null);
  const [logged, setLogged] = useState<{ id: string; name: string } | null>(null);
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

  async function logNow(template: LoggableTemplate) {
    if (template.kind === "timed" && !template.defaultDurationMinutes) {
      router.push({ pathname: "/train/session/[id]", params: { id: "new", templateId: template.id } });
      return;
    }
    if (loggingRef.current || !userId) return;
    const outbox = getWorkoutOutbox(userId);
    const now = new Date();
    const day = localSessionDate(now);
    if (
      outbox
        .getSnapshot()
        .entries.some(
          ({ save, error }) =>
            !error &&
            save.kind === "session" &&
            save.input.source === "one_tap" &&
            save.templateId === template.id &&
            localSessionDate(new Date(save.startedAt)) === day,
        )
    )
      return;
    loggingRef.current = true;
    setLogging(template.id);
    setActionError(null);
    setLogged(null);
    try {
      const input = oneTapInput(template.draft ?? (await getTemplatePrefill(template.id)));
      const saved = await outbox.submit({
        kind: "session",
        clientId: newClientId(),
        name: input.name,
        templateId: template.id,
        startedAt: now.toISOString(),
        input,
      });
      if (saved) {
        setLogged({ id: saved.id, name: input.name });
        setPrs(saved.newPrs);
      }
    } catch (err) {
      setActionError(friendlyMessage(err));
    } finally {
      loggingRef.current = false;
      setLogging(null);
    }
  }

  async function undoLog() {
    if (!logged || undoing) return;
    setUndoing(true);
    setActionError(null);
    try {
      await deleteSession(logged.id);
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
    undoLog,
    editLog,
    startTemplate,
    starting,
    openLive,
  };
}

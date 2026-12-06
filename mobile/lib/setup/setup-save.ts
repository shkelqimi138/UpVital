// Runs setup saves in order so a retry or skip can resume at the first unfinished write.
export type SetupSave = {
  label: string;
  optional: boolean;
  write: () => Promise<unknown>;
};

export type SetupSaveFailure = { index: number; label: string; optional: boolean; error: unknown };

export async function runSetupSaves(
  tasks: readonly SetupSave[],
  start: number,
): Promise<SetupSaveFailure | null> {
  for (let index = start; index < tasks.length; index += 1) {
    const task = tasks[index];
    try {
      await task.write();
    } catch (error) {
      return { index, label: task.label, optional: task.optional, error };
    }
  }
  return null;
}

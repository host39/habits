/** Prevent overlapping writes initiated by one tab. */
export function createSaveGate() {
  let pending = false;
  return async (save: () => Promise<boolean>): Promise<boolean> => {
    if (pending) return false;
    pending = true;
    try {
      return await save();
    } finally {
      pending = false;
    }
  };
}

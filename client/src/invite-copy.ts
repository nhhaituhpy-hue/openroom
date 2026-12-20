/** A guest code is plain text, not a link (especially not an E2EE URL). */
export async function copyCode(code: string, clipboard: Pick<Clipboard, 'writeText'> | null | undefined): Promise<boolean> {
  if (!clipboard || !/^[A-Z0-9]+$/.test(code)) return false;
  try {
    await clipboard.writeText(code);
    return true;
  } catch { return false; }
}

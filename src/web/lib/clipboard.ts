/** Copies text, also where the Clipboard API is missing (plain HTTP) or refused (browsers built into apps). */
export async function copyText(value: string, near: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.readOnly = true;
    area.className = 'fixed top-0 left-0 opacity-0';
    // Next to the button: outside an open dialog it could not take the focus.
    near.after(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    near.focus({ preventScroll: true });
    return copied;
  }
}

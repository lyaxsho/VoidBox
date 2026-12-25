/** The picks after a click on `id`. With Shift, everything between the last one and this is added; otherwise this one flips. */
export function pickedAfter(picked: Set<string>, order: string[], last: string | null, id: string, range: boolean): Set<string> {
  const next = new Set(picked), from = last === null ? -1 : order.indexOf(last), to = order.indexOf(id);
  if (range && from >= 0 && to >= 0) order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((x) => next.add(x));
  else if (!next.delete(id)) next.add(id);
  return next;
}

/** On mouse down: Shift+click picks a range of files, not of text. */
export const keepText = (event: { shiftKey: boolean; preventDefault: () => void }) => { if (event.shiftKey) event.preventDefault(); };

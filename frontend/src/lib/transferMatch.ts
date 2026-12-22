/** Which saved uploads the files picked after a reload belong to. */
export interface Matchable { id: string; name: string; pickName?: string; size: number; lastModified: number; dir?: string; group?: { name: string } }

const key = (name: string, size: number, at: number) => `${name}|${size}|${at}`;

/**
 * A file is the same one when name, size and date match. Copies of one file in several folders look
 * alike, so those are told apart by their path (a picked folder has one); without a path they are
 * left in the list rather than put in the wrong folder.
 */
export function matchSaved<S extends Matchable, F extends { name: string; size: number; lastModified: number; webkitRelativePath?: string }>(saved: S[], files: F[]) {
  const byKey = new Map<string, S[]>();
  for (const s of saved) {
    const k = key(s.pickName ?? s.name, s.size, s.lastModified);
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  const matches: { saved: S; file: F }[] = [];
  const others: F[] = [];
  let unclear = 0;
  for (const file of files) {
    const rows = byKey.get(key(file.name, file.size, file.lastModified)) ?? [];
    let row = rows.length === 1 ? rows[0] : undefined;
    if (rows.length > 1) {
      // "Work/Notes/a.txt" -> "Notes": the picked folder itself may have been renamed for the upload.
      const dir = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1, -1).join('/') : null;
      row = dir === null ? undefined : rows.find((r) => (r.dir ?? '') === dir);
      if (!row) unclear++;
    }
    if (row) {
      matches.push({ saved: row, file });
      byKey.set(key(file.name, file.size, file.lastModified), rows.filter((r) => r !== row));
    } else if (!rows.length) others.push(file);
  }
  return { matches, others, unclear };
}

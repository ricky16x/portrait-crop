export const printName = (original: string) => `${original.replace(/\.[^.]+$/, '') || 'photo'}-4x6.jpg`;

/** Phones reuse names like image.jpg, and a ZIP can't hold two files with the same one. */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

// Converts composite IDs like "[Gmail]/Sent Mail:807" into a unique,
// collision-free CSS <custom-ident> valid for view-transition-name.
export const vtThreadName = (id: string): string =>
  "quicksilver_vt_" +
  Array.from(id, (ch) =>
    /[a-zA-Z0-9]/.test(ch) ? ch : `_${ch.codePointAt(0)?.toString(36)}_`,
  ).join("");

import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export type Status = "valid_ke" | "international" | "invalid";
export interface Sighting { name: string | null; original: string; seconds: number }
export interface Contact {
  name: string | null;
  original: string;
  normalized: string | null;
  status: Status;
  sightings: number;
  firstSeenSeconds: number;
  sameNameAsAnotherNumber: boolean;
}

export function normalize(raw: string): { normalized: string | null; status: Status } {
  const p = parsePhoneNumberFromString(raw, "KE");
  if (!p || !p.isValid()) return { normalized: null, status: "invalid" };
  return { normalized: p.number, status: p.country === "KE" ? "valid_ke" : "international" };
}

const PHONE = /\+?\d[\d \-().]{5,17}\d/g;
const NAME = /^\p{L}[\p{L}'’. \-]{1,59}$/u;
const UI_WORDS = /^(mobile|phone|contacts?|search|call|message|whatsapp|home|work|recents?|favou?rites?)$/i;

function asName(text: string): string | null {
  const t = text.replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, "");
  return NAME.test(t) && !UI_WORDS.test(t) ? t : null;
}

/** Name = other text on the number's line, else the line above it. */
export function extract(text: string, seconds: number): Sighting[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const found: Sighting[] = [];
  lines.forEach((line, i) => {
    for (const match of line.match(PHONE) ?? []) {
      const original = match.trim();
      const digits = original.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15 || !/^(\+|0|254)/.test(original)) continue;
      const name = asName(line.replace(match, " ")) ?? (i > 0 ? asName(lines[i - 1]) : null);
      found.push({ name, original, seconds });
    }
  });
  return found;
}

/** Merges on phone number only. Matching names are flagged, never merged. */
export function dedupe(sightings: Sighting[]): Contact[] {
  const groups = new Map<string, Sighting[]>();
  for (const s of sightings) {
    const key = normalize(s.original).normalized ?? s.original.replace(/\D/g, "");
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const contacts: Contact[] = [...groups.values()].map((g) => {
    const votes = new Map<string, number>();
    for (const s of g) if (s.name) votes.set(s.name, (votes.get(s.name) ?? 0) + 1);
    const name = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      name,
      original: g[0].original,
      ...normalize(g[0].original),
      sightings: g.length,
      firstSeenSeconds: Math.min(...g.map((s) => s.seconds)),
      sameNameAsAnotherNumber: false,
    };
  });
  for (const c of contacts) {
    c.sameNameAsAnotherNumber = !!c.name &&
      contacts.some((o) => o !== c && o.name?.toLowerCase() === c.name!.toLowerCase());
  }
  return contacts;
}

export function toCsv(rows: Contact[]): string {
  const cols = ["name", "original", "normalized", "status", "sightings", "firstSeenSeconds", "sameNameAsAnotherNumber"] as const;
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}

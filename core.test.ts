import { test } from "node:test";
import assert from "node:assert/strict";
import { dedupe, extract, normalize } from "./core";

test("normalizes Kenyan formats", () => {
  for (const n of ["0712345678", "+254712345678", "254712345678"])
    assert.equal(normalize(n).normalized, "+254712345678");
  assert.equal(normalize("0112345678").status, "valid_ke");
  assert.equal(normalize("07123").status, "invalid");
});

test("pairs names and merges by number only", () => {
  const seen = [
    ...extract("Jane Wanjiku\n0712 345 678", 0),
    ...extract("Jane Wanjiku +254712345678", 1),
    ...extract("Jane Wanjiku\n0723456789", 2),
  ];
  const out = dedupe(seen);
  assert.equal(out.length, 2);
  assert.equal(out[0].sightings, 2);
  assert.ok(out.every((c) => c.sameNameAsAnotherNumber));
});

// Tests i18n — parité des clés entre les 3 langues (aucune clé manquante).
import { describe, it, expect } from "vitest";
import fr from "@/i18n/fr";
import en from "@/i18n/en";
import mg from "@/i18n/mg";

type Dict = Record<string, unknown>;

function flatten(obj: Dict, prefix = ""): Set<string> {
  const keys = new Set<string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "object" && v !== null) {
      for (const sub of flatten(v as Dict, key)) keys.add(sub);
    } else {
      keys.add(key);
    }
  }
  return keys;
}

const frKeys = flatten(fr as unknown as Dict);

describe("i18n", () => {
  it("les 3 langues couvrent exactement les mêmes clés que le français", () => {
    for (const [name, dict] of [["en", en], ["mg", mg]] as const) {
      const keys = flatten(dict as unknown as Dict);
      const missing = [...frKeys].filter((k) => !keys.has(k));
      const extra = [...keys].filter((k) => !frKeys.has(k));
      expect(missing, `${name} : clés manquantes ${missing.slice(0, 8).join(", ")}`).toEqual([]);
      expect(extra, `${name} : clés en trop ${extra.slice(0, 8).join(", ")}`).toEqual([]);
    }
  });

  it("les clés critiques existent", () => {
    for (const key of [
      "common.save", "pos.pay", "pos.totalTtc", "products.addProduct", "accounting.trialBalance",
      "license.activate", "nav.dashboard", "settings.maintenance.backupNow", "wizard.step1Title",
    ]) {
      expect(frKeys.has(key), key).toBe(true);
    }
  });
});

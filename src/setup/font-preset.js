export function fontFamilyNames(row = {}) {
  if (Array.isArray(row.fontFamilies) && row.fontFamilies.length > 0) {
    return [...row.fontFamilies];
  }
  return typeof row.fontFamily === "string" && row.fontFamily.length > 0 ? [row.fontFamily] : [];
}

/** Exact Ghostty lines a selected font preset needs; empty for other rows. */
export function fontRecipeLines(row = {}) {
  return fontFamilyNames(row).map((family) => `font-family = "${family}"`);
}

/** One compact completion line naming the preset and its exact recipe. */
export function fontPresetLine(row = {}) {
  const families = fontFamilyNames(row);
  if (families.length === 0) return null;
  const recipes = families.map((family) => `font-family = "${family}"`);
  const alternatives = families.slice(1).map((family) => `"${family}"`);
  const recipe =
    recipes.length === 1
      ? recipes[0]
      : `${recipes[0]}${alternatives.length > 0 ? ` (or ${alternatives.join(" or ")})` : ""}`;
  const label = typeof row.title === "string" && row.title.length > 0 ? row.title : families.join(" / ");
  return `Font preset: ${label}. Add ${recipe} to the Ghostty config that sets your font (Suitup does not edit it or change font-size).`;
}

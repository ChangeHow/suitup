import { deepFreeze } from "./immutable.js";

function terminalFaces(prefix, extension, directory = "") {
  return ["Regular", "Bold", "Italic", "BoldItalic"].map((face) => {
    const target = `${prefix}-${face}.${extension}`;
    return { source: directory + target, target };
  });
}

function monaspace(family) {
  return {
    label: `Monaspace ${family}`,
    version: "1.400",
    asset: "monaspace-static-v1.400.zip",
    url: "https://github.com/githubnext/monaspace/releases/download/v1.400/monaspace-static-v1.400.zip",
    sha256: "ab66d71be751495f679727332a3345597943bd4d7beebca03f5cde04bf994de7",
    files: terminalFaces(`Monaspace${family}`, "otf", `Static Fonts/Monaspace ${family}/`),
  };
}

/** Review and installation use the same verified release manifest. */
export const FONT_PACKAGES = deepFreeze({
  "font-maple-mono-nf-cn": {
    label: "Maple Mono NF CN",
    version: "7.9",
    asset: "MapleMono-NF-CN-unhinted.zip",
    url: "https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMono-NF-CN-unhinted.zip",
    sha256: "ab88522932cf4015dffeaef6dedc59a22a5fefecdcc6e583d9fcd997da5b7cac",
    files: terminalFaces("MapleMono-NF-CN", "ttf"),
  },
  "font-monaspace-argon": monaspace("Argon"),
  "font-monaspace-neon": monaspace("Neon"),
  "font-monaspace-krypton": monaspace("Krypton"),
  "font-monaspace-radon": monaspace("Radon"),
  "font-monaspace-xenon": monaspace("Xenon"),
});

export function fontRecipeLines({ fontFamily, fontFamilies }) {
  const families = fontFamilies?.length ? fontFamilies : fontFamily ? [fontFamily] : [];
  return families.map((family) => `font-family = "${family}"`);
}

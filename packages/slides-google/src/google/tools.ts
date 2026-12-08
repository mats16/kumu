// build が使うテーマとデッキの部品を、deck の作業の theme.ts と @kumu/google から取る。
import { needBrand } from "@kumu/google";
import { deckFont, deckParts, numberReqs, resolved, themeDiff, themePages, themeReqs } from "@kumu/slides-core/theme";
import type { DeckTheme } from "./build.ts";

export const deckThemeTools: DeckTheme = {
  resolved: (deck, p) => resolved(deck as unknown as { reqs: Record<string, unknown>[] }, p), // Deck は reqs を持つ（BuildDeck には書かない）
  deckFont,
  needBrand: (copyright) => needBrand(copyright ?? ""),
  themePages,
  themeDiff,
  themeReqs,
  deckParts,
  numberReqs,
};

import { addIcon } from "obsidian";

export const DECK_ICON_ID = "deck-builder-cards";

export const DECK_ICON_SVG = `<g fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"><path d="M 21.24 58.23 L 19.29 58.23 A 5.71 5.71 0 0 1 13.57 52.51 L 13.57 14.71 A 5.71 5.71 0 0 1 19.29 9 L 43.02 9 A 5.71 5.71 0 0 1 48.73 14.71 L 48.73 20.2"/><path d="M 28.9 65.54 L 25 63.93 A 5.71 5.71 0 0 1 21.91 56.46 L 36.38 21.54 A 5.71 5.71 0 0 1 43.84 18.45 L 65.77 27.53 A 5.71 5.71 0 0 1 68.86 35 L 67.9 37.31"/><rect x="0" y="-49.23" width="35.16" height="49.23" rx="5.71" transform="translate(26.76 66.14) rotate(45)"/></g>`;

export function registerDeckIcons(): void {
	addIcon(DECK_ICON_ID, DECK_ICON_SVG);
}

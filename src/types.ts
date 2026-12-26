export const DECK_VIEW_TYPE = "deck-builder-view";
export const DECK_FILE_EXTENSION = "deck";

export type PresetCanvasColor = "1" | "2" | "3" | "4" | "5" | "6";
export type CustomHexColor = `#${string}`;
export type CanvasColor = PresetCanvasColor | CustomHexColor;

export type DeckGroupMode = "layout" | "type";
export type TypeGroupMatchMode = "primary" | "all";

export type CardEditableField = "title" | "value" | "typeLine" | "description" | "image";

export interface DeckCard {
	id: string;
	row: number;
	col: number;
	order: number;
	title: string;
	image: string;
	imagePosX: number;
	imagePosY: number;
	typeLine: string;
	description: string;
	value: number | null;
}

export interface DeckCardPatch {
	title?: string;
	image?: string;
	imagePosX?: number;
	imagePosY?: number;
	typeLine?: string;
	description?: string;
	value?: number | null;
}

export interface DeckViewState {
	compact: boolean;
	groupBy: DeckGroupMode;
	typeGroupMatch: TypeGroupMatchMode;
}

export interface DeckData {
	version: 3;
	cards: Record<string, DeckCard>;
	cellTitles: Record<string, string>;
	typeColors: Record<string, CanvasColor>;
	view: DeckViewState;
}

export interface DeckTypeSummary {
	key: string;
	label: string;
	count: number;
	color: CanvasColor | null;
}

export interface TypeGroupLane {
	key: string;
	label: string;
	color: CanvasColor | null;
	cardIds: string[];
	isUntyped: boolean;
}

export interface CellGroup {
	key: string;
	row: number;
	col: number;
	title: string;
	cards: DeckCard[];
}

export interface RowLayoutOptions {
	baseCellHeight: number;
	cardHeight: number;
	padY: number;
	stackStep: number;
	titleOffset: number;
	editingTitleCell?: { row: number; col: number } | null;
}

export interface RowLayoutMetrics {
	getRowHeight: (row: number) => number;
	getRowTop: (row: number) => number;
	worldYToRow: (worldY: number) => number;
	getVisibleRowRange: (worldTop: number, worldBottom: number) => { startRow: number; endRow: number };
}

export interface WorldRect {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

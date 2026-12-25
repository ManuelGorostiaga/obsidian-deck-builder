export const DECK_VIEW_TYPE = "deck-builder-view";
export const DECK_FILE_EXTENSION = "deck";

export type PresetCanvasColor = "1" | "2" | "3" | "4" | "5" | "6";
export type CustomHexColor = `#${string}`;
export type CanvasColor = PresetCanvasColor | CustomHexColor;

export type DeckGroupMode = "layout" | "type";
export type TypeGroupMatchMode = "primary" | "all";

export interface DeckCard {
	id: string;
	title: string;
	image: string;
	typeLine: string;
	description: string;
	value: number | null;
}

export interface DeckCardInput {
	title: string;
	image: string;
	typeLine: string;
	description: string;
	value: number | null;
}

export interface VerticalLane {
	id: string;
	title: string;
	cardIds: string[];
}

export interface HorizontalLane {
	id: string;
	title: string;
	collapsed: boolean;
	lanes: VerticalLane[];
}

export interface DeckViewState {
	compact: boolean;
	groupBy: DeckGroupMode;
	typeGroupMatch: TypeGroupMatchMode;
}

export interface DeckData {
	version: 1;
	rows: HorizontalLane[];
	cards: Record<string, DeckCard>;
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

export interface DeckStats {
	cardCount: number;
	totalValue: number;
	valuedCardCount: number;
}

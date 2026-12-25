import { isValidCanvasColor } from "./color-utils";
import {
	CanvasColor,
	DeckCard,
	DeckCardInput,
	DeckData,
	DeckStats,
	DeckTypeSummary,
	HorizontalLane,
	TypeGroupLane,
	VerticalLane
} from "./types";

const DASH_ONLY_PATTERN = /^[-–—]+$/;
const UNTYPED_LANE_KEY = "__untyped__";

export function generateId(prefix: string): string {
	const randomPart = Math.random().toString(36).slice(2, 10);
	const timePart = Date.now().toString(36);
	return `${prefix}_${timePart}_${randomPart}`;
}

export function normalizeTypeKey(typeName: string): string {
	return typeName.trim().toLowerCase();
}

export function parseTypeLine(typeLine: string): string[] {
	const trimmed = typeLine.trim();
	if (trimmed.length === 0) {
		return [];
	}

	const tokens = trimmed.split(/\s+/);
	const result: string[] = [];
	const seen = new Set<string>();

	for (const token of tokens) {
		if (token.length === 0 || DASH_ONLY_PATTERN.test(token)) {
			continue;
		}
		const normalized = normalizeTypeKey(token);
		if (!seen.has(normalized)) {
			seen.add(normalized);
			result.push(token);
		}
	}

	return result;
}

export function getFirstColoredType(
	card: DeckCard,
	typeColors: Record<string, CanvasColor>
): { key: string; label: string; color: CanvasColor } | null {
	const types = parseTypeLine(card.typeLine);
	for (const label of types) {
		const key = normalizeTypeKey(label);
		const color = typeColors[key];
		if (color !== undefined) {
			return { key, label, color };
		}
	}
	return null;
}

export function getCardColor(
	card: DeckCard,
	typeColors: Record<string, CanvasColor>
): CanvasColor | null {
	const colored = getFirstColoredType(card, typeColors);
	return colored ? colored.color : null;
}

export function createDefaultDeck(): DeckData {
	return {
		version: 1,
		rows: [
			{
				id: generateId("row"),
				title: "Main Deck",
				collapsed: false,
				lanes: [
					{ id: generateId("lane"), title: "Lane 1", cardIds: [] },
					{ id: generateId("lane"), title: "Lane 2", cardIds: [] },
					{ id: generateId("lane"), title: "Lane 3", cardIds: [] }
				]
			}
		],
		cards: {},
		typeColors: {},
		view: {
			compact: false,
			groupBy: "layout",
			typeGroupMatch: "primary"
		}
	};
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error(`Invalid deck data: expected object for ${label}`);
	}
	return value as Record<string, unknown>;
}

function parseCardRecord(cardId: string, raw: unknown): DeckCard {
	const obj = assertRecord(raw, `cards["${cardId}"]`);
	if (typeof obj.id !== "string" || obj.id !== cardId) {
		throw new Error(`Invalid card id for cards["${cardId}"]`);
	}
	if (typeof obj.title !== "string") {
		throw new Error(`Invalid card title for "${cardId}"`);
	}
	if (typeof obj.image !== "string") {
		throw new Error(`Invalid card image for "${cardId}"`);
	}
	if (typeof obj.typeLine !== "string") {
		throw new Error(`Invalid card typeLine for "${cardId}"`);
	}
	if (typeof obj.description !== "string") {
		throw new Error(`Invalid card description for "${cardId}"`);
	}
	if (obj.value !== null && (typeof obj.value !== "number" || !Number.isFinite(obj.value))) {
		throw new Error(`Invalid card numeric value for "${cardId}"`);
	}
	return {
		id: obj.id,
		title: obj.title,
		image: obj.image,
		typeLine: obj.typeLine,
		description: obj.description,
		value: obj.value
	};
}

export function parseDeckJson(raw: string): DeckData {
	if (raw.trim().length === 0) {
		return createDefaultDeck();
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(`Failed to parse .deck JSON: ${(error as Error).message}`);
	}

	const root = assertRecord(parsed, "root");
	if (root.version !== 1) {
		throw new Error(`Unsupported .deck version: ${String(root.version)}`);
	}

	const rawCards = assertRecord(root.cards, "cards");
	const cards: Record<string, DeckCard> = {};
	for (const [cardId, rawCard] of Object.entries(rawCards)) {
		cards[cardId] = parseCardRecord(cardId, rawCard);
	}

	if (!Array.isArray(root.rows)) {
		throw new Error("Invalid deck data: rows must be an array");
	}

	const referencedCardIds = new Set<string>();
	const rows: HorizontalLane[] = root.rows.map((rawRow, rowIdx) => {
		const rowObj = assertRecord(rawRow, `rows[${rowIdx}]`);
		if (typeof rowObj.id !== "string" || rowObj.id.length === 0) {
			throw new Error(`Invalid row id at rows[${rowIdx}]`);
		}
		if (typeof rowObj.title !== "string") {
			throw new Error(`Invalid row title at rows[${rowIdx}]`);
		}
		if (typeof rowObj.collapsed !== "boolean") {
			throw new Error(`Invalid row collapsed flag at rows[${rowIdx}]`);
		}
		if (!Array.isArray(rowObj.lanes)) {
			throw new Error(`Invalid lanes array at rows[${rowIdx}]`);
		}

		const lanes: VerticalLane[] = rowObj.lanes.map((rawLane, laneIdx) => {
			const laneObj = assertRecord(rawLane, `rows[${rowIdx}].lanes[${laneIdx}]`);
			if (typeof laneObj.id !== "string" || laneObj.id.length === 0) {
				throw new Error(`Invalid lane id at rows[${rowIdx}].lanes[${laneIdx}]`);
			}
			if (typeof laneObj.title !== "string") {
				throw new Error(`Invalid lane title at rows[${rowIdx}].lanes[${laneIdx}]`);
			}
			if (!Array.isArray(laneObj.cardIds)) {
				throw new Error(`Invalid cardIds array at rows[${rowIdx}].lanes[${laneIdx}]`);
			}

			const cardIds: string[] = laneObj.cardIds.map((rawCardId, cardIdx) => {
				if (typeof rawCardId !== "string") {
					throw new Error(`Invalid cardId at rows[${rowIdx}].lanes[${laneIdx}].cardIds[${cardIdx}]`);
				}
				if (!Object.prototype.hasOwnProperty.call(cards, rawCardId)) {
					throw new Error(`Lane "${laneObj.id}" references missing card "${rawCardId}"`);
				}
				if (referencedCardIds.has(rawCardId)) {
					throw new Error(`Card "${rawCardId}" is referenced in multiple lanes`);
				}
				referencedCardIds.add(rawCardId);
				return rawCardId;
			});

			return {
				id: laneObj.id,
				title: laneObj.title,
				cardIds
			};
		});

		return {
			id: rowObj.id,
			title: rowObj.title,
			collapsed: rowObj.collapsed,
			lanes
		};
	});

	for (const cardId of Object.keys(cards)) {
		if (!referencedCardIds.has(cardId)) {
			throw new Error(`Card "${cardId}" is not placed in any lane`);
		}
	}

	const rawTypeColors = assertRecord(root.typeColors, "typeColors");
	const typeColors: Record<string, CanvasColor> = {};
	for (const [key, value] of Object.entries(rawTypeColors)) {
		const normalizedKey = normalizeTypeKey(key);
		if (normalizedKey.length === 0) {
			throw new Error("Invalid empty key in typeColors");
		}
		if (!isValidCanvasColor(value)) {
			throw new Error(`Invalid color "${String(value)}" for type "${key}"`);
		}
		typeColors[normalizedKey] = value;
	}

	const rawView = assertRecord(root.view, "view");
	if (typeof rawView.compact !== "boolean") {
		throw new Error("Invalid view.compact flag");
	}
	if (rawView.groupBy !== "layout" && rawView.groupBy !== "type") {
		throw new Error(`Invalid view.groupBy value: "${String(rawView.groupBy)}"`);
	}
	if (rawView.typeGroupMatch !== "primary" && rawView.typeGroupMatch !== "all") {
		throw new Error(`Invalid view.typeGroupMatch value: "${String(rawView.typeGroupMatch)}"`);
	}

	return {
		version: 1,
		rows,
		cards,
		typeColors,
		view: {
			compact: rawView.compact,
			groupBy: rawView.groupBy,
			typeGroupMatch: rawView.typeGroupMatch
		}
	};
}

export function serializeDeck(deck: DeckData): string {
	return `${JSON.stringify(deck, null, "\t")}\n`;
}

export function findRow(deck: DeckData, rowId: string): HorizontalLane {
	const row = deck.rows.find((candidate) => candidate.id === rowId);
	if (!row) {
		throw new Error(`Horizontal lane "${rowId}" not found`);
	}
	return row;
}

export function findLane(deck: DeckData, rowId: string, laneId: string): VerticalLane {
	const row = findRow(deck, rowId);
	const lane = row.lanes.find((candidate) => candidate.id === laneId);
	if (!lane) {
		throw new Error(`Vertical lane "${laneId}" not found in horizontal lane "${rowId}"`);
	}
	return lane;
}

export function findCard(deck: DeckData, cardId: string): DeckCard {
	const card = deck.cards[cardId];
	if (!card) {
		throw new Error(`Card "${cardId}" not found`);
	}
	return card;
}

export function findCardLocation(
	deck: DeckData,
	cardId: string
): { row: HorizontalLane; lane: VerticalLane; index: number } {
	for (const row of deck.rows) {
		for (const lane of row.lanes) {
			const index = lane.cardIds.indexOf(cardId);
			if (index !== -1) {
				return { row, lane, index };
			}
		}
	}
	throw new Error(`Card "${cardId}" is not located in any lane`);
}

export function getOrderedCardIds(deck: DeckData): string[] {
	const ordered: string[] = [];
	for (const row of deck.rows) {
		for (const lane of row.lanes) {
			for (const cardId of lane.cardIds) {
				findCard(deck, cardId);
				ordered.push(cardId);
			}
		}
	}
	return ordered;
}

export function collectDeckTypes(deck: DeckData): DeckTypeSummary[] {
	const map = new Map<string, { label: string; count: number }>();

	for (const cardId of getOrderedCardIds(deck)) {
		const card = findCard(deck, cardId);
		const types = parseTypeLine(card.typeLine);
		for (const label of types) {
			const key = normalizeTypeKey(label);
			const existing = map.get(key);
			if (existing) {
				existing.count += 1;
			} else {
				map.set(key, { label, count: 1 });
			}
		}
	}

	const summaries: DeckTypeSummary[] = [];
	for (const [key, entry] of map.entries()) {
		summaries.push({
			key,
			label: entry.label,
			count: entry.count,
			color: deck.typeColors[key] ?? null
		});
	}

	summaries.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
	return summaries;
}

export function buildTypeGroupLanes(deck: DeckData): TypeGroupLane[] {
	const laneMap = new Map<string, TypeGroupLane>();
	const untypedCardIds: string[] = [];

	const addCardToTypeLane = (label: string, cardId: string): void => {
		const key = normalizeTypeKey(label);
		const existing = laneMap.get(key);
		if (existing) {
			existing.cardIds.push(cardId);
		} else {
			laneMap.set(key, {
				key,
				label,
				color: deck.typeColors[key] ?? null,
				cardIds: [cardId],
				isUntyped: false
			});
		}
	};

	for (const cardId of getOrderedCardIds(deck)) {
		const card = findCard(deck, cardId);
		const types = parseTypeLine(card.typeLine);

		if (types.length === 0) {
			untypedCardIds.push(cardId);
			continue;
		}

		if (deck.view.typeGroupMatch === "all") {
			for (const label of types) {
				addCardToTypeLane(label, cardId);
			}
		} else {
			const firstColored = getFirstColoredType(card, deck.typeColors);
			const primaryLabel = firstColored ? firstColored.label : types[0];
			addCardToTypeLane(primaryLabel, cardId);
		}
	}

	const lanes = Array.from(laneMap.values());
	lanes.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));

	if (untypedCardIds.length > 0) {
		lanes.push({
			key: UNTYPED_LANE_KEY,
			label: "Untyped",
			color: null,
			cardIds: untypedCardIds,
			isUntyped: true
		});
	}

	return lanes;
}

export function getDeckStats(deck: DeckData): DeckStats {
	const cardIds = getOrderedCardIds(deck);
	let totalValue = 0;
	let valuedCardCount = 0;

	for (const cardId of cardIds) {
		const card = findCard(deck, cardId);
		if (card.value !== null) {
			totalValue += card.value;
			valuedCardCount += 1;
		}
	}

	return {
		cardCount: cardIds.length,
		totalValue,
		valuedCardCount
	};
}

export function addHorizontalLane(deck: DeckData, title: string): HorizontalLane {
	const newRow: HorizontalLane = {
		id: generateId("row"),
		title,
		collapsed: false,
		lanes: [
			{
				id: generateId("lane"),
				title: "Lane 1",
				cardIds: []
			}
		]
	};
	deck.rows.push(newRow);
	return newRow;
}

export function deleteHorizontalLane(deck: DeckData, rowId: string): void {
	const index = deck.rows.findIndex((row) => row.id === rowId);
	if (index === -1) {
		throw new Error(`Horizontal lane "${rowId}" not found`);
	}
	const [removed] = deck.rows.splice(index, 1);
	for (const lane of removed.lanes) {
		for (const cardId of lane.cardIds) {
			delete deck.cards[cardId];
		}
	}
}

export function reorderHorizontalLane(
	deck: DeckData,
	sourceRowId: string,
	targetIndex: number
): void {
	const sourceIndex = deck.rows.findIndex((row) => row.id === sourceRowId);
	if (sourceIndex === -1) {
		throw new Error(`Horizontal lane "${sourceRowId}" not found`);
	}
	const clampedTarget = Math.max(0, Math.min(targetIndex, deck.rows.length));
	const [moved] = deck.rows.splice(sourceIndex, 1);
	const adjustedIndex = sourceIndex < clampedTarget ? clampedTarget - 1 : clampedTarget;
	deck.rows.splice(adjustedIndex, 0, moved);
}

export function addVerticalLane(deck: DeckData, rowId: string, title: string): VerticalLane {
	const row = findRow(deck, rowId);
	const newLane: VerticalLane = {
		id: generateId("lane"),
		title,
		cardIds: []
	};
	row.lanes.push(newLane);
	return newLane;
}

export function deleteVerticalLane(deck: DeckData, rowId: string, laneId: string): void {
	const row = findRow(deck, rowId);
	const index = row.lanes.findIndex((lane) => lane.id === laneId);
	if (index === -1) {
		throw new Error(`Vertical lane "${laneId}" not found in horizontal lane "${rowId}"`);
	}
	const [removed] = row.lanes.splice(index, 1);
	for (const cardId of removed.cardIds) {
		delete deck.cards[cardId];
	}
}

export function moveVerticalLane(
	deck: DeckData,
	sourceRowId: string,
	laneId: string,
	targetRowId: string,
	targetIndex: number
): void {
	const sourceRow = findRow(deck, sourceRowId);
	const targetRow = findRow(deck, targetRowId);
	const sourceIndex = sourceRow.lanes.findIndex((lane) => lane.id === laneId);
	if (sourceIndex === -1) {
		throw new Error(`Vertical lane "${laneId}" not found in horizontal lane "${sourceRowId}"`);
	}

	const [moved] = sourceRow.lanes.splice(sourceIndex, 1);
	let insertionIndex = Math.max(0, Math.min(targetIndex, targetRow.lanes.length));
	if (sourceRowId === targetRowId && sourceIndex < targetIndex) {
		insertionIndex = Math.max(0, Math.min(targetIndex - 1, targetRow.lanes.length));
	}
	targetRow.lanes.splice(insertionIndex, 0, moved);
}

export function createCardInLane(
	deck: DeckData,
	rowId: string,
	laneId: string,
	input: DeckCardInput,
	insertIndex?: number
): DeckCard {
	const lane = findLane(deck, rowId, laneId);
	const card: DeckCard = {
		id: generateId("card"),
		title: input.title,
		image: input.image,
		typeLine: input.typeLine,
		description: input.description,
		value: input.value
	};
	deck.cards[card.id] = card;

	if (insertIndex === undefined) {
		lane.cardIds.push(card.id);
	} else {
		const clamped = Math.max(0, Math.min(insertIndex, lane.cardIds.length));
		lane.cardIds.splice(clamped, 0, card.id);
	}

	return card;
}

export function updateCard(
	deck: DeckData,
	cardId: string,
	input: DeckCardInput
): DeckCard {
	const card = findCard(deck, cardId);
	card.title = input.title;
	card.image = input.image;
	card.typeLine = input.typeLine;
	card.description = input.description;
	card.value = input.value;
	return card;
}

export function duplicateCard(deck: DeckData, cardId: string): DeckCard {
	const original = findCard(deck, cardId);
	const location = findCardLocation(deck, cardId);
	return createCardInLane(
		deck,
		location.row.id,
		location.lane.id,
		{
			title: original.title,
			image: original.image,
			typeLine: original.typeLine,
			description: original.description,
			value: original.value
		},
		location.index + 1
	);
}

export function deleteCard(deck: DeckData, cardId: string): void {
	findCard(deck, cardId);
	const location = findCardLocation(deck, cardId);
	location.lane.cardIds.splice(location.index, 1);
	delete deck.cards[cardId];
}

export function moveCard(
	deck: DeckData,
	cardId: string,
	targetRowId: string,
	targetLaneId: string,
	targetIndex: number
): void {
	findCard(deck, cardId);
	const source = findCardLocation(deck, cardId);
	const targetLane = findLane(deck, targetRowId, targetLaneId);

	source.lane.cardIds.splice(source.index, 1);

	let insertionIndex = Math.max(0, Math.min(targetIndex, targetLane.cardIds.length));
	if (source.lane.id === targetLane.id && source.index < targetIndex) {
		insertionIndex = Math.max(0, Math.min(targetIndex - 1, targetLane.cardIds.length));
	}
	targetLane.cardIds.splice(insertionIndex, 0, cardId);
}

export function setTypeColor(
	deck: DeckData,
	typeKey: string,
	color: CanvasColor | null
): void {
	const normalized = normalizeTypeKey(typeKey);
	if (normalized.length === 0) {
		throw new Error("Type key cannot be empty");
	}
	if (color === null) {
		delete deck.typeColors[normalized];
		return;
	}
	if (!isValidCanvasColor(color)) {
		throw new Error(`Invalid canvas color "${String(color)}"`);
	}
	deck.typeColors[normalized] = color;
}

export function reassignCardTypeForGroupDrop(
	deck: DeckData,
	cardId: string,
	sourceTypeKey: string | null,
	targetTypeKey: string | null,
	targetTypeLabel: string | null
): void {
	const card = findCard(deck, cardId);
	if (targetTypeKey === null || targetTypeKey === UNTYPED_LANE_KEY) {
		card.typeLine = "";
		return;
	}
	if (targetTypeLabel === null || targetTypeLabel.trim().length === 0) {
		throw new Error("Target type label is required when moving card into a typed lane");
	}

	const normalizedTarget = normalizeTypeKey(targetTypeKey);
	const normalizedSource =
		sourceTypeKey !== null && sourceTypeKey !== UNTYPED_LANE_KEY
			? normalizeTypeKey(sourceTypeKey)
			: null;

	if (normalizedSource === normalizedTarget) {
		return;
	}

	const existingTypes = parseTypeLine(card.typeLine);
	const alreadyHasTarget = existingTypes.some(
		(token) => normalizeTypeKey(token) === normalizedTarget
	);

	if (alreadyHasTarget) {
		return;
	}

	if (normalizedSource === null) {
		card.typeLine = card.typeLine.trim().length === 0
			? targetTypeLabel
			: `${targetTypeLabel} ${card.typeLine.trim()}`;
		return;
	}

	const rawTokens = card.typeLine.trim().split(/\s+/);
	let replaced = false;
	const updatedTokens = rawTokens.map((token) => {
		if (!replaced && normalizeTypeKey(token) === normalizedSource) {
			replaced = true;
			return targetTypeLabel;
		}
		return token;
	});

	card.typeLine = replaced ? updatedTokens.join(" ") : `${targetTypeLabel} ${card.typeLine.trim()}`;
}

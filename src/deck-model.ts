import { isValidCanvasColor } from "./color-utils";
import {
	CanvasColor,
	CellGroup,
	DeckCard,
	DeckCardPatch,
	DeckData,
	DeckTypeSummary,
	RowLayoutMetrics,
	RowLayoutOptions,
	TypeGroupLane,
	WorldRect
} from "./types";

const DASH_ONLY_PATTERN = /^[-–—]+$/;
const CELL_KEY_PATTERN = /^-?\d+:-?\d+$/;
const UNTYPED_LANE_KEY = "__untyped__";

export function generateId(prefix: string): string {
	const randomPart = Math.random().toString(36).slice(2, 10);
	const timePart = Date.now().toString(36);
	return `${prefix}_${timePart}_${randomPart}`;
}

export function cellKey(row: number, col: number): string {
	assertInteger(row, "row");
	assertInteger(col, "col");
	return `${row}:${col}`;
}

export function parseCellKey(key: string): { row: number; col: number } {
	if (!CELL_KEY_PATTERN.test(key)) {
		throw new Error(`Invalid cell key: "${key}"`);
	}
	const [rowStr, colStr] = key.split(":");
	return {
		row: Number(rowStr),
		col: Number(colStr)
	};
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
		version: 3,
		cards: {},
		cellTitles: {},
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

function assertInteger(value: unknown, label: string): number {
	if (typeof value !== "number" || !Number.isInteger(value)) {
		throw new Error(`Invalid integer for ${label}: ${String(value)}`);
	}
	return value;
}

function assertPercentage(value: unknown, label: string): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
		throw new Error(`Invalid percentage for ${label}: ${String(value)}`);
	}
	return value;
}

function parseCellTitles(raw: unknown): Record<string, string> {
	const obj = assertRecord(raw, "cellTitles");
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(obj)) {
		parseCellKey(key);
		if (typeof value !== "string") {
			throw new Error(`Invalid title string for cellTitles["${key}"]`);
		}
		const trimmed = value.trim();
		if (trimmed.length > 0) {
			result[key] = trimmed;
		}
	}
	return result;
}

function parseTypeColors(raw: unknown): Record<string, CanvasColor> {
	const obj = assertRecord(raw, "typeColors");
	const typeColors: Record<string, CanvasColor> = {};
	for (const [key, value] of Object.entries(obj)) {
		const normalizedKey = normalizeTypeKey(key);
		if (normalizedKey.length === 0) {
			throw new Error("Invalid empty key in typeColors");
		}
		if (!isValidCanvasColor(value)) {
			throw new Error(`Invalid color "${String(value)}" for type "${key}"`);
		}
		typeColors[normalizedKey] = value;
	}
	return typeColors;
}

function parseViewState(raw: unknown): DeckData["view"] {
	const rawView = assertRecord(raw, "view");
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
		compact: rawView.compact,
		groupBy: rawView.groupBy,
		typeGroupMatch: rawView.typeGroupMatch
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
	if (root.version !== 3) {
		throw new Error(`Unsupported .deck version: ${String(root.version)}`);
	}

	const rawCards = assertRecord(root.cards, "cards");
	const cards: Record<string, DeckCard> = {};

	for (const [cardId, rawCard] of Object.entries(rawCards)) {
		const obj = assertRecord(rawCard, `cards["${cardId}"]`);
		if (typeof obj.id !== "string" || obj.id !== cardId) {
			throw new Error(`Invalid card id for cards["${cardId}"]`);
		}
		const row = assertInteger(obj.row, `cards["${cardId}"].row`);
		const col = assertInteger(obj.col, `cards["${cardId}"].col`);
		const order = assertInteger(obj.order, `cards["${cardId}"].order`);
		if (order < 0) {
			throw new Error(`Invalid negative order for cards["${cardId}"]`);
		}
		if (typeof obj.title !== "string") {
			throw new Error(`Invalid card title for "${cardId}"`);
		}
		if (typeof obj.image !== "string") {
			throw new Error(`Invalid card image for "${cardId}"`);
		}
		const imagePosX =
			obj.imagePosX === undefined
				? 50
				: assertPercentage(obj.imagePosX, `cards["${cardId}"].imagePosX`);
		const imagePosY =
			obj.imagePosY === undefined
				? 50
				: assertPercentage(obj.imagePosY, `cards["${cardId}"].imagePosY`);
		if (typeof obj.typeLine !== "string") {
			throw new Error(`Invalid card typeLine for "${cardId}"`);
		}
		if (typeof obj.description !== "string") {
			throw new Error(`Invalid card description for "${cardId}"`);
		}
		if (obj.value !== null && (typeof obj.value !== "number" || !Number.isFinite(obj.value))) {
			throw new Error(`Invalid card numeric value for "${cardId}"`);
		}

		cards[cardId] = {
			id: obj.id,
			row,
			col,
			order,
			title: obj.title,
			image: obj.image,
			imagePosX,
			imagePosY,
			typeLine: obj.typeLine,
			description: obj.description,
			value: obj.value
		};
	}

	const cellTitles = root.cellTitles === undefined ? {} : parseCellTitles(root.cellTitles);
	const typeColors = parseTypeColors(root.typeColors);
	const view = parseViewState(root.view);

	return {
		version: 3,
		cards,
		cellTitles,
		typeColors,
		view
	};
}

export function serializeDeck(deck: DeckData): string {
	return `${JSON.stringify(deck, null, "\t")}\n`;
}

export function getCellTitle(deck: DeckData, row: number, col: number): string {
	const key = cellKey(row, col);
	return deck.cellTitles[key] ?? "";
}

export function setCellTitle(deck: DeckData, row: number, col: number, title: string): void {
	const key = cellKey(row, col);
	const trimmed = title.trim();
	if (trimmed.length === 0) {
		delete deck.cellTitles[key];
	} else {
		deck.cellTitles[key] = trimmed;
	}
}

export function findCard(deck: DeckData, cardId: string): DeckCard {
	const card = deck.cards[cardId];
	if (!card) {
		throw new Error(`Card "${cardId}" not found`);
	}
	return card;
}

export function getCardsInCell(deck: DeckData, row: number, col: number): DeckCard[] {
	assertInteger(row, "row");
	assertInteger(col, "col");
	return Object.values(deck.cards)
		.filter((card) => card.row === row && card.col === col)
		.sort((a, b) => {
			if (a.order !== b.order) {
				return a.order - b.order;
			}
			return a.id.localeCompare(b.id);
		});
}

function normalizeCellOrder(deck: DeckData, row: number, col: number): void {
	const inCell = getCardsInCell(deck, row, col);
	inCell.forEach((card, index) => {
		card.order = index;
	});
}

export function getCellGroups(deck: DeckData): CellGroup[] {
	const map = new Map<string, CellGroup>();

	for (const card of Object.values(deck.cards)) {
		const key = cellKey(card.row, card.col);
		const existing = map.get(key);
		if (existing) {
			existing.cards.push(card);
		} else {
			map.set(key, {
				key,
				row: card.row,
				col: card.col,
				title: getCellTitle(deck, card.row, card.col),
				cards: [card]
			});
		}
	}

	for (const [key, title] of Object.entries(deck.cellTitles)) {
		if (title.trim().length === 0 || map.has(key)) {
			continue;
		}
		const { row, col } = parseCellKey(key);
		map.set(key, {
			key,
			row,
			col,
			title: title.trim(),
			cards: []
		});
	}

	const groups = Array.from(map.values());
	for (const group of groups) {
		group.cards.sort((a, b) => {
			if (a.order !== b.order) {
				return a.order - b.order;
			}
			return a.id.localeCompare(b.id);
		});
	}

	groups.sort((a, b) => {
		if (a.row !== b.row) {
			return a.row - b.row;
		}
		return a.col - b.col;
	});

	return groups;
}

export function computeRowLayoutMetrics(
	deck: DeckData,
	options: RowLayoutOptions
): RowLayoutMetrics {
	const rowHeights = new Map<number, number>();
	const groups = getCellGroups(deck);
	const editingCell = options.editingTitleCell ?? null;

	const registerCellHeight = (row: number, cardCount: number, hasTitle: boolean): void => {
		const stackHeight =
			cardCount > 0
				? options.cardHeight + (cardCount - 1) * options.stackStep
				: options.cardHeight;
		const needed = options.padY + (hasTitle ? options.titleOffset : 0) + stackHeight + options.padY;
		if (needed <= options.baseCellHeight) {
			return;
		}
		const current = rowHeights.get(row) ?? options.baseCellHeight;
		if (needed > current) {
			rowHeights.set(row, needed);
		}
	};

	let editingMatchedGroup = false;
	for (const group of groups) {
		const isEditing =
			editingCell !== null && editingCell.row === group.row && editingCell.col === group.col;
		if (isEditing) {
			editingMatchedGroup = true;
		}
		const hasTitle = group.title.length > 0 || isEditing;
		registerCellHeight(group.row, group.cards.length, hasTitle);
	}

	if (editingCell !== null && !editingMatchedGroup) {
		registerCellHeight(editingCell.row, 0, true);
	}

	const customRows = Array.from(rowHeights.keys()).sort((a, b) => a - b);

	const getRowHeight = (row: number): number => {
		return rowHeights.get(row) ?? options.baseCellHeight;
	};

	const getRowTop = (row: number): number => {
		let top = row * options.baseCellHeight;
		if (row > 0) {
			for (const r of customRows) {
				if (r >= 0 && r < row) {
					top += (rowHeights.get(r) as number) - options.baseCellHeight;
				}
			}
		} else if (row < 0) {
			for (const r of customRows) {
				if (r >= row && r < 0) {
					top -= (rowHeights.get(r) as number) - options.baseCellHeight;
				}
			}
		}
		return top;
	};

	const worldYToRow = (worldY: number): number => {
		if (customRows.length === 0) {
			return Math.floor(worldY / options.baseCellHeight);
		}

		const first = customRows[0];
		const firstTop = getRowTop(first);
		if (worldY < firstTop) {
			return first + Math.floor((worldY - firstTop) / options.baseCellHeight);
		}

		const last = customRows[customRows.length - 1];
		const afterLastTop = getRowTop(last + 1);
		if (worldY >= afterLastTop) {
			return last + 1 + Math.floor((worldY - afterLastTop) / options.baseCellHeight);
		}

		let lo = first;
		let hi = last;
		while (lo <= hi) {
			const mid = Math.floor((lo + hi) / 2);
			const top = getRowTop(mid);
			const bottom = top + getRowHeight(mid);
			if (worldY < top) {
				hi = mid - 1;
			} else if (worldY >= bottom) {
				lo = mid + 1;
			} else {
				return mid;
			}
		}

		throw new Error(`Unable to resolve row for world coordinate y=${worldY}`);
	};

	const getVisibleRowRange = (
		worldTop: number,
		worldBottom: number
	): { startRow: number; endRow: number } => {
		return {
			startRow: worldYToRow(worldTop),
			endRow: worldYToRow(worldBottom)
		};
	};

	return {
		getRowHeight,
		getRowTop,
		worldYToRow,
		getVisibleRowRange
	};
}

export function getOrderedCards(deck: DeckData): DeckCard[] {
	return Object.values(deck.cards).sort((a, b) => {
		if (a.row !== b.row) {
			return a.row - b.row;
		}
		if (a.col !== b.col) {
			return a.col - b.col;
		}
		if (a.order !== b.order) {
			return a.order - b.order;
		}
		return a.id.localeCompare(b.id);
	});
}

export function createCardInCell(
	deck: DeckData,
	row: number,
	col: number,
	initial: DeckCardPatch = {}
): DeckCard {
	assertInteger(row, "row");
	assertInteger(col, "col");

	const existing = getCardsInCell(deck, row, col);
	const card: DeckCard = {
		id: generateId("card"),
		row,
		col,
		order: existing.length,
		title: initial.title ?? "",
		image: initial.image ?? "",
		imagePosX:
			initial.imagePosX === undefined
				? 50
				: assertPercentage(initial.imagePosX, "initial.imagePosX"),
		imagePosY:
			initial.imagePosY === undefined
				? 50
				: assertPercentage(initial.imagePosY, "initial.imagePosY"),
		typeLine: initial.typeLine ?? "",
		description: initial.description ?? "",
		value: initial.value ?? null
	};
	deck.cards[card.id] = card;
	return card;
}

export function updateCard(deck: DeckData, cardId: string, patch: DeckCardPatch): DeckCard {
	const card = findCard(deck, cardId);
	if (patch.title !== undefined) {
		card.title = patch.title;
	}
	if (patch.image !== undefined) {
		card.image = patch.image;
	}
	if (patch.imagePosX !== undefined) {
		card.imagePosX = assertPercentage(patch.imagePosX, "patch.imagePosX");
	}
	if (patch.imagePosY !== undefined) {
		card.imagePosY = assertPercentage(patch.imagePosY, "patch.imagePosY");
	}
	if (patch.typeLine !== undefined) {
		card.typeLine = patch.typeLine;
	}
	if (patch.description !== undefined) {
		card.description = patch.description;
	}
	if (patch.value !== undefined) {
		if (patch.value !== null && !Number.isFinite(patch.value)) {
			throw new Error(`Invalid numeric card value: ${String(patch.value)}`);
		}
		card.value = patch.value;
	}
	return card;
}

export function duplicateCard(deck: DeckData, cardId: string): DeckCard {
	const original = findCard(deck, cardId);
	const inCell = getCardsInCell(deck, original.row, original.col);
	const originalIndex = inCell.findIndex((c) => c.id === cardId);

	const copy: DeckCard = {
		id: generateId("card"),
		row: original.row,
		col: original.col,
		order: originalIndex + 1,
		title: original.title,
		image: original.image,
		imagePosX: original.imagePosX,
		imagePosY: original.imagePosY,
		typeLine: original.typeLine,
		description: original.description,
		value: original.value
	};

	inCell.splice(originalIndex + 1, 0, copy);
	deck.cards[copy.id] = copy;
	inCell.forEach((c, idx) => {
		c.order = idx;
	});

	return copy;
}

export function deleteCard(deck: DeckData, cardId: string): void {
	const card = findCard(deck, cardId);
	const { row, col } = card;
	delete deck.cards[cardId];
	normalizeCellOrder(deck, row, col);
}

export function moveCardToCell(
	deck: DeckData,
	cardId: string,
	targetRow: number,
	targetCol: number,
	insertIndex?: number
): void {
	assertInteger(targetRow, "targetRow");
	assertInteger(targetCol, "targetCol");
	const card = findCard(deck, cardId);
	const prevRow = card.row;
	const prevCol = card.col;

	const sameCell = prevRow === targetRow && prevCol === targetCol;
	const targetCards = getCardsInCell(deck, targetRow, targetCol).filter(
		(candidate) => candidate.id !== cardId
	);

	card.row = targetRow;
	card.col = targetCol;

	const index =
		insertIndex === undefined
			? targetCards.length
			: Math.max(0, Math.min(insertIndex, targetCards.length));
	targetCards.splice(index, 0, card);
	targetCards.forEach((c, idx) => {
		c.order = idx;
	});

	if (!sameCell) {
		normalizeCellOrder(deck, prevRow, prevCol);
	}
}

export function moveCardsToCell(
	deck: DeckData,
	cardIds: string[],
	targetRow: number,
	targetCol: number,
	insertIndex?: number
): void {
	assertInteger(targetRow, "targetRow");
	assertInteger(targetCol, "targetCol");
	if (cardIds.length === 0) {
		throw new Error("Cannot move an empty list of cards");
	}

	const uniqueIds = new Set<string>();
	for (const cardId of cardIds) {
		findCard(deck, cardId);
		uniqueIds.add(cardId);
	}

	const orderedMoved = getOrderedCards(deck).filter((card) => uniqueIds.has(card.id));
	const affectedSourceCells = new Map<string, { row: number; col: number }>();
	for (const card of orderedMoved) {
		if (card.row !== targetRow || card.col !== targetCol) {
			affectedSourceCells.set(cellKey(card.row, card.col), { row: card.row, col: card.col });
		}
	}

	const remainingInTarget = getCardsInCell(deck, targetRow, targetCol).filter(
		(candidate) => !uniqueIds.has(candidate.id)
	);

	for (const card of orderedMoved) {
		card.row = targetRow;
		card.col = targetCol;
	}

	const index =
		insertIndex === undefined
			? remainingInTarget.length
			: Math.max(0, Math.min(insertIndex, remainingInTarget.length));
	remainingInTarget.splice(index, 0, ...orderedMoved);
	remainingInTarget.forEach((card, idx) => {
		card.order = idx;
	});

	for (const cell of affectedSourceCells.values()) {
		normalizeCellOrder(deck, cell.row, cell.col);
	}
}

export function moveCardsRelative(
	deck: DeckData,
	cardIds: string[],
	anchorCardId: string,
	targetRow: number,
	targetCol: number,
	insertIndex?: number
): void {
	assertInteger(targetRow, "targetRow");
	assertInteger(targetCol, "targetCol");
	if (cardIds.length === 0) {
		throw new Error("Cannot move an empty list of cards");
	}

	const uniqueIds = new Set<string>();
	for (const cardId of cardIds) {
		findCard(deck, cardId);
		uniqueIds.add(cardId);
	}
	if (!uniqueIds.has(anchorCardId)) {
		throw new Error(`Anchor card "${anchorCardId}" must be included in cardIds`);
	}

	const orderedMoved = getOrderedCards(deck).filter((card) => uniqueIds.has(card.id));
	const anchor = findCard(deck, anchorCardId);
	const allInSameCell = orderedMoved.every(
		(card) => card.row === anchor.row && card.col === anchor.col
	);

	if (allInSameCell && insertIndex !== undefined) {
		moveCardsToCell(deck, cardIds, targetRow, targetCol, insertIndex);
		return;
	}

	const deltaRow = targetRow - anchor.row;
	const deltaCol = targetCol - anchor.col;
	if (deltaRow === 0 && deltaCol === 0) {
		return;
	}

	const affectedSourceCells = new Map<string, { row: number; col: number }>();
	const destinationBuckets = new Map<string, { row: number; col: number; cards: DeckCard[] }>();

	for (const card of orderedMoved) {
		affectedSourceCells.set(cellKey(card.row, card.col), { row: card.row, col: card.col });
		const destRow = card.row + deltaRow;
		const destCol = card.col + deltaCol;
		const destKey = cellKey(destRow, destCol);
		const bucket = destinationBuckets.get(destKey);
		if (bucket) {
			bucket.cards.push(card);
		} else {
			destinationBuckets.set(destKey, { row: destRow, col: destCol, cards: [card] });
		}
	}

	const unmovedByDest = new Map<string, DeckCard[]>();
	for (const [destKey, bucket] of destinationBuckets.entries()) {
		unmovedByDest.set(
			destKey,
			getCardsInCell(deck, bucket.row, bucket.col).filter((candidate) => !uniqueIds.has(candidate.id))
		);
	}

	for (const [destKey, bucket] of destinationBuckets.entries()) {
		const combined = [...(unmovedByDest.get(destKey) as DeckCard[]), ...bucket.cards];
		for (const card of bucket.cards) {
			card.row = bucket.row;
			card.col = bucket.col;
		}
		combined.forEach((card, idx) => {
			card.order = idx;
		});
	}

	for (const [sourceKey, cell] of affectedSourceCells.entries()) {
		if (!destinationBuckets.has(sourceKey)) {
			normalizeCellOrder(deck, cell.row, cell.col);
		}
	}
}

export function groupCardsInFirstCell(deck: DeckData, cardIds: string[]): void {
	if (cardIds.length === 0) {
		throw new Error("Cannot group an empty list of cards");
	}

	const uniqueIds = new Set<string>();
	for (const cardId of cardIds) {
		findCard(deck, cardId);
		uniqueIds.add(cardId);
	}

	const orderedSelected = getOrderedCards(deck).filter((card) => uniqueIds.has(card.id));
	const firstCard = orderedSelected[0];
	const targetRow = firstCard.row;
	const targetCol = firstCard.col;

	const cellCards = getCardsInCell(deck, targetRow, targetCol);
	let insertIndex = 0;
	for (const candidate of cellCards) {
		if (candidate.id === firstCard.id) {
			break;
		}
		if (!uniqueIds.has(candidate.id)) {
			insertIndex += 1;
		}
	}

	moveCardsToCell(deck, cardIds, targetRow, targetCol, insertIndex);
}

export function spreadCardsRight(deck: DeckData, cardIds: string[]): void {
	if (cardIds.length === 0) {
		throw new Error("Cannot spread an empty list of cards");
	}

	const uniqueIds = new Set<string>();
	for (const cardId of cardIds) {
		findCard(deck, cardId);
		uniqueIds.add(cardId);
	}

	const ordered = getOrderedCards(deck).filter((card) => uniqueIds.has(card.id));
	if (ordered.length <= 1) {
		return;
	}

	const startRow = ordered[0].row;
	const startCol = ordered[0].col;
	const affectedSourceCells = new Map<string, { row: number; col: number }>();

	for (let i = 1; i < ordered.length; i += 1) {
		const card = ordered[i];
		const targetCol = startCol + i;
		if (card.row === startRow && card.col === targetCol) {
			continue;
		}
		affectedSourceCells.set(cellKey(card.row, card.col), { row: card.row, col: card.col });
		const targetExisting = getCardsInCell(deck, startRow, targetCol).filter(
			(candidate) => candidate.id !== card.id
		);
		card.row = startRow;
		card.col = targetCol;
		card.order = targetExisting.length;
	}

	for (const cell of affectedSourceCells.values()) {
		normalizeCellOrder(deck, cell.row, cell.col);
	}
}

export function collectDeckTypes(deck: DeckData): DeckTypeSummary[] {
	const map = new Map<string, { label: string; count: number }>();

	for (const card of getOrderedCards(deck)) {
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

	for (const card of getOrderedCards(deck)) {
		const types = parseTypeLine(card.typeLine);
		if (types.length === 0) {
			untypedCardIds.push(card.id);
			continue;
		}

		if (deck.view.typeGroupMatch === "all") {
			for (const label of types) {
				addCardToTypeLane(label, card.id);
			}
		} else {
			const firstColored = getFirstColoredType(card, deck.typeColors);
			const primaryLabel = firstColored ? firstColored.label : types[0];
			addCardToTypeLane(primaryLabel, card.id);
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
		card.typeLine =
			card.typeLine.trim().length === 0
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

export function computePinchCamera(
	startDist: number,
	currentDist: number,
	startZoom: number,
	worldAnchorX: number,
	worldAnchorY: number,
	currentMidX: number,
	currentMidY: number,
	minZoom: number,
	maxZoom: number
): { zoom: number; panX: number; panY: number } {
	if (!Number.isFinite(startDist) || startDist <= 0) {
		throw new Error(`Invalid startDist for pinch camera: ${String(startDist)}`);
	}
	if (!Number.isFinite(currentDist) || currentDist <= 0) {
		throw new Error(`Invalid currentDist for pinch camera: ${String(currentDist)}`);
	}
	if (!Number.isFinite(startZoom) || startZoom <= 0) {
		throw new Error(`Invalid startZoom for pinch camera: ${String(startZoom)}`);
	}
	if (!Number.isFinite(minZoom) || minZoom <= 0) {
		throw new Error(`Invalid minZoom for pinch camera: ${String(minZoom)}`);
	}
	if (!Number.isFinite(maxZoom) || maxZoom <= 0) {
		throw new Error(`Invalid maxZoom for pinch camera: ${String(maxZoom)}`);
	}
	if (minZoom > maxZoom) {
		throw new Error(`Invalid zoom bounds: minZoom (${minZoom}) exceeds maxZoom (${maxZoom})`);
	}

	const zoom = Math.max(minZoom, Math.min(maxZoom, startZoom * (currentDist / startDist)));
	return {
		zoom,
		panX: currentMidX - worldAnchorX * zoom,
		panY: currentMidY - worldAnchorY * zoom
	};
}

export function computeViewportWorldRect(
	panX: number,
	panY: number,
	zoom: number,
	viewportWidth: number,
	viewportHeight: number,
	overscanScreenPx: number
): WorldRect {
	if (!Number.isFinite(panX) || !Number.isFinite(panY)) {
		throw new Error(`Invalid pan coordinates for viewport rect: (${String(panX)}, ${String(panY)})`);
	}
	if (!Number.isFinite(zoom) || zoom <= 0) {
		throw new Error(`Invalid zoom for viewport rect: ${String(zoom)}`);
	}
	if (!Number.isFinite(viewportWidth) || viewportWidth < 0) {
		throw new Error(`Invalid viewportWidth for viewport rect: ${String(viewportWidth)}`);
	}
	if (!Number.isFinite(viewportHeight) || viewportHeight < 0) {
		throw new Error(`Invalid viewportHeight for viewport rect: ${String(viewportHeight)}`);
	}
	if (!Number.isFinite(overscanScreenPx) || overscanScreenPx < 0) {
		throw new Error(`Invalid overscanScreenPx for viewport rect: ${String(overscanScreenPx)}`);
	}

	return {
		left: (-overscanScreenPx - panX) / zoom,
		right: (viewportWidth + overscanScreenPx - panX) / zoom,
		top: (-overscanScreenPx - panY) / zoom,
		bottom: (viewportHeight + overscanScreenPx - panY) / zoom
	};
}

export function rectsIntersect(a: WorldRect, b: WorldRect): boolean {
	return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

export function shouldKeepMounted(
	itemRect: WorldRect,
	mountRect: WorldRect,
	unmountRect: WorldRect,
	isCurrentlyMounted: boolean,
	forceKeep: boolean
): boolean {
	if (forceKeep) {
		return true;
	}
	return rectsIntersect(itemRect, isCurrentlyMounted ? unmountRect : mountRect);
}

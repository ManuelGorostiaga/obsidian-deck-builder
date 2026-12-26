import assert from "node:assert/strict";
import test from "node:test";
import { hexToRgbTriplet, isValidCanvasColor, resolveCanvasColorRgb } from "../src/color-utils";
import { DeckHistory } from "../src/deck-history";
import {
	buildTypeGroupLanes,
	collectDeckTypes,
	computePinchCamera,
	computeRowLayoutMetrics,
	computeViewportWorldRect,
	createCardInCell,
	createDefaultDeck,
	deleteCard,
	duplicateCard,
	getCardColor,
	getCardsInCell,
	getCellGroups,
	getCellTitle,
	groupCardsInFirstCell,
	moveCardsRelative,
	moveCardsToCell,
	moveCardToCell,
	parseCellKey,
	parseDeckJson,
	parseTypeLine,
	reassignCardTypeForGroupDrop,
	rectsIntersect,
	serializeDeck,
	setCellTitle,
	setTypeColor,
	shouldKeepMounted,
	spreadCardsRight,
	updateCard
} from "../src/deck-model";

test("parseTypeLine parses space-separated words and excludes dash separators", () => {
	assert.deepEqual(
		parseTypeLine("Protagonist Character - Human Witch"),
		["Protagonist", "Character", "Human", "Witch"]
	);
	assert.deepEqual(
		parseTypeLine("  Legendary   Creature — Elf  -- Druid  "),
		["Legendary", "Creature", "Elf", "Druid"]
	);
	assert.deepEqual(parseTypeLine("Human - human Witch"), ["Human", "Witch"]);
	assert.deepEqual(parseTypeLine("   -   "), []);
	assert.deepEqual(parseTypeLine(""), []);
});

test("getCardColor selects the first colored type in the card type list", () => {
	const deck = createDefaultDeck();
	const card = createCardInCell(deck, 0, 0, {
		title: "Elara",
		typeLine: "Protagonist Character - Human Witch",
		description: "Draws a card.",
		value: 3
	});

	assert.equal(getCardColor(card, deck.typeColors), null);

	setTypeColor(deck, "Witch", "6");
	assert.equal(getCardColor(card, deck.typeColors), "6");

	setTypeColor(deck, "Human", "4");
	assert.equal(getCardColor(card, deck.typeColors), "4");

	setTypeColor(deck, "protagonist", "#ff00aa");
	assert.equal(getCardColor(card, deck.typeColors), "#ff00aa");

	setTypeColor(deck, "Protagonist", null);
	assert.equal(getCardColor(card, deck.typeColors), "4");
});

test("collectDeckTypes compiles sorted unique types with counts and colors", () => {
	const deck = createDefaultDeck();
	createCardInCell(deck, 0, 0, {
		title: "Elara",
		typeLine: "Protagonist Character - Human Witch",
		value: 3
	});
	createCardInCell(deck, -1, 2, {
		title: "Hex",
		typeLine: "Spell - Witch",
		value: 1
	});

	setTypeColor(deck, "witch", "6");

	const summaries = collectDeckTypes(deck);
	assert.deepEqual(
		summaries.map((s) => ({ key: s.key, count: s.count, color: s.color })),
		[
			{ key: "character", count: 1, color: null },
			{ key: "human", count: 1, color: null },
			{ key: "protagonist", count: 1, color: null },
			{ key: "spell", count: 1, color: null },
			{ key: "witch", count: 2, color: "6" }
		]
	);
});

test("buildTypeGroupLanes supports both primary and all matching modes", () => {
	const deck = createDefaultDeck();
	const elara = createCardInCell(deck, 0, 0, {
		title: "Elara",
		typeLine: "Protagonist Character - Human Witch",
		value: 3
	});
	const token = createCardInCell(deck, 0, 0, {
		title: "Blank Token",
		typeLine: "",
		value: null
	});

	setTypeColor(deck, "Character", "1");

	deck.view.typeGroupMatch = "primary";
	const primaryLanes = buildTypeGroupLanes(deck);
	assert.equal(primaryLanes.length, 2);
	assert.equal(primaryLanes[0].key, "character");
	assert.deepEqual(primaryLanes[0].cardIds, [elara.id]);
	assert.equal(primaryLanes[1].isUntyped, true);
	assert.deepEqual(primaryLanes[1].cardIds, [token.id]);

	deck.view.typeGroupMatch = "all";
	const allLanes = buildTypeGroupLanes(deck);
	assert.deepEqual(
		allLanes.map((l) => l.key),
		["character", "human", "protagonist", "witch", "__untyped__"]
	);
});

test("supports negative/positive coords, multiple cards in one group, ordering, duplicate, move, delete", () => {
	const deck = createDefaultDeck();

	const c1 = createCardInCell(deck, -2, -3, { title: "First", value: 1 });
	const c2 = createCardInCell(deck, -2, -3, { title: "Second", value: 2 });
	assert.equal(c1.order, 0);
	assert.equal(c2.order, 1);

	const c1Copy = duplicateCard(deck, c1.id);
	assert.equal(c1Copy.row, -2);
	assert.equal(c1Copy.col, -3);
	assert.deepEqual(
		getCardsInCell(deck, -2, -3).map((c) => c.id),
		[c1.id, c1Copy.id, c2.id]
	);
	assert.deepEqual(
		getCardsInCell(deck, -2, -3).map((c) => c.order),
		[0, 1, 2]
	);

	moveCardToCell(deck, c2.id, -2, -3, 0);
	assert.deepEqual(
		getCardsInCell(deck, -2, -3).map((c) => c.id),
		[c2.id, c1.id, c1Copy.id]
	);

	const c3 = createCardInCell(deck, 3, 5, { title: "Remote", value: 4 });
	moveCardToCell(deck, c1Copy.id, 3, 5, 0);
	assert.deepEqual(
		getCardsInCell(deck, 3, 5).map((c) => c.id),
		[c1Copy.id, c3.id]
	);
	assert.deepEqual(
		getCardsInCell(deck, -2, -3).map((c) => c.order),
		[0, 1]
	);

	const groups = getCellGroups(deck);
	assert.equal(groups.length, 2);
	assert.equal(groups[0].row, -2);
	assert.equal(groups[0].col, -3);
	assert.equal(groups[1].row, 3);
	assert.equal(groups[1].col, 5);

	updateCard(deck, c3.id, { value: 10 });
	assert.equal(deck.cards[c3.id].value, 10);

	deleteCard(deck, c2.id);
	assert.deepEqual(
		getCardsInCell(deck, -2, -3).map((c) => ({ id: c.id, order: c.order })),
		[{ id: c1.id, order: 0 }]
	);

	const m1 = createCardInCell(deck, 0, 0, { title: "M1" });
	const m2 = createCardInCell(deck, 0, 1, { title: "M2" });
	const m3 = createCardInCell(deck, 1, 0, { title: "M3" });
	moveCardsToCell(deck, [m3.id, m1.id, m2.id], 5, 5);
	assert.deepEqual(
		getCardsInCell(deck, 5, 5).map((c) => ({ id: c.id, order: c.order })),
		[
			{ id: m1.id, order: 0 },
			{ id: m2.id, order: 1 },
			{ id: m3.id, order: 2 }
		]
	);
	assert.deepEqual(getCardsInCell(deck, 0, 0), []);
	assert.deepEqual(getCardsInCell(deck, 0, 1), []);
	assert.deepEqual(getCardsInCell(deck, 1, 0), []);
	assert.throws(() => moveCardsToCell(deck, [], 0, 0), /empty list/);
});

test("cell titles persist sparsely and include titled empty cells in getCellGroups", () => {
	const deck = createDefaultDeck();
	setCellTitle(deck, -1, 2, "  Main Combo  ");
	assert.equal(getCellTitle(deck, -1, 2), "Main Combo");
	assert.equal(getCellTitle(deck, 0, 0), "");

	const groups = getCellGroups(deck);
	assert.equal(groups.length, 1);
	assert.deepEqual(groups[0], {
		key: "-1:2",
		row: -1,
		col: 2,
		title: "Main Combo",
		cards: []
	});

	setCellTitle(deck, -1, 2, "   ");
	assert.equal(getCellTitle(deck, -1, 2), "");
	assert.deepEqual(getCellGroups(deck), []);
	assert.deepEqual(parseCellKey("-12:34"), { row: -12, col: 34 });
	assert.throws(() => parseCellKey("bad:key"), /Invalid cell key/);
});

test("computeRowLayoutMetrics expands rows for stacked cards and titles across negative and positive rows", () => {
	const deck = createDefaultDeck();
	const opts = {
		baseCellHeight: 352,
		cardHeight: 312,
		padY: 20,
		stackStep: 34,
		titleOffset: 24
	};

	const emptyMetrics = computeRowLayoutMetrics(deck, opts);
	assert.equal(emptyMetrics.getRowHeight(0), 352);
	assert.equal(emptyMetrics.getRowTop(2), 704);
	assert.equal(emptyMetrics.getRowTop(-1), -352);
	assert.equal(emptyMetrics.worldYToRow(-1), -1);
	assert.equal(emptyMetrics.worldYToRow(352), 1);

	createCardInCell(deck, 0, 0, { title: "A" });
	createCardInCell(deck, 0, 0, { title: "B" });
	createCardInCell(deck, 0, 0, { title: "C" });
	setCellTitle(deck, 0, 1, "Side");
	createCardInCell(deck, -2, 0, { title: "Top1" });
	createCardInCell(deck, -2, 0, { title: "Top2" });
	setCellTitle(deck, -2, 0, "Header");

	const metrics = computeRowLayoutMetrics(deck, opts);
	const expectedRow0 = 20 + 312 + 2 * 34 + 20;
	const expectedRowNeg2 = 20 + 24 + 312 + 34 + 20;

	assert.equal(metrics.getRowHeight(0), expectedRow0);
	assert.equal(metrics.getRowHeight(1), 352);
	assert.equal(metrics.getRowHeight(-1), 352);
	assert.equal(metrics.getRowHeight(-2), expectedRowNeg2);

	assert.equal(metrics.getRowTop(0), 0);
	assert.equal(metrics.getRowTop(1), expectedRow0);
	assert.equal(metrics.getRowTop(2), expectedRow0 + 352);
	assert.equal(metrics.getRowTop(-1), -352);
	assert.equal(metrics.getRowTop(-2), -352 - expectedRowNeg2);

	for (let r = -4; r <= 4; r += 1) {
		const top = metrics.getRowTop(r);
		const height = metrics.getRowHeight(r);
		assert.equal(metrics.getRowTop(r + 1), top + height);
		assert.equal(metrics.worldYToRow(top), r);
		assert.equal(metrics.worldYToRow(top + height - 1), r);
	}

	const range = metrics.getVisibleRowRange(metrics.getRowTop(-2) + 5, metrics.getRowTop(2) + 5);
	assert.deepEqual(range, { startRow: -2, endRow: 2 });

	const editingMetrics = computeRowLayoutMetrics(deck, {
		...opts,
		editingTitleCell: { row: 3, col: 0 }
	});
	assert.equal(editingMetrics.getRowHeight(3), 352 + 24);
});

test("reassignCardTypeForGroupDrop updates card type lines accurately", () => {
	const deck = createDefaultDeck();
	const card = createCardInCell(deck, 0, 0, {
		title: "Elara",
		typeLine: "Protagonist Character - Human Witch",
		value: 3
	});

	reassignCardTypeForGroupDrop(deck, card.id, "character", "spell", "Spell");
	assert.equal(card.typeLine, "Protagonist Spell - Human Witch");

	reassignCardTypeForGroupDrop(deck, card.id, "spell", null, null);
	assert.equal(card.typeLine, "");

	reassignCardTypeForGroupDrop(deck, card.id, null, "artifact", "Artifact");
	assert.equal(card.typeLine, "Artifact");
});

test("v3 serialization roundtrip and strict rejection of old or corrupt decks", () => {
	const deck = createDefaultDeck();
	createCardInCell(deck, -1, 2, {
		title: "Fireball",
		image: "fireball.png",
		typeLine: "Spell - Fire",
		description: "Deals 3 damage.",
		value: 2
	});
	createCardInCell(deck, -1, 2, {
		title: "Spark",
		image: "",
		typeLine: "Spell - Fire",
		description: "Deals 1 damage.",
		value: 1
	});
	setCellTitle(deck, -1, 2, "Burn");
	setTypeColor(deck, "fire", "1");

	const raw = serializeDeck(deck);
	const restored = parseDeckJson(raw);
	assert.deepEqual(restored, deck);

	assert.throws(() => parseDeckJson("{broken json"), /Failed to parse/);
	assert.throws(() => parseDeckJson(JSON.stringify({ version: 1 })), /Unsupported \.deck version/);
	assert.throws(() => parseDeckJson(JSON.stringify({ version: 2 })), /Unsupported \.deck version/);

	const missingTitles = JSON.parse(raw);
	delete missingTitles.cellTitles;
	const firstCardId = Object.keys(missingTitles.cards)[0];
	delete missingTitles.cards[firstCardId].imagePosX;
	delete missingTitles.cards[firstCardId].imagePosY;
	const parsedWithoutTitles = parseDeckJson(JSON.stringify(missingTitles));
	assert.deepEqual(parsedWithoutTitles.cellTitles, {});
	assert.equal(parsedWithoutTitles.cards[firstCardId].imagePosX, 50);
	assert.equal(parsedWithoutTitles.cards[firstCardId].imagePosY, 50);

	const badImagePos = JSON.parse(raw);
	badImagePos.cards[firstCardId].imagePosX = 150;
	assert.throws(() => parseDeckJson(JSON.stringify(badImagePos)), /Invalid percentage/);

	const updated = updateCard(deck, firstCardId, { imagePosX: 25, imagePosY: 75 });
	assert.equal(updated.imagePosX, 25);
	assert.equal(updated.imagePosY, 75);
	const duped = duplicateCard(deck, firstCardId);
	assert.equal(duped.imagePosX, 25);
	assert.equal(duped.imagePosY, 75);

	const nonObjectTitles = JSON.parse(raw);
	nonObjectTitles.cellTitles = [];
	assert.throws(() => parseDeckJson(JSON.stringify(nonObjectTitles)), /cellTitles/);

	const badTitleKey = JSON.parse(raw);
	badTitleKey.cellTitles["abc:1"] = "Nope";
	assert.throws(() => parseDeckJson(JSON.stringify(badTitleKey)), /Invalid cell key/);

	const negativeOrder = JSON.parse(raw);
	const firstId = Object.keys(negativeOrder.cards)[0];
	negativeOrder.cards[firstId].order = -1;
	assert.throws(() => parseDeckJson(JSON.stringify(negativeOrder)), /negative order/);

	const floatRow = JSON.parse(raw);
	floatRow.cards[firstId].row = 1.5;
	assert.throws(() => parseDeckJson(JSON.stringify(floatRow)), /Invalid integer/);
});

test("color utilities validate and convert canvas colors", () => {
	assert.equal(isValidCanvasColor("1"), true);
	assert.equal(isValidCanvasColor("6"), true);
	assert.equal(isValidCanvasColor("7"), false);
	assert.equal(isValidCanvasColor("#1a2b3c"), true);
	assert.equal(isValidCanvasColor("#xyz"), false);
	assert.equal(hexToRgbTriplet("#ff8000"), "255, 128, 0");
	assert.equal(resolveCanvasColorRgb("3"), "var(--color-yellow-rgb)");
	assert.throws(() => hexToRgbTriplet("not-a-hex"), /Invalid hex color/);
});

test("moveCardsRelative preserves relative positions, handles overlaps, and validates inputs", () => {
	const deck = createDefaultDeck();
	const a1 = createCardInCell(deck, 0, 0, { title: "A1" });
	const a2 = createCardInCell(deck, 0, 0, { title: "A2" });
	const b = createCardInCell(deck, 0, 1, { title: "B" });
	const c = createCardInCell(deck, 1, 2, { title: "C" });
	const stay = createCardInCell(deck, 2, 1, { title: "Stay" });

	moveCardsRelative(deck, [a1.id, a2.id, b.id, c.id], a1.id, 2, 0);
	assert.deepEqual(
		getCardsInCell(deck, 2, 0).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: a1.id, order: 0 },
			{ id: a2.id, order: 1 }
		]
	);
	assert.deepEqual(
		getCardsInCell(deck, 2, 1).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: stay.id, order: 0 },
			{ id: b.id, order: 1 }
		]
	);
	assert.deepEqual(
		getCardsInCell(deck, 3, 2).map((card) => ({ id: card.id, order: card.order })),
		[{ id: c.id, order: 0 }]
	);
	assert.deepEqual(getCardsInCell(deck, 0, 0), []);
	assert.deepEqual(getCardsInCell(deck, 0, 1), []);
	assert.deepEqual(getCardsInCell(deck, 1, 2), []);

	moveCardsRelative(deck, [a1.id, a2.id, b.id], a1.id, 2, 1);
	assert.deepEqual(
		getCardsInCell(deck, 2, 0).map((card) => card.id),
		[]
	);
	assert.deepEqual(
		getCardsInCell(deck, 2, 1).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: stay.id, order: 0 },
			{ id: a1.id, order: 1 },
			{ id: a2.id, order: 2 }
		]
	);
	assert.deepEqual(
		getCardsInCell(deck, 2, 2).map((card) => ({ id: card.id, order: card.order })),
		[{ id: b.id, order: 0 }]
	);

	moveCardsRelative(deck, [a1.id, a2.id], a1.id, 2, 1, 0);
	assert.deepEqual(
		getCardsInCell(deck, 2, 1).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: a1.id, order: 0 },
			{ id: a2.id, order: 1 },
			{ id: stay.id, order: 2 }
		]
	);

	const beforeNoop = serializeDeck(deck);
	moveCardsRelative(deck, [a1.id, b.id], a1.id, 2, 1);
	assert.equal(serializeDeck(deck), beforeNoop);

	assert.throws(() => moveCardsRelative(deck, [], a1.id, 0, 0), /empty list/);
	assert.throws(() => moveCardsRelative(deck, [a1.id], b.id, 0, 0), /Anchor card/);
});

test("groupCardsInFirstCell stacks cards onto the first selected card in the first cell", () => {
	const deck = createDefaultDeck();
	const before = createCardInCell(deck, -1, 0, { title: "Before" });
	const first = createCardInCell(deck, -1, 0, { title: "First" });
	const after = createCardInCell(deck, -1, 0, { title: "After" });
	const second = createCardInCell(deck, -1, 2, { title: "Second" });
	const third = createCardInCell(deck, 1, -2, { title: "Third" });

	groupCardsInFirstCell(deck, [third.id, second.id, first.id]);
	assert.deepEqual(
		getCardsInCell(deck, -1, 0).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: before.id, order: 0 },
			{ id: first.id, order: 1 },
			{ id: second.id, order: 2 },
			{ id: third.id, order: 3 },
			{ id: after.id, order: 4 }
		]
	);
	assert.deepEqual(getCardsInCell(deck, -1, 2), []);
	assert.deepEqual(getCardsInCell(deck, 1, -2), []);
	assert.throws(() => groupCardsInFirstCell(deck, []), /empty list/);
});

test("spreadCardsRight spreads piles and selected subsets one cell to the right", () => {
	const deck = createDefaultDeck();
	const p0 = createCardInCell(deck, 0, 0, { title: "P0" });
	const p1 = createCardInCell(deck, 0, 0, { title: "P1" });
	const p2 = createCardInCell(deck, 0, 0, { title: "P2" });
	const existing = createCardInCell(deck, 0, 2, { title: "Existing" });

	spreadCardsRight(deck, [p0.id, p1.id, p2.id]);
	assert.deepEqual(
		getCardsInCell(deck, 0, 0).map((card) => ({ id: card.id, order: card.order })),
		[{ id: p0.id, order: 0 }]
	);
	assert.deepEqual(
		getCardsInCell(deck, 0, 1).map((card) => ({ id: card.id, order: card.order })),
		[{ id: p1.id, order: 0 }]
	);
	assert.deepEqual(
		getCardsInCell(deck, 0, 2).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: existing.id, order: 0 },
			{ id: p2.id, order: 1 }
		]
	);

	const s0 = createCardInCell(deck, 2, 0, { title: "S0" });
	const s1 = createCardInCell(deck, 2, 0, { title: "S1" });
	const s2 = createCardInCell(deck, 2, 0, { title: "S2" });
	spreadCardsRight(deck, [s2.id, s0.id]);
	assert.deepEqual(
		getCardsInCell(deck, 2, 0).map((card) => ({ id: card.id, order: card.order })),
		[
			{ id: s0.id, order: 0 },
			{ id: s1.id, order: 1 }
		]
	);
	assert.deepEqual(
		getCardsInCell(deck, 2, 1).map((card) => ({ id: card.id, order: card.order })),
		[{ id: s2.id, order: 0 }]
	);

	assert.throws(() => spreadCardsRight(deck, []), /empty list/);
});

test("DeckHistory supports reset, dedup, undo/redo, redo clearing, maxEntries, and validation", () => {
	assert.throws(() => new DeckHistory(0), /Invalid maxEntries/);
	assert.throws(() => new DeckHistory(1.5), /Invalid maxEntries/);

	const history = new DeckHistory(3);
	assert.equal(history.canUndo(), false);
	assert.equal(history.canRedo(), false);
	assert.equal(history.undo(), null);
	assert.equal(history.redo(), null);

	assert.equal(history.record("s0"), false);
	assert.equal(history.record("s0"), false);
	assert.equal(history.canUndo(), false);

	assert.equal(history.record("s1"), true);
	assert.equal(history.record("s2"), true);
	assert.equal(history.canUndo(), true);
	assert.equal(history.canRedo(), false);

	assert.equal(history.undo(), "s1");
	assert.equal(history.canRedo(), true);
	assert.equal(history.undo(), "s0");
	assert.equal(history.canUndo(), false);
	assert.equal(history.undo(), null);

	assert.equal(history.redo(), "s1");
	assert.equal(history.record("s3"), true);
	assert.equal(history.canRedo(), false);
	assert.equal(history.redo(), null);

	assert.equal(history.record("s4"), true);
	assert.equal(history.record("s5"), true);
	assert.equal(history.undo(), "s4");
	assert.equal(history.undo(), "s3");
	assert.equal(history.undo(), "s1");
	assert.equal(history.undo(), null);

	history.reset("fresh");
	assert.equal(history.canUndo(), false);
	assert.equal(history.canRedo(), false);
	assert.equal(history.record("fresh"), false);
});

test("computePinchCamera zooms around anchor, clamps bounds, and validates inputs", () => {
	const zoomedIn = computePinchCamera(100, 200, 1, 50, 40, 200, 160, 0.35, 1.6);
	assert.equal(zoomedIn.zoom, 1.6);
	assert.equal(zoomedIn.panX + 50 * zoomedIn.zoom, 200);
	assert.equal(zoomedIn.panY + 40 * zoomedIn.zoom, 160);

	const zoomedOut = computePinchCamera(200, 50, 1, 100, 80, 150, 120, 0.35, 1.6);
	assert.equal(zoomedOut.zoom, 0.35);
	assert.equal(zoomedOut.panX + 100 * zoomedOut.zoom, 150);
	assert.equal(zoomedOut.panY + 80 * zoomedOut.zoom, 120);

	const midZoom = computePinchCamera(100, 150, 0.8, 20, -10, 300, 250, 0.35, 1.6);
	assert.ok(Math.abs(midZoom.zoom - 1.2) < 1e-9);
	assert.ok(Math.abs(midZoom.panX + 20 * midZoom.zoom - 300) < 1e-9);
	assert.ok(Math.abs(midZoom.panY + -10 * midZoom.zoom - 250) < 1e-9);

	assert.throws(() => computePinchCamera(0, 100, 1, 0, 0, 0, 0, 0.35, 1.6), /Invalid startDist/);
	assert.throws(() => computePinchCamera(100, -5, 1, 0, 0, 0, 0, 0.35, 1.6), /Invalid currentDist/);
	assert.throws(() => computePinchCamera(100, 100, 0, 0, 0, 0, 0, 0.35, 1.6), /Invalid startZoom/);
	assert.throws(() => computePinchCamera(100, 100, 1, 0, 0, 0, 0, 0, 1.6), /Invalid minZoom/);
	assert.throws(() => computePinchCamera(100, 100, 1, 0, 0, 0, 0, 1, 0), /Invalid maxZoom/);
	assert.throws(() => computePinchCamera(100, 100, 1, 0, 0, 0, 0, 2, 1), /exceeds maxZoom/);
});

test("viewport culling helpers compute world rects, apply hysteresis, force-keep, and validate", () => {
	const rect = computeViewportWorldRect(-100, 50, 2, 800, 600, 100);
	assert.deepEqual(rect, {
		left: 0,
		right: 500,
		top: -75,
		bottom: 325
	});

	assert.equal(rectsIntersect(rect, { left: 450, right: 600, top: 0, bottom: 100 }), true);
	assert.equal(rectsIntersect(rect, { left: 501, right: 600, top: 0, bottom: 100 }), false);

	const mountRect = { left: 0, right: 100, top: 0, bottom: 100 };
	const unmountRect = { left: -50, right: 150, top: -50, bottom: 150 };

	const insideMount = { left: 10, right: 20, top: 10, bottom: 20 };
	const inHysteresisBand = { left: 110, right: 130, top: 10, bottom: 20 };
	const outsideUnmount = { left: 200, right: 220, top: 10, bottom: 20 };

	assert.equal(shouldKeepMounted(insideMount, mountRect, unmountRect, false, false), true);
	assert.equal(shouldKeepMounted(inHysteresisBand, mountRect, unmountRect, false, false), false);
	assert.equal(shouldKeepMounted(inHysteresisBand, mountRect, unmountRect, true, false), true);
	assert.equal(shouldKeepMounted(outsideUnmount, mountRect, unmountRect, true, false), false);
	assert.equal(shouldKeepMounted(outsideUnmount, mountRect, unmountRect, false, true), true);

	assert.throws(() => computeViewportWorldRect(Number.NaN, 0, 1, 100, 100, 0), /Invalid pan/);
	assert.throws(() => computeViewportWorldRect(0, 0, 0, 100, 100, 0), /Invalid zoom/);
	assert.throws(() => computeViewportWorldRect(0, 0, 1, -1, 100, 0), /Invalid viewportWidth/);
	assert.throws(() => computeViewportWorldRect(0, 0, 1, 100, -1, 0), /Invalid viewportHeight/);
	assert.throws(() => computeViewportWorldRect(0, 0, 1, 100, 100, -10), /Invalid overscanScreenPx/);
});

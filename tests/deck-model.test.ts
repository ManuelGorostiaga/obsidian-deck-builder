import assert from "node:assert/strict";
import test from "node:test";
import { hexToRgbTriplet, isValidCanvasColor, resolveCanvasColorRgb } from "../src/color-utils";
import {
	addHorizontalLane,
	addVerticalLane,
	buildTypeGroupLanes,
	collectDeckTypes,
	createCardInLane,
	createDefaultDeck,
	deleteCard,
	deleteHorizontalLane,
	duplicateCard,
	getCardColor,
	getDeckStats,
	moveCard,
	moveVerticalLane,
	parseDeckJson,
	parseTypeLine,
	reassignCardTypeForGroupDrop,
	reorderHorizontalLane,
	serializeDeck,
	setTypeColor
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
	const row = deck.rows[0];
	const lane = row.lanes[0];
	const card = createCardInLane(deck, row.id, lane.id, {
		title: "Elara",
		image: "",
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
	const row = deck.rows[0];
	const lane = row.lanes[0];

	createCardInLane(deck, row.id, lane.id, {
		title: "Elara",
		image: "",
		typeLine: "Protagonist Character - Human Witch",
		description: "",
		value: 3
	});
	createCardInLane(deck, row.id, lane.id, {
		title: "Hex",
		image: "",
		typeLine: "Spell - Witch",
		description: "",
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
	const row = deck.rows[0];
	const lane = row.lanes[0];

	const elara = createCardInLane(deck, row.id, lane.id, {
		title: "Elara",
		image: "",
		typeLine: "Protagonist Character - Human Witch",
		description: "",
		value: 3
	});
	const token = createCardInLane(deck, row.id, lane.id, {
		title: "Blank Token",
		image: "",
		typeLine: "",
		description: "",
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

test("cards and lanes move cleanly across horizontal and vertical lanes", () => {
	const deck = createDefaultDeck();
	const row1 = deck.rows[0];
	const row2 = addHorizontalLane(deck, "Sideboard");
	const row2Lane2 = addVerticalLane(deck, row2.id, "Tech");

	const c1 = createCardInLane(deck, row1.id, row1.lanes[0].id, {
		title: "Card A",
		image: "",
		typeLine: "Spell",
		description: "",
		value: 2
	});
	const c2 = duplicateCard(deck, c1.id);
	assert.deepEqual(row1.lanes[0].cardIds, [c1.id, c2.id]);

	moveCard(deck, c2.id, row2.id, row2Lane2.id, 0);
	assert.deepEqual(row1.lanes[0].cardIds, [c1.id]);
	assert.deepEqual(row2Lane2.cardIds, [c2.id]);

	moveVerticalLane(deck, row2.id, row2Lane2.id, row1.id, 1);
	assert.equal(row1.lanes[1].id, row2Lane2.id);

	reorderHorizontalLane(deck, row2.id, 0);
	assert.equal(deck.rows[0].id, row2.id);

	const stats = getDeckStats(deck);
	assert.deepEqual(stats, { cardCount: 2, totalValue: 4, valuedCardCount: 2 });

	deleteCard(deck, c1.id);
	assert.equal(Object.keys(deck.cards).length, 1);

	deleteHorizontalLane(deck, row1.id);
	assert.equal(Object.keys(deck.cards).length, 0);
});

test("reassignCardTypeForGroupDrop updates card type lines accurately", () => {
	const deck = createDefaultDeck();
	const row = deck.rows[0];
	const lane = row.lanes[0];
	const card = createCardInLane(deck, row.id, lane.id, {
		title: "Elara",
		image: "",
		typeLine: "Protagonist Character - Human Witch",
		description: "",
		value: 3
	});

	reassignCardTypeForGroupDrop(deck, card.id, "character", "spell", "Spell");
	assert.equal(card.typeLine, "Protagonist Spell - Human Witch");

	reassignCardTypeForGroupDrop(deck, card.id, "spell", null, null);
	assert.equal(card.typeLine, "");

	reassignCardTypeForGroupDrop(deck, card.id, null, "artifact", "Artifact");
	assert.equal(card.typeLine, "Artifact");
});

test("serialization roundtrip and strict validation throw on corrupt input", () => {
	const deck = createDefaultDeck();
	createCardInLane(deck, deck.rows[0].id, deck.rows[0].lanes[0].id, {
		title: "Fireball",
		image: "fireball.png",
		typeLine: "Spell - Fire",
		description: "Deals 3 damage.",
		value: 2
	});
	setTypeColor(deck, "fire", "1");

	const raw = serializeDeck(deck);
	const restored = parseDeckJson(raw);
	assert.deepEqual(restored, deck);

	assert.throws(() => parseDeckJson("{broken json"), /Failed to parse/);
	assert.throws(() => parseDeckJson(JSON.stringify({ version: 2 })), /Unsupported \.deck version/);

	const corrupt = JSON.parse(raw);
	corrupt.rows[0].lanes[0].cardIds.push("card_missing");
	assert.throws(() => parseDeckJson(JSON.stringify(corrupt)), /missing card/);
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

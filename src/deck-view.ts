import { Notice, setIcon, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import { CardEditorModal } from "./card-modal";
import { renderDeckCard } from "./card-renderer";
import { renderCanvasColorCircles } from "./color-picker";
import { resolveCanvasColorRgb } from "./color-utils";
import {
	addHorizontalLane,
	addVerticalLane,
	buildTypeGroupLanes,
	collectDeckTypes,
	createCardInLane,
	deleteCard,
	deleteHorizontalLane,
	deleteVerticalLane,
	duplicateCard,
	findCard,
	getDeckStats,
	moveCard,
	moveVerticalLane,
	parseDeckJson,
	reassignCardTypeForGroupDrop,
	reorderHorizontalLane,
	serializeDeck,
	setTypeColor,
	updateCard
} from "./deck-model";
import {
	copyVaultImageNextToDeck,
	extractImageFileFromDataTransfer,
	extractVaultImageFromDataTransfer,
	saveImageNextToDeck
} from "./image-handler";
import { DECK_ICON_ID } from "./icons";
import {
	CanvasColor,
	DECK_VIEW_TYPE,
	DeckCard,
	DeckData,
	DeckGroupMode,
	HorizontalLane,
	TypeGroupLane,
	TypeGroupMatchMode,
	VerticalLane
} from "./types";

type ActivePopover = "view" | "types" | null;

type DragPayload =
	| { kind: "card"; cardId: string; sourceTypeKey: string | null }
	| { kind: "lane"; rowId: string; laneId: string }
	| { kind: "row"; rowId: string };

export class DeckView extends TextFileView {
	private deck: DeckData | null = null;
	private loadError: string | null = null;
	private activePopover: ActivePopover = null;
	private dragPayload: DragPayload | null = null;
	private hoverPreviewEl: HTMLElement | null = null;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType(): string {
		return DECK_VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file ? this.file.basename : "Deck";
	}

	getIcon(): string {
		return DECK_ICON_ID;
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("deck-view-root");

		this.registerDomEvent(document, "mousedown", (event: MouseEvent) => {
			if (this.activePopover === null) {
				return;
			}
			const target = event.target as HTMLElement | null;
			if (!target) {
				return;
			}
			if (target.closest(".deck-popover") || target.closest(".deck-popover-trigger")) {
				return;
			}
			this.activePopover = null;
			this.render();
		});

		this.registerDomEvent(document, "keydown", (event: KeyboardEvent) => {
			if (event.key === "Escape" && this.activePopover !== null) {
				this.activePopover = null;
				this.render();
			}
		});
	}

	async onClose(): Promise<void> {
		this.hideHoverPreview();
	}

	getViewData(): string {
		if (!this.deck) {
			throw new Error("Cannot serialize DeckView because no valid deck is loaded");
		}
		return serializeDeck(this.deck);
	}

	setViewData(data: string, _clear: boolean): void {
		this.hideHoverPreview();
		try {
			this.deck = parseDeckJson(data);
			this.loadError = null;
		} catch (error) {
			this.deck = null;
			this.loadError = (error as Error).message;
			this.render();
			new Notice(`Deck file error: ${this.loadError}`);
			throw error;
		}
		this.render();
	}

	clear(): void {
		this.hideHoverPreview();
		this.deck = null;
		this.loadError = null;
		this.activePopover = null;
		this.dragPayload = null;
		this.contentEl.empty();
	}

	toggleCompactView(): void {
		const deck = this.requireDeck();
		deck.view.compact = !deck.view.compact;
		this.commitChanges();
	}

	toggleGroupByMode(): void {
		const deck = this.requireDeck();
		deck.view.groupBy = deck.view.groupBy === "layout" ? "type" : "layout";
		this.commitChanges();
	}

	private requireDeck(): DeckData {
		if (!this.deck) {
			throw new Error("Deck data is not loaded");
		}
		return this.deck;
	}

	private requireFile(): TFile {
		if (!this.file) {
			throw new Error("DeckView has no associated file");
		}
		return this.file;
	}

	private commitChanges(): void {
		this.requestSave();
		this.render();
	}

	private render(): void {
		this.hideHoverPreview();
		const scrollContainer = this.contentEl.querySelector<HTMLElement>(".deck-board");
		const savedScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;
		const savedScrollLeft = scrollContainer ? scrollContainer.scrollLeft : 0;

		this.contentEl.empty();

		if (this.loadError !== null) {
			const errorPanel = this.contentEl.createDiv({ cls: "deck-error-state" });
			errorPanel.createEl("h3", { text: "Unable to open deck file" });
			errorPanel.createEl("p", { text: this.loadError });
			return;
		}

		if (!this.deck || !this.file) {
			return;
		}

		const deck = this.deck;
		const deckFile = this.file;

		this.renderToolbar(deck);

		const boardEl = this.contentEl.createDiv({
			cls: `deck-board${deck.view.compact ? " is-compact" : ""}`
		});

		if (deck.view.groupBy === "layout") {
			this.renderLayoutBoard(boardEl, deck, deckFile);
		} else {
			this.renderTypeGroupedBoard(boardEl, deck, deckFile);
		}

		boardEl.scrollTop = savedScrollTop;
		boardEl.scrollLeft = savedScrollLeft;
	}

	private renderToolbar(deck: DeckData): void {
		const toolbar = this.contentEl.createDiv({ cls: "deck-toolbar" });
		const leftGroup = toolbar.createDiv({ cls: "deck-toolbar-group" });
		const rightGroup = toolbar.createDiv({ cls: "deck-toolbar-group" });

		const newCardBtn = leftGroup.createEl("button", {
			cls: "deck-toolbar-btn is-primary",
			attr: { type: "button" }
		});
		setIcon(newCardBtn.createSpan({ cls: "deck-btn-icon" }), "plus");
		newCardBtn.createSpan({ text: "New Card" });
		newCardBtn.addEventListener("click", () => {
			this.openNewCardInFirstAvailableLane();
		});

		const addRowBtn = leftGroup.createEl("button", {
			cls: "deck-toolbar-btn",
			attr: { type: "button" }
		});
		setIcon(addRowBtn.createSpan({ cls: "deck-btn-icon" }), "rows-2");
		addRowBtn.createSpan({ text: "Add Row" });
		addRowBtn.addEventListener("click", () => {
			const current = this.requireDeck();
			addHorizontalLane(current, `Row ${current.rows.length + 1}`);
			current.view.groupBy = "layout";
			this.commitChanges();
		});

		const stats = getDeckStats(deck);
		const statsEl = leftGroup.createDiv({ cls: "deck-stats-pill" });
		statsEl.createSpan({
			text: `${stats.cardCount} ${stats.cardCount === 1 ? "card" : "cards"}`
		});
		if (stats.valuedCardCount > 0) {
			statsEl.createSpan({ cls: "deck-stats-sep", text: "·" });
			statsEl.createSpan({ text: `Total: ${stats.totalValue}` });
		}

		const compactBtn = rightGroup.createEl("button", {
			cls: `deck-toolbar-btn${deck.view.compact ? " is-active" : ""}`,
			attr: {
				type: "button",
				"aria-pressed": String(deck.view.compact),
				title: "Toggle compact card view"
			}
		});
		setIcon(compactBtn.createSpan({ cls: "deck-btn-icon" }), deck.view.compact ? "rows-3" : "layout-grid");
		compactBtn.createSpan({ text: "Compact" });
		compactBtn.addEventListener("click", () => {
			this.toggleCompactView();
		});

		const viewAnchor = rightGroup.createDiv({ cls: "deck-popover-anchor" });
		const viewBtn = viewAnchor.createEl("button", {
			cls: `deck-toolbar-btn deck-popover-trigger${this.activePopover === "view" ? " is-active" : ""}`,
			attr: { type: "button" }
		});
		setIcon(viewBtn.createSpan({ cls: "deck-btn-icon" }), "sliders-horizontal");
		viewBtn.createSpan({
			text: deck.view.groupBy === "layout" ? "View: Layout" : "View: Card Type"
		});
		setIcon(viewBtn.createSpan({ cls: "deck-btn-chevron" }), "chevron-down");
		viewBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			this.activePopover = this.activePopover === "view" ? null : "view";
			this.render();
		});

		if (this.activePopover === "view") {
			this.renderViewPopover(viewAnchor, deck);
		}

		const typeSummaries = collectDeckTypes(deck);
		const typesAnchor = rightGroup.createDiv({ cls: "deck-popover-anchor" });
		const typesBtn = typesAnchor.createEl("button", {
			cls: `deck-toolbar-btn deck-popover-trigger${this.activePopover === "types" ? " is-active" : ""}`,
			attr: { type: "button" }
		});
		setIcon(typesBtn.createSpan({ cls: "deck-btn-icon" }), "palette");
		typesBtn.createSpan({ text: "Types" });
		typesBtn.createSpan({ cls: "deck-toolbar-badge", text: String(typeSummaries.length) });
		typesBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			this.activePopover = this.activePopover === "types" ? null : "types";
			this.render();
		});

		if (this.activePopover === "types") {
			this.renderTypesPopover(typesAnchor, deck);
		}
	}

	private renderViewPopover(anchor: HTMLElement, deck: DeckData): void {
		const popover = anchor.createDiv({ cls: "deck-popover deck-view-popover" });
		popover.addEventListener("mousedown", (event) => event.stopPropagation());

		popover.createDiv({ cls: "deck-popover-section-title", text: "Group by" });

		const addGroupOption = (mode: DeckGroupMode, label: string, iconName: string): void => {
			const active = deck.view.groupBy === mode;
			const item = popover.createEl("button", {
				cls: `deck-popover-option${active ? " is-selected" : ""}`,
				attr: { type: "button" }
			});
			setIcon(item.createSpan({ cls: "deck-option-icon" }), iconName);
			item.createSpan({ cls: "deck-option-label", text: label });
			if (active) {
				setIcon(item.createSpan({ cls: "deck-option-check" }), "check");
			}
			item.addEventListener("click", () => {
				deck.view.groupBy = mode;
				this.commitChanges();
			});
		};

		addGroupOption("layout", "My layout", "columns-3");
		addGroupOption("type", "Card type", "tags");

		if (deck.view.groupBy === "type") {
			popover.createDiv({ cls: "deck-popover-divider" });
			popover.createDiv({ cls: "deck-popover-section-title", text: "Type grouping" });

			const addMatchOption = (matchMode: TypeGroupMatchMode, label: string): void => {
				const active = deck.view.typeGroupMatch === matchMode;
				const item = popover.createEl("button", {
					cls: `deck-popover-option${active ? " is-selected" : ""}`,
					attr: { type: "button" }
				});
				item.createSpan({ cls: "deck-option-label", text: label });
				if (active) {
					setIcon(item.createSpan({ cls: "deck-option-check" }), "check");
				}
				item.addEventListener("click", () => {
					deck.view.typeGroupMatch = matchMode;
					this.commitChanges();
				});
			};

			addMatchOption("primary", "Primary type (first colored)");
			addMatchOption("all", "All matching types");
		}

		popover.createDiv({ cls: "deck-popover-divider" });
		popover.createDiv({ cls: "deck-popover-section-title", text: "Card display" });

		const addDensityOption = (compact: boolean, label: string, iconName: string): void => {
			const active = deck.view.compact === compact;
			const item = popover.createEl("button", {
				cls: `deck-popover-option${active ? " is-selected" : ""}`,
				attr: { type: "button" }
			});
			setIcon(item.createSpan({ cls: "deck-option-icon" }), iconName);
			item.createSpan({ cls: "deck-option-label", text: label });
			if (active) {
				setIcon(item.createSpan({ cls: "deck-option-check" }), "check");
			}
			item.addEventListener("click", () => {
				deck.view.compact = compact;
				this.commitChanges();
			});
		};

		addDensityOption(false, "Full TCG cards", "layout-grid");
		addDensityOption(true, "Compact view", "rows-3");
	}

	private renderTypesPopover(anchor: HTMLElement, deck: DeckData): void {
		const popover = anchor.createDiv({ cls: "deck-popover deck-types-popover" });
		popover.addEventListener("mousedown", (event) => event.stopPropagation());

		const header = popover.createDiv({ cls: "deck-popover-header" });
		header.createSpan({ cls: "deck-popover-title", text: "Card Types" });
		header.createSpan({
			cls: "deck-popover-subtitle",
			text: "First colored type sets card color"
		});

		const list = popover.createDiv({ cls: "deck-types-list" });
		const summaries = collectDeckTypes(deck);

		if (summaries.length === 0) {
			list.createDiv({
				cls: "deck-types-empty",
				text: "No types in this deck yet. Add space-separated types to cards to color them."
			});
			return;
		}

		for (const summary of summaries) {
			const itemRow = list.createDiv({ cls: "deck-type-row" });

			const labelCol = itemRow.createDiv({ cls: "deck-type-row-info" });
			const swatch = labelCol.createSpan({ cls: "deck-type-dot" });
			if (summary.color !== null) {
				swatch.addClass("is-colored");
				swatch.style.setProperty("--deck-swatch-rgb", resolveCanvasColorRgb(summary.color));
			}
			labelCol.createSpan({ cls: "deck-type-name", text: summary.label });
			labelCol.createSpan({ cls: "deck-type-count", text: String(summary.count) });

			renderCanvasColorCircles(itemRow, {
				selectedColor: summary.color,
				onSelect: (color: CanvasColor | null) => {
					setTypeColor(deck, summary.key, color);
					this.commitChanges();
				}
			});
		}
	}

	private renderLayoutBoard(
		boardEl: HTMLElement,
		deck: DeckData,
		deckFile: TFile
	): void {
		const rowsContainer = boardEl.createDiv({ cls: "deck-rows" });

		if (deck.rows.length === 0) {
			const empty = rowsContainer.createDiv({ cls: "deck-empty-board" });
			empty.createEl("p", { text: "This deck has no horizontal lanes yet." });
			const btn = empty.createEl("button", {
				cls: "mod-cta",
				text: "Add Horizontal Lane",
				attr: { type: "button" }
			});
			btn.addEventListener("click", () => {
				addHorizontalLane(deck, "Main Deck");
				this.commitChanges();
			});
			return;
		}

		deck.rows.forEach((row, rowIndex) => {
			this.renderHorizontalLane(rowsContainer, deck, deckFile, row, rowIndex);
		});

		const addRowFooter = rowsContainer.createEl("button", {
			cls: "deck-add-row-banner",
			attr: { type: "button" }
		});
		setIcon(addRowFooter.createSpan({ cls: "deck-btn-icon" }), "plus");
		addRowFooter.createSpan({ text: "Add horizontal lane" });
		addRowFooter.addEventListener("click", () => {
			addHorizontalLane(deck, `Row ${deck.rows.length + 1}`);
			this.commitChanges();
		});
	}

	private renderHorizontalLane(
		parent: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		row: HorizontalLane,
		rowIndex: number
	): void {
		const rowEl = parent.createDiv({
			cls: `deck-row${row.collapsed ? " is-collapsed" : ""}`,
			attr: { "data-row-id": row.id }
		});

		const rowHeader = rowEl.createDiv({ cls: "deck-row-header" });

		const dragHandle = rowHeader.createSpan({
			cls: "deck-drag-handle",
			attr: { draggable: "true", title: "Drag to reorder horizontal lane" }
		});
		setIcon(dragHandle, "grip-vertical");
		dragHandle.addEventListener("dragstart", (event) => {
			this.dragPayload = { kind: "row", rowId: row.id };
			rowEl.addClass("is-dragging");
			event.dataTransfer?.setData("text/plain", row.id);
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
			}
		});
		dragHandle.addEventListener("dragend", () => {
			this.dragPayload = null;
			this.clearDropMarkers();
			rowEl.removeClass("is-dragging");
		});

		const collapseBtn = rowHeader.createEl("button", {
			cls: "deck-icon-btn",
			attr: {
				type: "button",
				"aria-label": row.collapsed ? "Expand row" : "Collapse row"
			}
		});
		setIcon(collapseBtn, row.collapsed ? "chevron-right" : "chevron-down");
		collapseBtn.addEventListener("click", () => {
			row.collapsed = !row.collapsed;
			this.commitChanges();
		});

		const titleInput = rowHeader.createEl("input", {
			cls: "deck-row-title-input",
			attr: {
				type: "text",
				placeholder: "Untitled horizontal lane"
			}
		});
		titleInput.value = row.title;
		titleInput.addEventListener("change", () => {
			row.title = titleInput.value.trim();
			this.requestSave();
		});
		titleInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				titleInput.blur();
			}
		});

		const rowCardCount = row.lanes.reduce((sum, lane) => sum + lane.cardIds.length, 0);
		rowHeader.createSpan({
			cls: "deck-count-pill",
			text: `${rowCardCount} ${rowCardCount === 1 ? "card" : "cards"}`
		});

		const rowActions = rowHeader.createDiv({ cls: "deck-row-actions" });

		const addLaneBtn = rowActions.createEl("button", {
			cls: "deck-subtle-btn",
			attr: { type: "button", title: "Add vertical lane to this row" }
		});
		setIcon(addLaneBtn.createSpan({ cls: "deck-btn-icon" }), "columns-2");
		addLaneBtn.createSpan({ text: "Add Lane" });
		addLaneBtn.addEventListener("click", () => {
			addVerticalLane(deck, row.id, `Lane ${row.lanes.length + 1}`);
			row.collapsed = false;
			this.commitChanges();
		});

		const deleteRowBtn = rowActions.createEl("button", {
			cls: "deck-icon-btn is-danger",
			attr: { type: "button", title: "Delete horizontal lane" }
		});
		setIcon(deleteRowBtn, "trash-2");
		deleteRowBtn.addEventListener("click", () => {
			deleteHorizontalLane(deck, row.id);
			this.commitChanges();
		});

		rowEl.addEventListener("dragover", (event) => {
			if (this.dragPayload?.kind !== "row" || this.dragPayload.rowId === row.id) {
				return;
			}
			event.preventDefault();
			const rect = rowEl.getBoundingClientRect();
			const placeBefore = event.clientY < rect.top + rect.height / 2;
			rowEl.toggleClass("is-row-drop-before", placeBefore);
			rowEl.toggleClass("is-row-drop-after", !placeBefore);
		});

		rowEl.addEventListener("dragleave", () => {
			rowEl.removeClass("is-row-drop-before");
			rowEl.removeClass("is-row-drop-after");
		});

		rowEl.addEventListener("drop", (event) => {
			if (this.dragPayload?.kind !== "row") {
				return;
			}
			event.preventDefault();
			const rect = rowEl.getBoundingClientRect();
			const placeBefore = event.clientY < rect.top + rect.height / 2;
			const targetIndex = placeBefore ? rowIndex : rowIndex + 1;
			const sourceRowId = this.dragPayload.rowId;
			this.dragPayload = null;
			this.clearDropMarkers();
			reorderHorizontalLane(deck, sourceRowId, targetIndex);
			this.commitChanges();
		});

		if (row.collapsed) {
			return;
		}

		const lanesTrack = rowEl.createDiv({ cls: "deck-lanes-track" });

		lanesTrack.addEventListener("dragover", (event) => {
			if (this.dragPayload?.kind !== "lane") {
				return;
			}
			event.preventDefault();
			lanesTrack.addClass("is-lane-track-drop");
		});

		lanesTrack.addEventListener("dragleave", (event) => {
			if (event.relatedTarget instanceof Node && lanesTrack.contains(event.relatedTarget)) {
				return;
			}
			lanesTrack.removeClass("is-lane-track-drop");
		});

		lanesTrack.addEventListener("drop", (event) => {
			if (this.dragPayload?.kind !== "lane") {
				return;
			}
			if ((event.target as HTMLElement | null)?.closest(".deck-lane")) {
				return;
			}
			event.preventDefault();
			const payload = this.dragPayload;
			this.dragPayload = null;
			this.clearDropMarkers();
			moveVerticalLane(deck, payload.rowId, payload.laneId, row.id, row.lanes.length);
			this.commitChanges();
		});

		row.lanes.forEach((lane, laneIndex) => {
			this.renderVerticalLane(lanesTrack, deck, deckFile, row, lane, laneIndex);
		});

		const addLaneGhost = lanesTrack.createEl("button", {
			cls: "deck-add-lane-ghost",
			attr: { type: "button", title: "Add vertical lane" }
		});
		setIcon(addLaneGhost.createSpan({ cls: "deck-btn-icon" }), "plus");
		addLaneGhost.createSpan({ text: "Lane" });
		addLaneGhost.addEventListener("click", () => {
			addVerticalLane(deck, row.id, `Lane ${row.lanes.length + 1}`);
			this.commitChanges();
		});
	}

	private renderVerticalLane(
		parent: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		row: HorizontalLane,
		lane: VerticalLane,
		laneIndex: number
	): void {
		const laneEl = parent.createDiv({
			cls: "deck-lane",
			attr: {
				"data-row-id": row.id,
				"data-lane-id": lane.id
			}
		});

		const header = laneEl.createDiv({ cls: "deck-lane-header" });

		const dragHandle = header.createSpan({
			cls: "deck-drag-handle",
			attr: { draggable: "true", title: "Drag to move vertical lane" }
		});
		setIcon(dragHandle, "grip-vertical");
		dragHandle.addEventListener("dragstart", (event) => {
			event.stopPropagation();
			this.dragPayload = { kind: "lane", rowId: row.id, laneId: lane.id };
			laneEl.addClass("is-dragging");
			event.dataTransfer?.setData("text/plain", lane.id);
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
			}
		});
		dragHandle.addEventListener("dragend", () => {
			this.dragPayload = null;
			this.clearDropMarkers();
			laneEl.removeClass("is-dragging");
		});

		const titleInput = header.createEl("input", {
			cls: "deck-lane-title-input",
			attr: {
				type: "text",
				placeholder: "Untitled lane"
			}
		});
		titleInput.value = lane.title;
		titleInput.addEventListener("change", () => {
			lane.title = titleInput.value.trim();
			this.requestSave();
		});
		titleInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				titleInput.blur();
			}
		});

		header.createSpan({ cls: "deck-count-pill", text: String(lane.cardIds.length) });

		const addCardBtn = header.createEl("button", {
			cls: "deck-icon-btn",
			attr: { type: "button", title: "Add card to this lane" }
		});
		setIcon(addCardBtn, "plus");
		addCardBtn.addEventListener("click", () => {
			this.openNewCardModal(row.id, lane.id);
		});

		const deleteLaneBtn = header.createEl("button", {
			cls: "deck-icon-btn is-danger",
			attr: { type: "button", title: "Delete vertical lane" }
		});
		setIcon(deleteLaneBtn, "x");
		deleteLaneBtn.addEventListener("click", () => {
			deleteVerticalLane(deck, row.id, lane.id);
			this.commitChanges();
		});

		laneEl.addEventListener("dragover", (event) => {
			if (this.dragPayload?.kind !== "lane" || this.dragPayload.laneId === lane.id) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			const rect = laneEl.getBoundingClientRect();
			const placeBefore = event.clientX < rect.left + rect.width / 2;
			laneEl.toggleClass("is-lane-drop-before", placeBefore);
			laneEl.toggleClass("is-lane-drop-after", !placeBefore);
		});

		laneEl.addEventListener("dragleave", (event) => {
			if (event.relatedTarget instanceof Node && laneEl.contains(event.relatedTarget)) {
				return;
			}
			laneEl.removeClass("is-lane-drop-before");
			laneEl.removeClass("is-lane-drop-after");
		});

		laneEl.addEventListener("drop", (event) => {
			if (this.dragPayload?.kind !== "lane") {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			const rect = laneEl.getBoundingClientRect();
			const placeBefore = event.clientX < rect.left + rect.width / 2;
			const targetIndex = placeBefore ? laneIndex : laneIndex + 1;
			const payload = this.dragPayload;
			this.dragPayload = null;
			this.clearDropMarkers();
			moveVerticalLane(deck, payload.rowId, payload.laneId, row.id, targetIndex);
			this.commitChanges();
		});

		const cardsContainer = laneEl.createDiv({ cls: "deck-lane-cards" });

		for (const cardId of lane.cardIds) {
			const card = findCard(deck, cardId);
			this.renderDraggableCardSlot(cardsContainer, deck, deckFile, card, null);
		}

		this.bindCardDropZone(cardsContainer, deck, row.id, lane.id);

		const footerBtn = laneEl.createEl("button", {
			cls: "deck-lane-add-card-btn",
			attr: { type: "button" }
		});
		setIcon(footerBtn.createSpan({ cls: "deck-btn-icon" }), "plus");
		footerBtn.createSpan({ text: "Add card" });
		footerBtn.addEventListener("click", () => {
			this.openNewCardModal(row.id, lane.id);
		});
	}

	private renderTypeGroupedBoard(
		boardEl: HTMLElement,
		deck: DeckData,
		deckFile: TFile
	): void {
		const typeLanes = buildTypeGroupLanes(deck);
		const track = boardEl.createDiv({ cls: "deck-type-lanes-track" });

		if (typeLanes.length === 0) {
			const empty = track.createDiv({ cls: "deck-empty-board" });
			empty.createEl("p", { text: "No cards in this deck yet." });
			const btn = empty.createEl("button", {
				cls: "mod-cta",
				text: "Create First Card",
				attr: { type: "button" }
			});
			btn.addEventListener("click", () => {
				this.openNewCardInFirstAvailableLane();
			});
			return;
		}

		for (const groupLane of typeLanes) {
			this.renderTypeGroupLane(track, deck, deckFile, groupLane);
		}
	}

	private renderTypeGroupLane(
		parent: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		groupLane: TypeGroupLane
	): void {
		const laneEl = parent.createDiv({
			cls: "deck-lane is-type-group-lane",
			attr: { "data-type-key": groupLane.key }
		});

		if (groupLane.color !== null) {
			laneEl.addClass("has-type-color");
			laneEl.style.setProperty("--deck-lane-color", resolveCanvasColorRgb(groupLane.color));
		}

		const header = laneEl.createDiv({ cls: "deck-lane-header" });
		const dot = header.createSpan({ cls: "deck-type-dot" });
		if (groupLane.color !== null) {
			dot.addClass("is-colored");
			dot.style.setProperty("--deck-swatch-rgb", resolveCanvasColorRgb(groupLane.color));
		}

		header.createSpan({ cls: "deck-lane-static-title", text: groupLane.label });
		header.createSpan({ cls: "deck-count-pill", text: String(groupLane.cardIds.length) });

		const addCardBtn = header.createEl("button", {
			cls: "deck-icon-btn",
			attr: { type: "button", title: `New ${groupLane.label} card` }
		});
		setIcon(addCardBtn, "plus");
		addCardBtn.addEventListener("click", () => {
			this.openNewCardInFirstAvailableLane(groupLane.isUntyped ? "" : groupLane.label);
		});

		const cardsContainer = laneEl.createDiv({ cls: "deck-lane-cards" });
		for (const cardId of groupLane.cardIds) {
			const card = findCard(deck, cardId);
			this.renderDraggableCardSlot(cardsContainer, deck, deckFile, card, groupLane.key);
		}

		cardsContainer.addEventListener("dragover", (event) => {
			if (this.dragPayload?.kind !== "card") {
				return;
			}
			event.preventDefault();
			cardsContainer.addClass("is-card-drop-target");
		});

		cardsContainer.addEventListener("dragleave", (event) => {
			if (event.relatedTarget instanceof Node && cardsContainer.contains(event.relatedTarget)) {
				return;
			}
			cardsContainer.removeClass("is-card-drop-target");
		});

		cardsContainer.addEventListener("drop", (event) => {
			cardsContainer.removeClass("is-card-drop-target");
			if (this.dragPayload?.kind !== "card") {
				return;
			}
			event.preventDefault();
			const payload = this.dragPayload;
			this.dragPayload = null;
			this.clearDropMarkers();
			reassignCardTypeForGroupDrop(
				deck,
				payload.cardId,
				payload.sourceTypeKey,
				groupLane.isUntyped ? null : groupLane.key,
				groupLane.isUntyped ? null : groupLane.label
			);
			this.commitChanges();
		});
	}

	private renderDraggableCardSlot(
		container: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		card: DeckCard,
		sourceTypeKey: string | null
	): HTMLElement {
		const cardEl = renderDeckCard(container, {
			app: this.app,
			deckFile,
			card,
			typeColors: deck.typeColors,
			compact: deck.view.compact,
			onEdit: (targetCard) => this.openEditCardModal(targetCard),
			onDuplicate: (targetCard) => {
				duplicateCard(deck, targetCard.id);
				this.commitChanges();
			},
			onDelete: (targetCard) => {
				deleteCard(deck, targetCard.id);
				this.commitChanges();
			},
			onImageDrop: (targetCard, dataTransfer) => {
				void this.handleDirectImageDropOnCard(targetCard, dataTransfer);
			}
		});

		cardEl.setAttr("draggable", "true");

		cardEl.addEventListener("dragstart", (event) => {
			event.stopPropagation();
			this.hideHoverPreview();
			this.dragPayload = { kind: "card", cardId: card.id, sourceTypeKey };
			cardEl.addClass("is-dragging");
			event.dataTransfer?.setData("text/plain", card.id);
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
			}
		});

		cardEl.addEventListener("dragend", () => {
			this.dragPayload = null;
			this.clearDropMarkers();
			cardEl.removeClass("is-dragging");
		});

		cardEl.addEventListener("click", (event) => {
			const target = event.target as HTMLElement | null;
			if (target?.closest(".deck-card-actions")) {
				return;
			}
			this.openEditCardModal(card);
		});

		if (deck.view.compact) {
			cardEl.addEventListener("mouseenter", () => {
				if (this.dragPayload === null) {
					this.showHoverPreview(cardEl, card, deck, deckFile);
				}
			});
			cardEl.addEventListener("mouseleave", () => {
				this.hideHoverPreview();
			});
		}

		return cardEl;
	}

	private bindCardDropZone(
		cardsContainer: HTMLElement,
		deck: DeckData,
		rowId: string,
		laneId: string
	): void {
		cardsContainer.addEventListener("dragover", (event) => {
			if (this.dragPayload?.kind === "card") {
				event.preventDefault();
				event.stopPropagation();
				cardsContainer.addClass("is-card-drop-target");
				this.updateCardDropIndicator(cardsContainer, event.clientY);
				return;
			}

			if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) {
				event.preventDefault();
				event.stopPropagation();
				cardsContainer.addClass("is-card-drop-target");
			}
		});

		cardsContainer.addEventListener("dragleave", (event) => {
			if (event.relatedTarget instanceof Node && cardsContainer.contains(event.relatedTarget)) {
				return;
			}
			cardsContainer.removeClass("is-card-drop-target");
			this.removeDropIndicatorFrom(cardsContainer);
		});

		cardsContainer.addEventListener("drop", (event) => {
			cardsContainer.removeClass("is-card-drop-target");
			this.removeDropIndicatorFrom(cardsContainer);

			if (this.dragPayload?.kind === "card") {
				event.preventDefault();
				event.stopPropagation();
				const targetIndex = this.computeDropIndex(cardsContainer, event.clientY);
				const cardId = this.dragPayload.cardId;
				this.dragPayload = null;
				this.clearDropMarkers();
				moveCard(deck, cardId, rowId, laneId, targetIndex);
				this.commitChanges();
				return;
			}

			if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) {
				const droppedImage = extractImageFileFromDataTransfer(event.dataTransfer);
				if (droppedImage) {
					event.preventDefault();
					event.stopPropagation();
					this.openNewCardModal(rowId, laneId, "", droppedImage);
				}
			}
		});
	}

	private computeDropIndex(cardsContainer: HTMLElement, clientY: number): number {
		const cardElements = Array.from(cardsContainer.querySelectorAll<HTMLElement>(":scope > .deck-card"));
		for (let index = 0; index < cardElements.length; index += 1) {
			const rect = cardElements[index].getBoundingClientRect();
			if (clientY < rect.top + rect.height / 2) {
				return index;
			}
		}
		return cardElements.length;
	}

	private updateCardDropIndicator(cardsContainer: HTMLElement, clientY: number): void {
		this.removeDropIndicatorFrom(cardsContainer);
		const indicator = document.createElement("div");
		indicator.className = "deck-drop-indicator";

		const cardElements = Array.from(cardsContainer.querySelectorAll<HTMLElement>(":scope > .deck-card"));
		const dropIndex = this.computeDropIndex(cardsContainer, clientY);
		if (dropIndex >= cardElements.length) {
			cardsContainer.appendChild(indicator);
		} else {
			cardsContainer.insertBefore(indicator, cardElements[dropIndex]);
		}
	}

	private removeDropIndicatorFrom(container: HTMLElement): void {
		const existing = container.querySelectorAll(".deck-drop-indicator");
		existing.forEach((el) => el.remove());
	}

	private clearDropMarkers(): void {
		this.contentEl.querySelectorAll(".deck-drop-indicator").forEach((el) => el.remove());
		this.contentEl
			.querySelectorAll(
				".is-card-drop-target, .is-lane-drop-before, .is-lane-drop-after, .is-row-drop-before, .is-row-drop-after, .is-lane-track-drop"
			)
			.forEach((el) => {
				el.removeClass("is-card-drop-target");
				el.removeClass("is-lane-drop-before");
				el.removeClass("is-lane-drop-after");
				el.removeClass("is-row-drop-before");
				el.removeClass("is-row-drop-after");
				el.removeClass("is-lane-track-drop");
			});
	}

	private showHoverPreview(
		anchorEl: HTMLElement,
		card: DeckCard,
		deck: DeckData,
		deckFile: TFile
	): void {
		this.hideHoverPreview();
		const previewEl = document.body.createDiv({ cls: "deck-hover-preview" });
		renderDeckCard(previewEl, {
			app: this.app,
			deckFile,
			card,
			typeColors: deck.typeColors,
			compact: false,
			interactive: false
		});

		const anchorRect = anchorEl.getBoundingClientRect();
		const previewWidth = 236;
		const previewHeight = 320;
		const margin = 12;

		let left = anchorRect.right + margin;
		if (left + previewWidth > window.innerWidth - margin) {
			left = Math.max(margin, anchorRect.left - previewWidth - margin);
		}
		let top = anchorRect.top - 24;
		if (top + previewHeight > window.innerHeight - margin) {
			top = Math.max(margin, window.innerHeight - previewHeight - margin);
		}
		if (top < margin) {
			top = margin;
		}

		previewEl.style.left = `${left}px`;
		previewEl.style.top = `${top}px`;
		this.hoverPreviewEl = previewEl;
	}

	private hideHoverPreview(): void {
		if (this.hoverPreviewEl) {
			this.hoverPreviewEl.remove();
			this.hoverPreviewEl = null;
		}
	}

	private openNewCardInFirstAvailableLane(initialTypeLine = ""): void {
		const deck = this.requireDeck();
		let targetRow = deck.rows[0];
		if (!targetRow) {
			targetRow = addHorizontalLane(deck, "Main Deck");
		}
		let targetLane = targetRow.lanes[0];
		if (!targetLane) {
			targetLane = addVerticalLane(deck, targetRow.id, "Lane 1");
		}
		this.openNewCardModal(targetRow.id, targetLane.id, initialTypeLine);
	}

	private openNewCardModal(
		rowId: string,
		laneId: string,
		initialTypeLine = "",
		initialPendingFile?: File
	): void {
		this.hideHoverPreview();
		const deck = this.requireDeck();
		const deckFile = this.requireFile();

		const modal = new CardEditorModal({
			app: this.app,
			deckFile,
			typeColors: deck.typeColors,
			initialTypeLine,
			initialPendingFile,
			onSubmit: (input) => {
				createCardInLane(deck, rowId, laneId, input);
				this.commitChanges();
			}
		});
		modal.open();
	}

	private openEditCardModal(card: DeckCard): void {
		this.hideHoverPreview();
		const deck = this.requireDeck();
		const deckFile = this.requireFile();

		const modal = new CardEditorModal({
			app: this.app,
			deckFile,
			typeColors: deck.typeColors,
			existingCard: card,
			onSubmit: (input) => {
				updateCard(deck, card.id, input);
				this.commitChanges();
			},
			onDelete: () => {
				deleteCard(deck, card.id);
				this.commitChanges();
			}
		});
		modal.open();
	}

	private async handleDirectImageDropOnCard(
		card: DeckCard,
		dataTransfer: DataTransfer
	): Promise<void> {
		const deck = this.requireDeck();
		const deckFile = this.requireFile();

		try {
			const externalImage = extractImageFileFromDataTransfer(dataTransfer);
			if (externalImage) {
				const savedName = await saveImageNextToDeck(
					this.app,
					deckFile,
					externalImage,
					card.title.trim() || externalImage.name.replace(/\.[^.]+$/, "") || "card-art",
					externalImage.name
				);
				card.image = savedName;
				this.commitChanges();
				return;
			}

			const vaultImage = extractVaultImageFromDataTransfer(this.app, deckFile, dataTransfer);
			if (vaultImage) {
				const savedName = await copyVaultImageNextToDeck(this.app, deckFile, vaultImage);
				card.image = savedName;
				this.commitChanges();
				return;
			}

			new Notice("Dropped item is not a supported image.");
		} catch (error) {
			new Notice(`Failed to attach image: ${(error as Error).message}`);
			throw error;
		}
	}
}

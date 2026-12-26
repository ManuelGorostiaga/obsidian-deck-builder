import { Menu, Notice, setIcon, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import { renderDeckCard } from "./card-renderer";
import { renderCanvasColorCircles } from "./color-picker";
import { resolveCanvasColorRgb } from "./color-utils";
import { DeckHistory } from "./deck-history";
import {
	buildTypeGroupLanes,
	collectDeckTypes,
	computePinchCamera,
	computeRowLayoutMetrics,
	computeViewportWorldRect,
	createCardInCell,
	deleteCard,
	duplicateCard,
	findCard,
	getCardsInCell,
	getCellGroups,
	getCellTitle,
	getOrderedCards,
	groupCardsInFirstCell,
	moveCardsRelative,
	parseDeckJson,
	reassignCardTypeForGroupDrop,
	serializeDeck,
	setCellTitle,
	setTypeColor,
	shouldKeepMounted,
	spreadCardsRight,
	updateCard
} from "./deck-model";
import { DECK_ICON_ID } from "./icons";
import {
	copyVaultImageNextToDeck,
	extractImageFileFromDataTransfer,
	extractVaultImageFromDataTransfer,
	saveImageNextToDeck
} from "./image-handler";
import {
	CanvasColor,
	CardEditableField,
	CellGroup,
	DECK_VIEW_TYPE,
	DeckCard,
	DeckCardPatch,
	DeckData,
	DeckGroupMode,
	RowLayoutMetrics,
	TypeGroupLane,
	TypeGroupMatchMode,
	WorldRect
} from "./types";

type ActivePopover = "view" | "types" | null;
type TouchMode = "none" | "pending" | "pan" | "pinch" | "card-drag";

interface EditingTarget {
	cardId: string;
	field: CardEditableField;
}

interface CellCoord {
	row: number;
	col: number;
}

interface DragCardPayload {
	cardIds: string[];
	anchorCardId: string;
	sourceTypeKey: string | null;
}

interface RenderedLayoutCell {
	titleSlotEl: HTMLElement | null;
	stackEl: HTMLElement | null;
	cards: Map<string, HTMLElement>;
}

interface RenderedTypeColumn {
	colEl: HTMLElement;
	stackEl: HTMLElement;
	cards: Map<string, HTMLElement>;
}

const CARD_WIDTH = 220;
const CARD_HEIGHT = 312;
const CARD_COMPACT_HEIGHT = 44;
const CELL_W = 248;
const CELL_PAD_X = 14;
const CELL_PAD_Y_FULL = 20;
const CELL_PAD_Y_COMPACT = 12;
const BASE_CELL_H_FULL = 352;
const BASE_CELL_H_COMPACT = 68;
const STACK_STEP_FULL = 34;
const STACK_STEP_COMPACT = 26;
const CELL_TITLE_OFFSET = 24;
const TYPE_HEADER_HEIGHT = 36;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 1.6;
const PAN_DRAG_THRESHOLD = 5;
const GRID_CROSS_HALF = 5;
const TOUCH_LONG_PRESS_MS = 380;
const TOUCH_DRAG_THRESHOLD = 8;
const TOUCH_SIDEBAR_EDGE_PX = 24;
const CULL_MOUNT_OVERSCAN_PX = 180;
const CULL_UNMOUNT_OVERSCAN_PX = 320;

export class DeckView extends TextFileView {
	private deck: DeckData | null = null;
	private loadError: string | null = null;
	private activePopover: ActivePopover = null;
	private selectedCardIds: Set<string> = new Set();
	private editingTarget: EditingTarget | null = null;
	private editingCellTitle: CellCoord | null = null;
	private hoveredCellCoord: CellCoord | null = null;
	private rowMetrics: RowLayoutMetrics | null = null;
	private dragPayload: DragCardPayload | null = null;
	private hoverPreviewEl: HTMLElement | null = null;
	private history = new DeckHistory(100);
	private cachedLayoutGroups: CellGroup[] = [];
	private cachedTypeLanes: TypeGroupLane[] = [];
	private renderedLayoutCells: Map<string, RenderedLayoutCell> = new Map();
	private renderedTypeColumns: Map<string, RenderedTypeColumn> = new Map();

	private panX = 32;
	private panY = 32;
	private zoom = 1;
	private isSpaceDown = false;
	private isPanning = false;
	private didPanMove = false;
	private panStartClientX = 0;
	private panStartClientY = 0;
	private panOriginX = 0;
	private panOriginY = 0;

	private isBoxSelecting = false;
	private didBoxDrag = false;
	private boxStartClientX = 0;
	private boxStartClientY = 0;
	private boxAdditive = false;
	private boxBaseSelection: Set<string> = new Set();
	private editActiveOnPointerDown = false;

	private touchMode: TouchMode = "none";
	private touchStartClientX = 0;
	private touchStartClientY = 0;
	private touchLastClientX = 0;
	private touchLastClientY = 0;
	private touchPanOriginX = 0;
	private touchPanOriginY = 0;
	private touchPinchStartDist = 0;
	private touchPinchStartZoom = 1;
	private touchPinchWorldX = 0;
	private touchPinchWorldY = 0;
	private touchLongPressTimer: number | null = null;
	private touchTargetCardId: string | null = null;
	private touchTargetSourceTypeKey: string | null = null;
	private touchDidLongPress = false;
	private touchEditActiveOnStart = false;
	private touchStartedOnEmptyCanvas = false;
	private touchDragGhostEl: HTMLElement | null = null;
	private touchPassThroughToHost = false;
	private lastTouchEndTime = 0;

	private viewportEl: HTMLElement | null = null;
	private rowLinesLayerEl: HTMLElement | null = null;
	private worldEl: HTMLElement | null = null;
	private hoverCellEl: HTMLElement | null = null;
	private cellPencilBtnEl: HTMLButtonElement | null = null;
	private selectionBoxEl: HTMLElement | null = null;
	private resizeObserver: ResizeObserver | null = null;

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

		this.registerDomEvent(document, "mousemove", (event: MouseEvent) => {
			if (this.isPanning) {
				const dx = event.clientX - this.panStartClientX;
				const dy = event.clientY - this.panStartClientY;
				if (!this.didPanMove && Math.hypot(dx, dy) > PAN_DRAG_THRESHOLD) {
					this.didPanMove = true;
					this.viewportEl?.addClass("is-panning");
					this.hideHoverCell();
					this.hideCellPencil();
				}
				if (this.didPanMove) {
					this.panX = this.panOriginX + dx;
					this.panY = this.panOriginY + dy;
					this.updateCameraDom();
				}
				return;
			}

			if (this.isBoxSelecting && this.viewportEl && this.selectionBoxEl) {
				const dx = event.clientX - this.boxStartClientX;
				const dy = event.clientY - this.boxStartClientY;
				if (!this.didBoxDrag && Math.hypot(dx, dy) > PAN_DRAG_THRESHOLD) {
					this.didBoxDrag = true;
					this.viewportEl.addClass("is-box-selecting");
					this.hideHoverCell();
					this.hideCellPencil();
					this.editingTarget = null;
					this.editingCellTitle = null;
				}
				if (this.didBoxDrag) {
					this.updateSelectionBox(event.clientX, event.clientY);
				}
			}
		});

		this.registerDomEvent(document, "mouseup", (event: MouseEvent) => {
			if (this.isPanning) {
				this.isPanning = false;
				this.didPanMove = false;
				this.viewportEl?.removeClass("is-panning");
				return;
			}

			if (Date.now() - this.lastTouchEndTime < 500) {
				return;
			}

			if (!this.isBoxSelecting) {
				return;
			}

			const wasDrag = this.didBoxDrag;
			const hadActiveUi = this.editActiveOnPointerDown;

			this.isBoxSelecting = false;
			this.didBoxDrag = false;
			this.editActiveOnPointerDown = false;
			this.viewportEl?.removeClass("is-box-selecting");
			this.selectionBoxEl?.removeClass("is-visible");

			if (wasDrag) {
				return;
			}

			if (hadActiveUi) {
				this.selectedCardIds.clear();
				this.editingTarget = null;
				this.editingCellTitle = null;
				this.render();
				return;
			}

			if (this.deck && this.deck.view.groupBy === "layout") {
				const cell = this.screenToCell(event.clientX, event.clientY);
				this.createEmptyCardAtCell(cell.row, cell.col);
			}
		});

		this.registerDomEvent(document, "keydown", (event: KeyboardEvent) => {
			if (this.app.workspace.getActiveViewOfType(DeckView) !== this) {
				return;
			}
			const keyLower = event.key.toLowerCase();
			if (!this.isInputFocused(event.target)) {
				const isUndo =
					(event.ctrlKey || event.metaKey) &&
					!event.altKey &&
					!event.shiftKey &&
					keyLower === "z";
				if (isUndo) {
					event.preventDefault();
					event.stopPropagation();
					this.undo();
					return;
				}
				const isRedo =
					(event.ctrlKey || event.metaKey) &&
					!event.altKey &&
					(keyLower === "y" || (event.shiftKey && keyLower === "z"));
				if (isRedo) {
					event.preventDefault();
					event.stopPropagation();
					this.redo();
					return;
				}
				const isGroup =
					!event.ctrlKey &&
					!event.metaKey &&
					!event.altKey &&
					keyLower === "g";
				if (
					isGroup &&
					this.editingTarget === null &&
					this.editingCellTitle === null &&
					this.deck &&
					this.deck.view.groupBy === "layout" &&
					this.selectedCardIds.size > 1
				) {
					event.preventDefault();
					this.groupSelectedCards();
					return;
				}
			}
			if (event.code === "Space" && !this.isInputFocused(event.target)) {
				this.isSpaceDown = true;
				this.viewportEl?.addClass("is-space-ready");
				this.hideHoverCell();
				this.hideCellPencil();
			}
			if (event.key === "Escape" && this.activePopover !== null) {
				this.activePopover = null;
				this.render();
				return;
			}
			if (
				(event.key === "Escape" || event.key === "Enter") &&
				this.editingTarget?.field === "image"
			) {
				event.preventDefault();
				this.editingTarget = null;
				this.render();
				return;
			}
			if (
				event.key === "Escape" &&
				!this.isInputFocused(event.target) &&
				this.selectedCardIds.size > 0
			) {
				this.selectedCardIds.clear();
				this.render();
				return;
			}
			const isDeleteShortcut =
				event.key === "Delete" ||
				((event.ctrlKey || event.metaKey) && event.key === "Backspace");
			if (
				isDeleteShortcut &&
				!this.isInputFocused(event.target) &&
				this.editingTarget === null &&
				this.editingCellTitle === null &&
				this.selectedCardIds.size > 0 &&
				this.deck
			) {
				event.preventDefault();
				const idsToDelete = Array.from(this.selectedCardIds).filter(
					(id) => this.deck && Boolean(this.deck.cards[id])
				);
				for (const id of idsToDelete) {
					deleteCard(this.deck, id);
				}
				this.selectedCardIds.clear();
				this.commitChanges();
			}
		});

		this.registerDomEvent(document, "keyup", (event: KeyboardEvent) => {
			if (event.code === "Space") {
				this.isSpaceDown = false;
				this.viewportEl?.removeClass("is-space-ready");
			}
		});

		this.registerDomEvent(window, "blur", () => {
			this.isSpaceDown = false;
			this.viewportEl?.removeClass("is-space-ready");
		});

		this.registerDomEvent(document, "paste", (event: ClipboardEvent) => {
			if (this.app.workspace.getActiveViewOfType(DeckView) !== this) {
				return;
			}
			if (!this.deck || !this.file || !event.clipboardData) {
				return;
			}
			const imageFile = extractImageFileFromDataTransfer(event.clipboardData);
			if (!imageFile) {
				return;
			}
			event.preventDefault();
			void this.handleClipboardImagePaste(imageFile);
		});
	}

	async onClose(): Promise<void> {
		this.disconnectResizeObserver();
		this.hideHoverPreview();
		this.resetTouchState();
		this.unloadImagesInContainer(this.contentEl);
		this.clearRenderedCanvasCaches();
	}

	getViewData(): string {
		if (!this.deck) {
			throw new Error("Cannot serialize DeckView because no valid deck is loaded");
		}
		return serializeDeck(this.deck);
	}

	setViewData(data: string, clear: boolean): void {
		this.hideHoverPreview();
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.selectedCardIds.clear();
		try {
			this.deck = parseDeckJson(data);
			const snapshot = serializeDeck(this.deck);
			if (clear) {
				this.history.reset(snapshot);
			} else {
				this.history.record(snapshot);
			}
			this.loadError = null;
		} catch (error) {
			this.deck = null;
			this.history.reset(null);
			this.loadError = (error as Error).message;
			this.render();
			new Notice(`Deck file error: ${this.loadError}`);
			throw error;
		}
		this.render();
	}

	clear(): void {
		this.disconnectResizeObserver();
		this.hideHoverPreview();
		this.resetTouchState();
		this.unloadImagesInContainer(this.contentEl);
		this.clearRenderedCanvasCaches();
		this.deck = null;
		this.history.reset(null);
		this.loadError = null;
		this.activePopover = null;
		this.selectedCardIds.clear();
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.hoveredCellCoord = null;
		this.rowMetrics = null;
		this.dragPayload = null;
		this.viewportEl = null;
		this.rowLinesLayerEl = null;
		this.worldEl = null;
		this.hoverCellEl = null;
		this.cellPencilBtnEl = null;
		this.selectionBoxEl = null;
		this.contentEl.empty();
	}

	toggleCompactView(): void {
		const deck = this.requireDeck();
		deck.view.compact = !deck.view.compact;
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.commitChanges();
	}

	toggleGroupByMode(): void {
		const deck = this.requireDeck();
		deck.view.groupBy = deck.view.groupBy === "layout" ? "type" : "layout";
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.commitChanges();
	}

	undo(): void {
		if (!this.deck) {
			return;
		}
		const previous = this.history.undo();
		if (previous === null) {
			return;
		}
		this.deck = parseDeckJson(previous);
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.requestSave();
		this.render();
	}

	redo(): void {
		if (!this.deck) {
			return;
		}
		const next = this.history.redo();
		if (next === null) {
			return;
		}
		this.deck = parseDeckJson(next);
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.requestSave();
		this.render();
	}

	private groupSelectedCards(): void {
		const deck = this.requireDeck();
		const ids = Array.from(this.selectedCardIds).filter((id) => Boolean(deck.cards[id]));
		if (ids.length <= 1) {
			return;
		}
		groupCardsInFirstCell(deck, ids);
		this.selectedCardIds = new Set(ids);
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.commitChanges();
	}

	private spreadCardsFromCell(row: number, col: number, clickedCardId: string): void {
		const deck = this.requireDeck();
		const cellCards = getCardsInCell(deck, row, col);
		const validSelected = Array.from(this.selectedCardIds).filter((id) =>
			Boolean(deck.cards[id])
		);
		const useSelectedSubset =
			this.selectedCardIds.has(clickedCardId) &&
			validSelected.length > 1 &&
			validSelected.every((id) => {
				const candidate = deck.cards[id];
				return candidate.row === row && candidate.col === col;
			});
		const targetIds = useSelectedSubset ? validSelected : cellCards.map((c) => c.id);
		if (targetIds.length <= 1) {
			return;
		}
		spreadCardsRight(deck, targetIds);
		this.selectedCardIds = new Set(targetIds);
		this.editingTarget = null;
		this.editingCellTitle = null;
		this.commitChanges();
	}

	private openCardContextMenuAt(
		x: number,
		y: number,
		card: DeckCard,
		mouseEvent?: MouseEvent
	): void {
		this.hideHoverPreview();

		const deck = this.requireDeck();
		if (!this.selectedCardIds.has(card.id)) {
			this.selectedCardIds = new Set([card.id]);
			this.worldEl?.querySelectorAll<HTMLElement>(".deck-card[data-card-id]").forEach((el) => {
				const cardId = el.dataset.cardId;
				el.toggleClass("is-selected", cardId === card.id);
			});
		}

		const menu = new Menu();
		let hasLayoutActions = false;

		if (deck.view.groupBy === "layout") {
			const selectedCards = getOrderedCards(deck).filter((candidate) =>
				this.selectedCardIds.has(candidate.id)
			);
			const spansMultipleCells =
				new Set(selectedCards.map((c) => `${c.row}:${c.col}`)).size > 1;
			if (selectedCards.length > 1 && spansMultipleCells) {
				hasLayoutActions = true;
				menu.addItem((item) => {
					item
						.setTitle("Group")
						.setIcon("layers")
						.onClick(() => {
							this.groupSelectedCards();
						});
				});
			}

			if (getCardsInCell(deck, card.row, card.col).length > 1) {
				hasLayoutActions = true;
				menu.addItem((item) => {
					item
						.setTitle("Spread")
						.setIcon("move-horizontal")
						.onClick(() => {
							this.spreadCardsFromCell(card.row, card.col, card.id);
						});
				});
			}
		}

		if (hasLayoutActions) {
			menu.addSeparator();
		}

		const targetIds = getOrderedCards(deck)
			.filter((candidate) => this.selectedCardIds.has(candidate.id))
			.map((candidate) => candidate.id);
		const actionIds = targetIds.length > 0 ? targetIds : [card.id];

		menu.addItem((item) => {
			item
				.setTitle("Duplicate")
				.setIcon("copy")
				.onClick(() => {
					const createdIds: string[] = [];
					for (const id of actionIds) {
						const copy = duplicateCard(deck, id);
						createdIds.push(copy.id);
					}
					this.selectedCardIds = new Set(createdIds);
					this.editingTarget = null;
					this.commitChanges();
				});
		});

		menu.addItem((item) => {
			item
				.setTitle(actionIds.length > 1 ? `Delete ${actionIds.length} cards` : "Delete")
				.setIcon("trash-2")
				.onClick(() => {
					for (const id of actionIds) {
						deleteCard(deck, id);
						this.selectedCardIds.delete(id);
						if (this.editingTarget?.cardId === id) {
							this.editingTarget = null;
						}
					}
					this.selectedCardIds.clear();
					this.commitChanges();
				});
		});

		if (mouseEvent) {
			menu.showAtMouseEvent(mouseEvent);
		} else {
			menu.showAtPosition({ x, y });
		}
	}

	private openEmptyCellContextMenuAt(x: number, y: number): void {
		const deck = this.requireDeck();
		const cell = this.screenToCell(x, y);
		const menu = new Menu();
		let hasLayoutActions = false;

		if (deck.view.groupBy === "layout") {
			hasLayoutActions = true;
			menu.addItem((item) => {
				item
					.setTitle("New card")
					.setIcon("plus")
					.onClick(() => {
						this.createEmptyCardAtCell(cell.row, cell.col);
					});
			});
			menu.addItem((item) => {
				item
					.setTitle("Edit cell title")
					.setIcon("pencil")
					.onClick(() => {
						this.editingTarget = null;
						this.editingCellTitle = { row: cell.row, col: cell.col };
						this.hideHoverCell();
						this.hideCellPencil();
						this.render();
					});
			});
		}

		const canUndo = this.history.canUndo();
		const canRedo = this.history.canRedo();
		if (canUndo || canRedo) {
			if (hasLayoutActions) {
				menu.addSeparator();
			}
			if (canUndo) {
				menu.addItem((item) => {
					item
						.setTitle("Undo")
						.setIcon("undo-2")
						.onClick(() => {
							this.undo();
						});
				});
			}
			if (canRedo) {
				menu.addItem((item) => {
					item
						.setTitle("Redo")
						.setIcon("redo-2")
						.onClick(() => {
							this.redo();
						});
				});
			}
		}

		if (hasLayoutActions || canUndo || canRedo) {
			menu.showAtPosition({ x, y });
		}
	}

	private clearTouchLongPressTimer(): void {
		if (this.touchLongPressTimer !== null) {
			window.clearTimeout(this.touchLongPressTimer);
			this.touchLongPressTimer = null;
		}
	}

	private cleanupTouchDragVisuals(): void {
		if (this.touchDragGhostEl) {
			this.touchDragGhostEl.remove();
			this.touchDragGhostEl = null;
		}
		this.hideHoverCell();
		this.clearDropHighlights();
		this.contentEl.querySelectorAll(".deck-card.is-dragging").forEach((el) => {
			el.removeClass("is-dragging");
		});
	}

	private resetTouchState(): void {
		this.clearTouchLongPressTimer();
		this.cleanupTouchDragVisuals();
		this.touchMode = "none";
		this.touchTargetCardId = null;
		this.touchTargetSourceTypeKey = null;
		this.touchDidLongPress = false;
		this.touchEditActiveOnStart = false;
		this.touchStartedOnEmptyCanvas = false;
		this.touchPassThroughToHost = false;
		this.dragPayload = null;
		this.viewportEl?.removeClass("is-panning");
	}

	private isTouchAtScreenEdge(clientX: number): boolean {
		return clientX <= TOUCH_SIDEBAR_EDGE_PX || clientX >= window.innerWidth - TOUCH_SIDEBAR_EDGE_PX;
	}

	private showTouchDragGhost(clientX: number, clientY: number, label: string, count: number): void {
		if (this.touchDragGhostEl) {
			this.touchDragGhostEl.remove();
		}
		const text = count > 1 ? `${count} cards` : label;
		const ghost = document.body.createDiv({ cls: "deck-touch-drag-ghost", text });
		ghost.style.left = `${clientX}px`;
		ghost.style.top = `${clientY}px`;
		this.touchDragGhostEl = ghost;
	}

	private updateTouchDropHighlight(clientX: number, clientY: number, deck: DeckData): void {
		this.clearDropHighlights();
		this.hideHoverCell();

		const elements = document.elementsFromPoint(clientX, clientY);
		if (
			elements.some(
				(el) => el.closest(".deck-floating-controls") || el.closest(".deck-popover")
			)
		) {
			return;
		}

		if (deck.view.groupBy === "layout") {
			const stackEl = elements.find((el) =>
				el.matches(".deck-stack[data-row][data-col]")
			) as HTMLElement | undefined;
			if (stackEl) {
				stackEl.addClass("is-stack-drop-target");
				return;
			}
			const cell = this.screenToCell(clientX, clientY);
			this.positionHoverCell(cell.row, cell.col, true);
			return;
		}

		const typeColEl = elements.find((el) =>
			el.matches(".deck-type-column[data-type-key]")
		) as HTMLElement | undefined;
		if (typeColEl) {
			typeColEl.addClass("is-type-col-drop-target");
		}
	}

	private bindTouchInteractions(viewportEl: HTMLElement, deck: DeckData): void {
		const getTouchDistance = (t0: Touch, t1: Touch): number => {
			return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
		};

		viewportEl.addEventListener("pointerdown", (event: PointerEvent) => {
			if (event.pointerType !== "touch") {
				return;
			}
			if (!this.isTouchAtScreenEdge(event.clientX)) {
				event.stopPropagation();
			}
		});

		const stopTouchPointerPropagation = (event: PointerEvent): void => {
			if (event.pointerType !== "touch") {
				return;
			}
			if (!this.touchPassThroughToHost) {
				event.stopPropagation();
			}
		};
		viewportEl.addEventListener("pointermove", stopTouchPointerPropagation);
		viewportEl.addEventListener("pointerup", stopTouchPointerPropagation);
		viewportEl.addEventListener("pointercancel", stopTouchPointerPropagation);

		viewportEl.addEventListener(
			"touchstart",
			(event: TouchEvent) => {
				if (event.touches.length === 1 && this.isTouchAtScreenEdge(event.touches[0].clientX)) {
					this.touchPassThroughToHost = true;
					this.clearTouchLongPressTimer();
					this.touchMode = "none";
					return;
				}
				this.touchPassThroughToHost = false;
				event.stopPropagation();

				const target = event.target as HTMLElement | null;
				if (!target) {
					return;
				}
				if (
					target.closest(".deck-floating-controls") ||
					target.closest(".deck-popover") ||
					target.closest(".deck-cell-pencil-btn") ||
					target.closest(".deck-cell-title-input") ||
					target.closest(".deck-tcg-art.is-recentering") ||
					this.isInputFocused(target)
				) {
					return;
				}

				if (event.touches.length === 2) {
					event.preventDefault();
					this.clearTouchLongPressTimer();
					this.cleanupTouchDragVisuals();
					this.dragPayload = null;
					this.hideHoverCell();
					this.hideCellPencil();

					const t0 = event.touches[0];
					const t1 = event.touches[1];
					const dist = getTouchDistance(t0, t1);
					if (dist < 1) {
						return;
					}
					const rect = viewportEl.getBoundingClientRect();
					const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
					const midY = (t0.clientY + t1.clientY) / 2 - rect.top;

					this.touchMode = "pinch";
					this.touchPinchStartDist = dist;
					this.touchPinchStartZoom = this.zoom;
					this.touchPinchWorldX = (midX - this.panX) / this.zoom;
					this.touchPinchWorldY = (midY - this.panY) / this.zoom;
					return;
				}

				if (event.touches.length !== 1) {
					return;
				}

				const scrollableDesc = target.closest<HTMLElement>(".deck-tcg-description");
				if (scrollableDesc && scrollableDesc.scrollHeight > scrollableDesc.clientHeight) {
					return;
				}

				const touch = event.touches[0];
				this.clearTouchLongPressTimer();
				this.touchMode = "pending";
				this.touchStartClientX = touch.clientX;
				this.touchStartClientY = touch.clientY;
				this.touchLastClientX = touch.clientX;
				this.touchLastClientY = touch.clientY;
				this.touchPanOriginX = this.panX;
				this.touchPanOriginY = this.panY;
				this.touchDidLongPress = false;
				this.touchEditActiveOnStart =
					this.editingTarget !== null ||
					this.editingCellTitle !== null ||
					this.activePopover !== null ||
					this.selectedCardIds.size > 0;

				const insideInteractiveSub =
					target.closest(".deck-card-action-btn") !== null ||
					target.closest(".deck-art-clear-btn") !== null ||
					target.closest(".deck-cell-title-label") !== null ||
					target.closest(".deck-type-column-header") !== null;
				if (insideInteractiveSub) {
					this.touchTargetCardId = null;
					this.touchTargetSourceTypeKey = null;
					this.touchStartedOnEmptyCanvas = false;
					return;
				}

				const cardEl = target.closest<HTMLElement>(".deck-card[data-card-id]");
				if (cardEl && cardEl.dataset.cardId) {
					const cardId = cardEl.dataset.cardId;
					const sourceTypeKey =
						cardEl.closest<HTMLElement>(".deck-type-column")?.dataset.typeKey ?? null;
					this.touchTargetCardId = cardId;
					this.touchTargetSourceTypeKey = sourceTypeKey;
					this.touchStartedOnEmptyCanvas = false;

					this.touchLongPressTimer = window.setTimeout(() => {
						this.touchLongPressTimer = null;
						if (this.touchMode !== "pending" || !this.deck || !this.deck.cards[cardId]) {
							return;
						}
						this.touchDidLongPress = true;
						this.touchMode = "card-drag";
						this.hideHoverPreview();
						this.hideHoverCell();
						this.hideCellPencil();

						let dragIds: string[];
						if (this.selectedCardIds.has(cardId) && this.selectedCardIds.size > 1) {
							dragIds = getOrderedCards(this.deck)
								.filter((candidate) => this.selectedCardIds.has(candidate.id))
								.map((candidate) => candidate.id);
						} else {
							this.selectedCardIds = new Set([cardId]);
							this.worldEl
								?.querySelectorAll<HTMLElement>(".deck-card[data-card-id]")
								.forEach((el) => {
									el.toggleClass("is-selected", el.dataset.cardId === cardId);
								});
							dragIds = [cardId];
						}

						this.dragPayload = {
							cardIds: dragIds,
							anchorCardId: cardId,
							sourceTypeKey
						};
						const dragSet = new Set(dragIds);
						this.worldEl
							?.querySelectorAll<HTMLElement>(".deck-card[data-card-id]")
							.forEach((el) => {
								if (el.dataset.cardId && dragSet.has(el.dataset.cardId)) {
									el.addClass("is-dragging");
								}
							});

						this.showTouchDragGhost(
							this.touchLastClientX,
							this.touchLastClientY,
							this.deck.cards[cardId].title.trim() || "Card",
							dragIds.length
						);
						navigator.vibrate?.(15);
						this.updateTouchDropHighlight(
							this.touchLastClientX,
							this.touchLastClientY,
							this.deck
						);
					}, TOUCH_LONG_PRESS_MS);
					return;
				}

				this.touchTargetCardId = null;
				this.touchTargetSourceTypeKey = null;
				this.touchStartedOnEmptyCanvas = true;

				this.touchLongPressTimer = window.setTimeout(() => {
					this.touchLongPressTimer = null;
					if (this.touchMode !== "pending") {
						return;
					}
					this.touchDidLongPress = true;
					this.touchMode = "none";
					navigator.vibrate?.(15);
					this.openEmptyCellContextMenuAt(this.touchLastClientX, this.touchLastClientY);
				}, TOUCH_LONG_PRESS_MS);
			},
			{ passive: false }
		);

		viewportEl.addEventListener(
			"touchmove",
			(event: TouchEvent) => {
				if (this.touchPassThroughToHost) {
					return;
				}
				event.stopPropagation();

				if (this.touchMode === "pinch" && event.touches.length === 2) {
					event.preventDefault();
					const t0 = event.touches[0];
					const t1 = event.touches[1];
					const currentDist = getTouchDistance(t0, t1);
					if (currentDist < 1) {
						return;
					}
					const rect = viewportEl.getBoundingClientRect();
					const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
					const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
					const next = computePinchCamera(
						this.touchPinchStartDist,
						currentDist,
						this.touchPinchStartZoom,
						this.touchPinchWorldX,
						this.touchPinchWorldY,
						midX,
						midY,
						MIN_ZOOM,
						MAX_ZOOM
					);
					this.zoom = next.zoom;
					this.panX = next.panX;
					this.panY = next.panY;
					this.updateCameraDom();
					return;
				}

				if (event.touches.length !== 1) {
					return;
				}

				const touch = event.touches[0];
				this.touchLastClientX = touch.clientX;
				this.touchLastClientY = touch.clientY;

				if (this.touchMode === "pending") {
					const dist = Math.hypot(
						touch.clientX - this.touchStartClientX,
						touch.clientY - this.touchStartClientY
					);
					if (dist > TOUCH_DRAG_THRESHOLD) {
						this.clearTouchLongPressTimer();
						this.touchMode = "pan";
						this.viewportEl?.addClass("is-panning");
						this.hideHoverCell();
						this.hideCellPencil();
					}
				}

				if (this.touchMode === "pan") {
					event.preventDefault();
					this.panX = this.touchPanOriginX + (touch.clientX - this.touchStartClientX);
					this.panY = this.touchPanOriginY + (touch.clientY - this.touchStartClientY);
					this.updateCameraDom();
					return;
				}

				if (this.touchMode === "card-drag") {
					event.preventDefault();
					if (this.touchDragGhostEl) {
						this.touchDragGhostEl.style.left = `${touch.clientX}px`;
						this.touchDragGhostEl.style.top = `${touch.clientY}px`;
					}
					this.updateTouchDropHighlight(touch.clientX, touch.clientY, deck);
				}
			},
			{ passive: false }
		);

		const handleTouchEnd = (event: TouchEvent): void => {
			if (this.touchPassThroughToHost) {
				if (event.touches.length === 0) {
					this.touchPassThroughToHost = false;
				}
				return;
			}
			event.stopPropagation();

			this.lastTouchEndTime = Date.now();
			this.clearTouchLongPressTimer();

			if (this.touchMode === "pinch") {
				if (event.touches.length === 0) {
					this.touchMode = "none";
				}
				return;
			}

			if (this.touchMode === "pan") {
				event.preventDefault();
				this.viewportEl?.removeClass("is-panning");
				this.touchMode = "none";
				return;
			}

			if (this.touchMode === "card-drag") {
				event.preventDefault();
				const payload = this.dragPayload;
				if (!payload) {
					throw new Error("Touch card drag ended without an active drag payload");
				}
				const targetCardId = this.touchTargetCardId;
				const dropX = this.touchLastClientX;
				const dropY = this.touchLastClientY;
				const movedDist = Math.hypot(
					dropX - this.touchStartClientX,
					dropY - this.touchStartClientY
				);
				this.cleanupTouchDragVisuals();
				this.dragPayload = null;
				this.touchMode = "none";
				this.touchTargetCardId = null;
				this.touchTargetSourceTypeKey = null;

				if (event.type === "touchcancel") {
					return;
				}

				if (movedDist <= TOUCH_DRAG_THRESHOLD && targetCardId && deck.cards[targetCardId]) {
					this.openCardContextMenuAt(dropX, dropY, deck.cards[targetCardId]);
					return;
				}

				const elements = document.elementsFromPoint(dropX, dropY);
				if (
					elements.some(
						(el) => el.closest(".deck-floating-controls") || el.closest(".deck-popover")
					)
				) {
					return;
				}

				if (deck.view.groupBy === "layout") {
					const stackEl = elements.find((el) =>
						el.matches(".deck-stack[data-row][data-col]")
					) as HTMLElement | undefined;
					if (stackEl) {
						const row = Number(stackEl.dataset.row);
						const col = Number(stackEl.dataset.col);
						const rect = stackEl.getBoundingClientRect();
						const localY = (dropY - rect.top) / this.zoom;
						const stackStep = this.getStackStep();
						const count = getCardsInCell(deck, row, col).length;
						const insertIndex = Math.max(
							0,
							Math.min(count, Math.floor(localY / stackStep) + 1)
						);
						moveCardsRelative(
							deck,
							payload.cardIds,
							payload.anchorCardId,
							row,
							col,
							insertIndex
						);
					} else {
						const cell = this.screenToCell(dropX, dropY);
						moveCardsRelative(deck, payload.cardIds, payload.anchorCardId, cell.row, cell.col);
					}
					this.selectedCardIds = new Set(payload.cardIds);
					this.commitChanges();
					return;
				}

				const typeColEl = elements.find((el) =>
					el.matches(".deck-type-column[data-type-key]")
				) as HTMLElement | undefined;
				if (!typeColEl || !typeColEl.dataset.typeKey) {
					return;
				}
				const targetLane = buildTypeGroupLanes(deck).find(
					(lane) => lane.key === typeColEl.dataset.typeKey
				);
				if (!targetLane) {
					return;
				}
				for (const cardId of payload.cardIds) {
					reassignCardTypeForGroupDrop(
						deck,
						cardId,
						payload.sourceTypeKey,
						targetLane.isUntyped ? null : targetLane.key,
						targetLane.isUntyped ? null : targetLane.label
					);
				}
				this.commitChanges();
				return;
			}

			if (this.touchMode === "pending") {
				const wasLongPress = this.touchDidLongPress;
				const wasEmptyCanvas = this.touchStartedOnEmptyCanvas;
				const hadActiveUi = this.touchEditActiveOnStart;
				const tapX = this.touchLastClientX;
				const tapY = this.touchLastClientY;
				this.touchMode = "none";
				this.touchDidLongPress = false;
				this.touchStartedOnEmptyCanvas = false;
				this.touchTargetCardId = null;
				this.touchTargetSourceTypeKey = null;

				if (wasLongPress) {
					event.preventDefault();
					return;
				}

				if (event.type === "touchend" && wasEmptyCanvas) {
					event.preventDefault();
					if (hadActiveUi) {
						this.activePopover = null;
						this.selectedCardIds.clear();
						this.editingTarget = null;
						this.editingCellTitle = null;
						this.render();
						return;
					}
					if (deck.view.groupBy === "layout") {
						const cell = this.screenToCell(tapX, tapY);
						this.createEmptyCardAtCell(cell.row, cell.col);
					}
				}
			}
		};

		viewportEl.addEventListener("touchend", handleTouchEnd, { passive: false });
		viewportEl.addEventListener("touchcancel", handleTouchEnd, { passive: false });
	}

	private disconnectResizeObserver(): void {
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
	}

	private isInputFocused(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) {
			return false;
		}
		return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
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

	private requireRowMetrics(): RowLayoutMetrics {
		if (!this.rowMetrics) {
			throw new Error("Row layout metrics are not initialized");
		}
		return this.rowMetrics;
	}

	private getBaseCellHeight(): number {
		return this.requireDeck().view.compact ? BASE_CELL_H_COMPACT : BASE_CELL_H_FULL;
	}

	private getCellPadY(): number {
		return this.requireDeck().view.compact ? CELL_PAD_Y_COMPACT : CELL_PAD_Y_FULL;
	}

	private getCardHeight(): number {
		return this.requireDeck().view.compact ? CARD_COMPACT_HEIGHT : CARD_HEIGHT;
	}

	private getStackStep(): number {
		return this.requireDeck().view.compact ? STACK_STEP_COMPACT : STACK_STEP_FULL;
	}

	private isEditingTitleAt(row: number, col: number): boolean {
		return (
			this.editingCellTitle !== null &&
			this.editingCellTitle.row === row &&
			this.editingCellTitle.col === col
		);
	}

	private hasCellTitleOrEditing(deck: DeckData, row: number, col: number): boolean {
		return getCellTitle(deck, row, col).length > 0 || this.isEditingTitleAt(row, col);
	}

	private screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
		if (!this.viewportEl) {
			throw new Error("Canvas viewport is not mounted");
		}
		const rect = this.viewportEl.getBoundingClientRect();
		return {
			x: (clientX - rect.left - this.panX) / this.zoom,
			y: (clientY - rect.top - this.panY) / this.zoom
		};
	}

	private screenToCell(clientX: number, clientY: number): CellCoord {
		const world = this.screenToWorld(clientX, clientY);
		return {
			row: this.requireRowMetrics().worldYToRow(world.y),
			col: Math.floor(world.x / CELL_W)
		};
	}

	private updateCameraDom(): void {
		if (!this.viewportEl || !this.worldEl || !this.deck) {
			return;
		}
		this.rowLinesLayerEl?.style.setProperty("--deck-grid-col-step", `${CELL_W * this.zoom}px`);
		this.rowLinesLayerEl?.style.setProperty(
			"--deck-grid-offset-x",
			`${this.panX - GRID_CROSS_HALF}px`
		);
		this.worldEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
		this.renderRowLines();
		this.syncVisibleCanvas();
	}

	private unloadImagesInContainer(container: HTMLElement): void {
		container.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
			img.removeAttribute("src");
		});
	}

	private unmountElementWithImages(el: HTMLElement): void {
		this.unloadImagesInContainer(el);
		el.remove();
	}

	private clearRenderedCanvasCaches(): void {
		this.renderedLayoutCells.clear();
		this.renderedTypeColumns.clear();
		this.cachedLayoutGroups = [];
		this.cachedTypeLanes = [];
	}

	private isCardForceKept(cardId: string): boolean {
		return (
			this.editingTarget?.cardId === cardId ||
			(this.dragPayload !== null && this.dragPayload.cardIds.includes(cardId))
		);
	}

	private isCellForceKept(group: CellGroup): boolean {
		return (
			this.isEditingTitleAt(group.row, group.col) ||
			group.cards.some((card) => this.isCardForceKept(card.id))
		);
	}

	private getViewportCullRects(): { mountRect: WorldRect; unmountRect: WorldRect } {
		if (!this.viewportEl) {
			throw new Error("Canvas viewport is not mounted");
		}
		const viewportWidth =
			this.viewportEl.clientWidth > 0 ? this.viewportEl.clientWidth : window.innerWidth;
		const viewportHeight =
			this.viewportEl.clientHeight > 0 ? this.viewportEl.clientHeight : window.innerHeight;
		return {
			mountRect: computeViewportWorldRect(
				this.panX,
				this.panY,
				this.zoom,
				viewportWidth,
				viewportHeight,
				CULL_MOUNT_OVERSCAN_PX
			),
			unmountRect: computeViewportWorldRect(
				this.panX,
				this.panY,
				this.zoom,
				viewportWidth,
				viewportHeight,
				CULL_UNMOUNT_OVERSCAN_PX
			)
		};
	}

	private syncVisibleCanvas(): void {
		if (!this.worldEl || !this.deck || !this.file || !this.viewportEl) {
			return;
		}
		const { mountRect, unmountRect } = this.getViewportCullRects();
		if (this.deck.view.groupBy === "layout") {
			this.syncVisibleLayoutGroups(this.worldEl, this.deck, this.file, mountRect, unmountRect);
		} else {
			this.syncVisibleTypeLanes(this.worldEl, this.deck, this.file, mountRect, unmountRect);
		}
	}

	private renderRowLines(): void {
		if (!this.rowLinesLayerEl || !this.viewportEl || !this.deck || !this.rowMetrics) {
			return;
		}
		this.rowLinesLayerEl.empty();

		const viewportHeight =
			this.viewportEl.clientHeight > 0 ? this.viewportEl.clientHeight : window.innerHeight;
		const worldTop = -this.panY / this.zoom;
		const worldBottom = (viewportHeight - this.panY) / this.zoom;

		if (this.deck.view.groupBy === "layout") {
			const { startRow, endRow } = this.rowMetrics.getVisibleRowRange(worldTop, worldBottom);
			for (let r = startRow; r <= endRow + 1; r += 1) {
				const screenY = this.panY + this.rowMetrics.getRowTop(r) * this.zoom;
				const line = this.rowLinesLayerEl.createDiv({ cls: "deck-grid-row-line" });
				line.style.top = `${screenY - GRID_CROSS_HALF}px`;
			}
			return;
		}

		const baseCellH = this.getBaseCellHeight();
		const startRow = Math.floor(worldTop / baseCellH);
		const endRow = Math.floor(worldBottom / baseCellH);
		for (let r = startRow; r <= endRow + 1; r += 1) {
			const screenY = this.panY + r * baseCellH * this.zoom;
			const line = this.rowLinesLayerEl.createDiv({ cls: "deck-grid-row-line" });
			line.style.top = `${screenY - GRID_CROSS_HALF}px`;
		}
	}

	private positionHoverCell(row: number, col: number, isDropPreview: boolean): void {
		if (!this.hoverCellEl || !this.deck || !this.rowMetrics) {
			return;
		}
		const padY = this.getCellPadY();
		const cardH = this.getCardHeight();
		const titleOffset = this.hasCellTitleOrEditing(this.deck, row, col) ? CELL_TITLE_OFFSET : 0;
		this.hoverCellEl.style.left = `${col * CELL_W + CELL_PAD_X}px`;
		this.hoverCellEl.style.top = `${this.rowMetrics.getRowTop(row) + padY + titleOffset}px`;
		this.hoverCellEl.style.width = `${CARD_WIDTH}px`;
		this.hoverCellEl.style.height = `${cardH}px`;
		this.hoverCellEl.toggleClass("is-drop-preview", isDropPreview);
		this.hoverCellEl.addClass("is-visible");
	}

	private hideHoverCell(): void {
		if (!this.hoverCellEl) {
			return;
		}
		this.hoverCellEl.removeClass("is-visible");
		this.hoverCellEl.removeClass("is-drop-preview");
	}

	private positionCellPencil(row: number, col: number): void {
		if (!this.cellPencilBtnEl || !this.rowMetrics) {
			return;
		}
		this.hoveredCellCoord = { row, col };
		this.cellPencilBtnEl.style.left = `${(col + 1) * CELL_W - 28}px`;
		this.cellPencilBtnEl.style.top = `${this.rowMetrics.getRowTop(row) + 6}px`;
		this.cellPencilBtnEl.addClass("is-visible");
	}

	private hideCellPencil(): void {
		this.hoveredCellCoord = null;
		if (!this.cellPencilBtnEl) {
			return;
		}
		this.cellPencilBtnEl.removeClass("is-visible");
	}

	private updateSelectionBox(clientX: number, clientY: number): void {
		if (!this.viewportEl || !this.selectionBoxEl || !this.worldEl) {
			return;
		}
		const viewportRect = this.viewportEl.getBoundingClientRect();
		const left = Math.min(this.boxStartClientX, clientX);
		const right = Math.max(this.boxStartClientX, clientX);
		const top = Math.min(this.boxStartClientY, clientY);
		const bottom = Math.max(this.boxStartClientY, clientY);

		this.selectionBoxEl.style.left = `${left - viewportRect.left}px`;
		this.selectionBoxEl.style.top = `${top - viewportRect.top}px`;
		this.selectionBoxEl.style.width = `${right - left}px`;
		this.selectionBoxEl.style.height = `${bottom - top}px`;
		this.selectionBoxEl.addClass("is-visible");

		const nextSelection = this.boxAdditive ? new Set(this.boxBaseSelection) : new Set<string>();
		const cardEls = this.worldEl.querySelectorAll<HTMLElement>(".deck-card[data-card-id]");
		cardEls.forEach((cardEl) => {
			const cardId = cardEl.dataset.cardId;
			if (!cardId) {
				return;
			}
			const cardRect = cardEl.getBoundingClientRect();
			const intersects =
				cardRect.left < right &&
				cardRect.right > left &&
				cardRect.top < bottom &&
				cardRect.bottom > top;
			if (intersects) {
				nextSelection.add(cardId);
			}
			cardEl.toggleClass("is-selected", nextSelection.has(cardId));
		});

		this.selectedCardIds = nextSelection;
	}

	private commitChanges(): void {
		if (this.deck) {
			this.history.record(serializeDeck(this.deck));
		}
		this.requestSave();
		this.render();
	}

	private render(): void {
		this.disconnectResizeObserver();
		this.hideHoverPreview();
		this.resetTouchState();
		this.unloadImagesInContainer(this.contentEl);
		this.clearRenderedCanvasCaches();
		this.viewportEl = null;
		this.rowLinesLayerEl = null;
		this.worldEl = null;
		this.hoverCellEl = null;
		this.cellPencilBtnEl = null;
		this.selectionBoxEl = null;
		this.hoveredCellCoord = null;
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

		for (const cardId of Array.from(this.selectedCardIds)) {
			if (!deck.cards[cardId]) {
				this.selectedCardIds.delete(cardId);
			}
		}
		if (this.editingTarget && !deck.cards[this.editingTarget.cardId]) {
			this.editingTarget = null;
		}

		this.rowMetrics = computeRowLayoutMetrics(deck, {
			baseCellHeight: this.getBaseCellHeight(),
			cardHeight: this.getCardHeight(),
			padY: this.getCellPadY(),
			stackStep: this.getStackStep(),
			titleOffset: CELL_TITLE_OFFSET,
			editingTitleCell: this.editingCellTitle
		});

		const viewportEl = this.contentEl.createDiv({
			cls: [
				"deck-canvas-viewport",
				deck.view.compact ? "is-compact" : "",
				this.isSpaceDown ? "is-space-ready" : "",
				this.isPanning && this.didPanMove ? "is-panning" : ""
			]
				.filter(Boolean)
				.join(" ")
		});
		this.viewportEl = viewportEl;

		this.rowLinesLayerEl = viewportEl.createDiv({ cls: "deck-grid-row-lines" });

		const worldEl = viewportEl.createDiv({ cls: "deck-canvas-world" });
		this.worldEl = worldEl;

		this.selectionBoxEl = viewportEl.createDiv({ cls: "deck-selection-box" });

		const hoverCellEl = worldEl.createDiv({ cls: "deck-hover-cell" });
		setIcon(hoverCellEl.createSpan({ cls: "deck-hover-cell-plus" }), "plus");
		this.hoverCellEl = hoverCellEl;

		const pencilBtn = worldEl.createEl("button", {
			cls: "deck-cell-pencil-btn",
			attr: {
				type: "button",
				"aria-label": "Edit cell title",
				title: "Edit cell title"
			}
		});
		setIcon(pencilBtn, "pencil");
		pencilBtn.addEventListener("mousedown", (event) => {
			event.stopPropagation();
		});
		pencilBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			if (!this.hoveredCellCoord) {
				return;
			}
			const { row, col } = this.hoveredCellCoord;
			this.editingTarget = null;
			this.editingCellTitle = { row, col };
			this.hideHoverCell();
			this.hideCellPencil();
			this.render();
		});
		this.cellPencilBtnEl = pencilBtn;

		this.bindViewportInteractions(viewportEl, deck);
		this.renderFloatingControls(viewportEl, deck);

		if (deck.view.groupBy === "layout") {
			this.cachedLayoutGroups = getCellGroups(deck);
			this.cachedTypeLanes = [];
			if (this.editingCellTitle !== null) {
				const editRow = this.editingCellTitle.row;
				const editCol = this.editingCellTitle.col;
				const matchedGroup = this.cachedLayoutGroups.some(
					(group) => group.row === editRow && group.col === editCol
				);
				if (!matchedGroup) {
					this.renderCellTitleSlot(worldEl, deck, editRow, editCol, "");
				}
			}
		} else {
			this.cachedTypeLanes = buildTypeGroupLanes(deck);
			this.cachedLayoutGroups = [];
		}

		this.updateCameraDom();

		this.resizeObserver = new ResizeObserver(() => {
			this.updateCameraDom();
		});
		this.resizeObserver.observe(viewportEl);
	}

	private bindViewportInteractions(viewportEl: HTMLElement, deck: DeckData): void {
		this.bindTouchInteractions(viewportEl, deck);
		viewportEl.addEventListener("mousedown", (event: MouseEvent) => {
			if (Date.now() - this.lastTouchEndTime < 500) {
				return;
			}
			const target = event.target as HTMLElement | null;
			if (!target) {
				return;
			}
			if (
				target.closest(".deck-floating-controls") ||
				target.closest(".deck-popover") ||
				target.closest(".deck-cell-pencil-btn") ||
				target.closest(".deck-cell-title-slot") ||
				target.closest(".deck-cell-title-input")
			) {
				return;
			}

			const insideCard = target.closest(".deck-card") !== null;
			const insideTypeHeader = target.closest(".deck-type-column-header") !== null;

			if (event.button === 1 || (event.button === 0 && this.isSpaceDown)) {
				event.preventDefault();
				this.isPanning = true;
				this.didPanMove = false;
				this.panStartClientX = event.clientX;
				this.panStartClientY = event.clientY;
				this.panOriginX = this.panX;
				this.panOriginY = this.panY;
				return;
			}

			if (event.button === 0 && !insideCard && !insideTypeHeader) {
				this.isBoxSelecting = true;
				this.didBoxDrag = false;
				this.boxStartClientX = event.clientX;
				this.boxStartClientY = event.clientY;
				this.boxAdditive = event.shiftKey || event.ctrlKey || event.metaKey;
				this.boxBaseSelection = new Set(this.selectedCardIds);
				this.editActiveOnPointerDown =
					this.editingTarget !== null ||
					this.editingCellTitle !== null ||
					this.activePopover !== null ||
					this.selectedCardIds.size > 0;
			}
		});

		viewportEl.addEventListener("mousemove", (event: MouseEvent) => {
			if (
				deck.view.groupBy !== "layout" ||
				this.isPanning ||
				this.isBoxSelecting ||
				this.isSpaceDown ||
				this.dragPayload !== null
			) {
				this.hideHoverCell();
				this.hideCellPencil();
				return;
			}

			const target = event.target as HTMLElement | null;
			if (
				!target ||
				target.closest(".deck-floating-controls") ||
				target.closest(".deck-popover")
			) {
				this.hideHoverCell();
				this.hideCellPencil();
				return;
			}

			if (target.closest(".deck-cell-pencil-btn")) {
				this.hideHoverCell();
				return;
			}

			const cell = this.screenToCell(event.clientX, event.clientY);

			if (this.editingCellTitle === null) {
				this.positionCellPencil(cell.row, cell.col);
			} else {
				this.hideCellPencil();
			}

			if (
				target.closest(".deck-card") ||
				target.closest(".deck-stack") ||
				target.closest(".deck-cell-title-label") ||
				target.closest(".deck-cell-title-input")
			) {
				this.hideHoverCell();
				return;
			}

			this.positionHoverCell(cell.row, cell.col, false);
		});

		viewportEl.addEventListener("mouseleave", () => {
			this.hideHoverCell();
			this.hideCellPencil();
		});

		viewportEl.addEventListener(
			"wheel",
			(event: WheelEvent) => {
				const target = event.target as HTMLElement | null;
				if (!event.ctrlKey && !event.metaKey && target) {
					const scrollableDesc = target.closest<HTMLElement>(".deck-tcg-description");
					if (scrollableDesc && scrollableDesc.scrollHeight > scrollableDesc.clientHeight) {
						return;
					}
					const scrollableTypes = target.closest<HTMLElement>(".deck-types-list");
					if (scrollableTypes && scrollableTypes.scrollHeight > scrollableTypes.clientHeight) {
						return;
					}
				}

				event.preventDefault();

				if (event.ctrlKey || event.metaKey) {
					const rect = viewportEl.getBoundingClientRect();
					const cursorX = event.clientX - rect.left;
					const cursorY = event.clientY - rect.top;
					const worldX = (cursorX - this.panX) / this.zoom;
					const worldY = (cursorY - this.panY) / this.zoom;
					const factor = Math.exp(-event.deltaY * 0.0015);
					const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * factor));
					this.zoom = nextZoom;
					this.panX = cursorX - worldX * nextZoom;
					this.panY = cursorY - worldY * nextZoom;
				} else {
					this.panX -= event.deltaX;
					this.panY -= event.deltaY;
				}

				this.updateCameraDom();
			},
			{ passive: false }
		);

		viewportEl.addEventListener("dragover", (event: DragEvent) => {
			if (deck.view.groupBy !== "layout") {
				return;
			}
			const target = event.target as HTMLElement | null;
			if (target?.closest(".deck-floating-controls") || target?.closest(".deck-popover")) {
				return;
			}

			if (this.dragPayload !== null) {
				event.preventDefault();
				const cell = this.screenToCell(event.clientX, event.clientY);
				this.positionHoverCell(cell.row, cell.col, true);
				return;
			}

			if (!event.dataTransfer) {
				return;
			}
			const types = Array.from(event.dataTransfer.types);
			if (types.includes("Files") || types.includes("text/plain")) {
				event.preventDefault();
				const cell = this.screenToCell(event.clientX, event.clientY);
				this.positionHoverCell(cell.row, cell.col, true);
			}
		});

		viewportEl.addEventListener("dragleave", (event: DragEvent) => {
			if (event.relatedTarget instanceof Node && viewportEl.contains(event.relatedTarget)) {
				return;
			}
			this.hideHoverCell();
		});

		viewportEl.addEventListener("drop", (event: DragEvent) => {
			this.hideHoverCell();
			if (deck.view.groupBy !== "layout") {
				return;
			}
			const target = event.target as HTMLElement | null;
			if (target?.closest(".deck-floating-controls") || target?.closest(".deck-popover")) {
				return;
			}

			if (this.dragPayload !== null) {
				event.preventDefault();
				const { cardIds, anchorCardId } = this.dragPayload;
				this.dragPayload = null;
				const cell = this.screenToCell(event.clientX, event.clientY);
				moveCardsRelative(deck, cardIds, anchorCardId, cell.row, cell.col);
				this.selectedCardIds = new Set(cardIds);
				this.commitChanges();
				return;
			}

			if (!event.dataTransfer) {
				return;
			}
			event.preventDefault();
			const cell = this.screenToCell(event.clientX, event.clientY);
			void this.handleImageDropOnEmptyCanvas(cell.row, cell.col, event.dataTransfer);
		});
	}

	private renderFloatingControls(viewportEl: HTMLElement, deck: DeckData): void {
		const controls = viewportEl.createDiv({ cls: "deck-floating-controls" });
		controls.addEventListener("mousedown", (event) => event.stopPropagation());

		const compactBtn = controls.createEl("button", {
			cls: `deck-floating-btn${deck.view.compact ? " is-active" : ""}`,
			attr: {
				type: "button",
				"aria-pressed": String(deck.view.compact),
				title: "Toggle compact card view"
			}
		});
		setIcon(
			compactBtn.createSpan({ cls: "deck-btn-icon" }),
			deck.view.compact ? "rows-3" : "layout-grid"
		);
		compactBtn.createSpan({ text: "Compact" });
		compactBtn.addEventListener("click", () => {
			this.toggleCompactView();
		});

		const viewAnchor = controls.createDiv({ cls: "deck-popover-anchor" });
		const viewBtn = viewAnchor.createEl("button", {
			cls: `deck-floating-btn deck-popover-trigger${this.activePopover === "view" ? " is-active" : ""}`,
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
		const typesAnchor = controls.createDiv({ cls: "deck-popover-anchor" });
		const typesBtn = typesAnchor.createEl("button", {
			cls: `deck-floating-btn deck-popover-trigger${this.activePopover === "types" ? " is-active" : ""}`,
			attr: { type: "button" }
		});
		setIcon(typesBtn.createSpan({ cls: "deck-btn-icon" }), "palette");
		typesBtn.createSpan({ text: "Types" });
		typesBtn.createSpan({ cls: "deck-floating-badge", text: String(typeSummaries.length) });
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
				this.editingTarget = null;
				this.editingCellTitle = null;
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
				this.editingTarget = null;
				this.editingCellTitle = null;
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

	private renderCellTitleSlot(
		worldEl: HTMLElement,
		deck: DeckData,
		row: number,
		col: number,
		title: string
	): HTMLElement {
		const rowMetrics = this.requireRowMetrics();
		const isEditing = this.isEditingTitleAt(row, col);
		const slotEl = worldEl.createDiv({
			cls: "deck-cell-title-slot",
			attr: {
				"data-row": String(row),
				"data-col": String(col)
			}
		});
		slotEl.style.left = `${col * CELL_W + CELL_PAD_X}px`;
		slotEl.style.top = `${rowMetrics.getRowTop(row) + (deck.view.compact ? 6 : 8)}px`;
		slotEl.style.width = `${CARD_WIDTH - 24}px`;

		if (isEditing) {
			const input = slotEl.createEl("input", {
				cls: "deck-cell-title-input",
				attr: {
					type: "text",
					placeholder: "Cell title"
				}
			});
			input.value = title;

			let finished = false;
			const commit = (): void => {
				if (finished) {
					return;
				}
				finished = true;
				setCellTitle(deck, row, col, input.value);
				this.editingCellTitle = null;
				this.commitChanges();
			};
			const cancel = (): void => {
				if (finished) {
					return;
				}
				finished = true;
				this.editingCellTitle = null;
				this.render();
			};

			input.addEventListener("mousedown", (event) => event.stopPropagation());
			input.addEventListener("click", (event) => event.stopPropagation());
			input.addEventListener("keydown", (event) => {
				event.stopPropagation();
				if (event.key === "Enter") {
					event.preventDefault();
					commit();
				} else if (event.key === "Escape") {
					event.preventDefault();
					cancel();
				}
			});
			input.addEventListener("blur", () => {
				commit();
			});

			window.setTimeout(() => {
				input.focus();
				const len = input.value.length;
				input.setSelectionRange(len, len);
			}, 0);
			return slotEl;
		}

		const labelEl = slotEl.createDiv({
			cls: "deck-cell-title-label",
			text: title
		});
		labelEl.addEventListener("mousedown", (event) => event.stopPropagation());
		labelEl.addEventListener("click", (event) => {
			event.stopPropagation();
			this.editingTarget = null;
			this.editingCellTitle = { row, col };
			this.hideHoverCell();
			this.hideCellPencil();
			this.render();
		});
		return slotEl;
	}

	private syncVisibleLayoutGroups(
		worldEl: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		mountRect: WorldRect,
		unmountRect: WorldRect
	): void {
		const rowMetrics = this.requireRowMetrics();
		const padY = this.getCellPadY();
		const cardH = this.getCardHeight();
		const stackStep = this.getStackStep();

		for (const group of this.cachedLayoutGroups) {
			const cellLeft = group.col * CELL_W + CELL_PAD_X;
			const cellRight = cellLeft + CARD_WIDTH;
			const rowTop = rowMetrics.getRowTop(group.row);
			const cellRect: WorldRect = {
				left: cellLeft,
				right: cellRight,
				top: rowTop,
				bottom: rowTop + rowMetrics.getRowHeight(group.row)
			};

			const existing = this.renderedLayoutCells.get(group.key);
			const keepCell = shouldKeepMounted(
				cellRect,
				mountRect,
				unmountRect,
				existing !== undefined,
				this.isCellForceKept(group)
			);

			if (!keepCell) {
				if (existing) {
					if (existing.titleSlotEl) {
						this.unmountElementWithImages(existing.titleSlotEl);
					}
					if (existing.stackEl) {
						this.unmountElementWithImages(existing.stackEl);
					}
					this.renderedLayoutCells.delete(group.key);
				}
				continue;
			}

			const hasTitle = group.title.length > 0 || this.isEditingTitleAt(group.row, group.col);
			const stackTop = rowTop + padY + (hasTitle ? CELL_TITLE_OFFSET : 0);

			let entry = existing;
			if (!entry) {
				const titleSlotEl = hasTitle
					? this.renderCellTitleSlot(worldEl, deck, group.row, group.col, group.title)
					: null;

				let stackEl: HTMLElement | null = null;
				if (group.cards.length > 0) {
					stackEl = worldEl.createDiv({
						cls: "deck-stack",
						attr: {
							"data-row": String(group.row),
							"data-col": String(group.col)
						}
					});
					stackEl.style.left = `${cellLeft}px`;
					stackEl.style.top = `${stackTop}px`;
					stackEl.style.width = `${CARD_WIDTH}px`;
					stackEl.style.height = `${cardH + (group.cards.length - 1) * stackStep}px`;
					this.bindStackDropTarget(stackEl, deck, group, stackStep);
				}

				entry = {
					titleSlotEl,
					stackEl,
					cards: new Map()
				};
				this.renderedLayoutCells.set(group.key, entry);
			}

			if (!entry.stackEl) {
				continue;
			}

			const stackEl = entry.stackEl;
			const dragSet = this.dragPayload ? new Set(this.dragPayload.cardIds) : null;
			for (let index = 0; index < group.cards.length; index += 1) {
				const card = group.cards[index];
				const cardTop = stackTop + index * stackStep;
				const cardRect: WorldRect = {
					left: cellLeft,
					right: cellRight,
					top: cardTop,
					bottom: cardTop + cardH
				};
				const isMounted = entry.cards.has(card.id);
				const keepCard = shouldKeepMounted(
					cardRect,
					mountRect,
					unmountRect,
					isMounted,
					this.isCardForceKept(card.id)
				);

				if (keepCard && !isMounted) {
					const cardEl = this.renderBoardCard(stackEl, deck, deckFile, card, null);
					cardEl.style.top = `${index * stackStep}px`;
					cardEl.style.zIndex = String(index + 1);
					if (dragSet?.has(card.id)) {
						cardEl.addClass("is-dragging");
					}
					entry.cards.set(card.id, cardEl);
				} else if (!keepCard && isMounted) {
					const mountedEl = entry.cards.get(card.id) as HTMLElement;
					this.unmountElementWithImages(mountedEl);
					entry.cards.delete(card.id);
				}
			}
		}
	}

	private bindStackDropTarget(
		stackEl: HTMLElement,
		deck: DeckData,
		group: CellGroup,
		stackStep: number
	): void {
		stackEl.addEventListener("dragover", (event: DragEvent) => {
			if (this.dragPayload === null) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			this.hideHoverCell();
			stackEl.addClass("is-stack-drop-target");
		});

		stackEl.addEventListener("dragleave", (event: DragEvent) => {
			if (event.relatedTarget instanceof Node && stackEl.contains(event.relatedTarget)) {
				return;
			}
			stackEl.removeClass("is-stack-drop-target");
		});

		stackEl.addEventListener("drop", (event: DragEvent) => {
			if (this.dragPayload === null) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			stackEl.removeClass("is-stack-drop-target");
			this.hideHoverCell();

			const { cardIds, anchorCardId } = this.dragPayload;
			this.dragPayload = null;
			const rect = stackEl.getBoundingClientRect();
			const localY = (event.clientY - rect.top) / this.zoom;
			const insertIndex = Math.max(0, Math.min(group.cards.length, Math.floor(localY / stackStep) + 1));

			moveCardsRelative(deck, cardIds, anchorCardId, group.row, group.col, insertIndex);
			this.selectedCardIds = new Set(cardIds);
			this.commitChanges();
		});
	}

	private syncVisibleTypeLanes(
		worldEl: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		mountRect: WorldRect,
		unmountRect: WorldRect
	): void {
		const padY = this.getCellPadY();
		const cardH = this.getCardHeight();
		const stackStep = this.getStackStep();
		const dragSet = this.dragPayload ? new Set(this.dragPayload.cardIds) : null;

		for (let colIndex = 0; colIndex < this.cachedTypeLanes.length; colIndex += 1) {
			const groupLane = this.cachedTypeLanes[colIndex];
			const colLeft = colIndex * CELL_W + CELL_PAD_X;
			const colRight = colLeft + CARD_WIDTH;
			const stackHeight =
				groupLane.cardIds.length > 0
					? cardH + (groupLane.cardIds.length - 1) * stackStep
					: cardH;
			const colRect: WorldRect = {
				left: colLeft,
				right: colRight,
				top: padY,
				bottom: padY + TYPE_HEADER_HEIGHT + stackHeight
			};
			const existing = this.renderedTypeColumns.get(groupLane.key);
			const colForceKeep = groupLane.cardIds.some((id) => this.isCardForceKept(id));
			const keepCol = shouldKeepMounted(
				colRect,
				mountRect,
				unmountRect,
				existing !== undefined,
				colForceKeep
			);

			if (!keepCol) {
				if (existing) {
					this.unmountElementWithImages(existing.colEl);
					this.renderedTypeColumns.delete(groupLane.key);
				}
				continue;
			}

			let entry = existing;
			if (!entry) {
				entry = this.createTypeGroupColumnShell(worldEl, deck, groupLane, colIndex, padY, stackHeight);
				this.renderedTypeColumns.set(groupLane.key, entry);
			}

			for (let index = 0; index < groupLane.cardIds.length; index += 1) {
				const cardId = groupLane.cardIds[index];
				const cardTop = padY + TYPE_HEADER_HEIGHT + index * stackStep;
				const cardRect: WorldRect = {
					left: colLeft,
					right: colRight,
					top: cardTop,
					bottom: cardTop + cardH
				};
				const isMounted = entry.cards.has(cardId);
				const keepCard = shouldKeepMounted(
					cardRect,
					mountRect,
					unmountRect,
					isMounted,
					this.isCardForceKept(cardId)
				);

				if (keepCard && !isMounted) {
					const card = findCard(deck, cardId);
					const cardEl = this.renderBoardCard(entry.stackEl, deck, deckFile, card, groupLane.key);
					cardEl.style.top = `${index * stackStep}px`;
					cardEl.style.zIndex = String(index + 1);
					if (dragSet?.has(cardId)) {
						cardEl.addClass("is-dragging");
					}
					entry.cards.set(cardId, cardEl);
				} else if (!keepCard && isMounted) {
					const mountedEl = entry.cards.get(cardId) as HTMLElement;
					this.unmountElementWithImages(mountedEl);
					entry.cards.delete(cardId);
				}
			}
		}
	}

	private createTypeGroupColumnShell(
		worldEl: HTMLElement,
		deck: DeckData,
		groupLane: TypeGroupLane,
		colIndex: number,
		padY: number,
		stackHeight: number
	): RenderedTypeColumn {
		const colEl = worldEl.createDiv({
			cls: "deck-type-column",
			attr: { "data-type-key": groupLane.key }
		});
		colEl.style.left = `${colIndex * CELL_W + CELL_PAD_X}px`;
		colEl.style.top = `${padY}px`;
		colEl.style.width = `${CARD_WIDTH}px`;

		const header = colEl.createDiv({ cls: "deck-type-column-header" });
		const dot = header.createSpan({ cls: "deck-type-dot" });
		if (groupLane.color !== null) {
			dot.addClass("is-colored");
			dot.style.setProperty("--deck-swatch-rgb", resolveCanvasColorRgb(groupLane.color));
		}

		header.createSpan({ cls: "deck-type-column-title", text: groupLane.label });
		header.createSpan({ cls: "deck-count-pill", text: String(groupLane.cardIds.length) });

		const addBtn = header.createEl("button", {
			cls: "deck-icon-btn",
			attr: { type: "button", title: `New ${groupLane.label} card` }
		});
		setIcon(addBtn, "plus");
		addBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			this.createEmptyCardAtCell(0, colIndex, groupLane.isUntyped ? "" : groupLane.label);
		});

		const stackEl = colEl.createDiv({ cls: "deck-type-stack" });
		stackEl.style.width = `${CARD_WIDTH}px`;
		stackEl.style.height = `${stackHeight}px`;
		colEl.style.height = `${TYPE_HEADER_HEIGHT + stackHeight}px`;

		colEl.addEventListener("dragover", (event: DragEvent) => {
			if (this.dragPayload === null) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			colEl.addClass("is-type-col-drop-target");
		});

		colEl.addEventListener("dragleave", (event: DragEvent) => {
			if (event.relatedTarget instanceof Node && colEl.contains(event.relatedTarget)) {
				return;
			}
			colEl.removeClass("is-type-col-drop-target");
		});

		colEl.addEventListener("drop", (event: DragEvent) => {
			colEl.removeClass("is-type-col-drop-target");
			if (this.dragPayload === null) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			const payload = this.dragPayload;
			this.dragPayload = null;
			for (const cardId of payload.cardIds) {
				reassignCardTypeForGroupDrop(
					deck,
					cardId,
					payload.sourceTypeKey,
					groupLane.isUntyped ? null : groupLane.key,
					groupLane.isUntyped ? null : groupLane.label
				);
			}
			this.commitChanges();
		});

		return {
			colEl,
			stackEl,
			cards: new Map()
		};
	}

	private renderBoardCard(
		container: HTMLElement,
		deck: DeckData,
		deckFile: TFile,
		card: DeckCard,
		sourceTypeKey: string | null
	): HTMLElement {
		const editingField =
			this.editingTarget !== null && this.editingTarget.cardId === card.id
				? this.editingTarget.field
				: null;

		const cardEl = renderDeckCard(container, {
			app: this.app,
			deckFile,
			card,
			typeColors: deck.typeColors,
			compact: deck.view.compact,
			isSelected: this.selectedCardIds.has(card.id),
			editingField,
			isInternalDragActive: () => this.dragPayload !== null,
			onSelect: (cardId, additive) => {
				if (additive) {
					if (this.selectedCardIds.has(cardId)) {
						this.selectedCardIds.delete(cardId);
					} else {
						this.selectedCardIds.add(cardId);
					}
					this.editingTarget = null;
					this.render();
					return;
				}
				if (
					this.selectedCardIds.size !== 1 ||
					!this.selectedCardIds.has(cardId) ||
					this.editingTarget !== null
				) {
					this.selectedCardIds = new Set([cardId]);
					this.editingTarget = null;
					this.render();
				}
			},
			onStartEdit: (cardId, field) => {
				this.hideHoverPreview();
				this.selectedCardIds = new Set([cardId]);
				this.editingCellTitle = null;
				this.editingTarget = { cardId, field };
				this.render();
			},
			onCommitEdit: (cardId, patch, nextField) => {
				updateCard(deck, cardId, patch);
				this.selectedCardIds = new Set([cardId]);
				this.editingTarget = nextField ? { cardId, field: nextField } : null;
				this.commitChanges();
			},
			onCancelEdit: () => {
				this.editingTarget = null;
				this.render();
			},
			onUpdateImagePosition: (cardId, posX, posY) => {
				updateCard(deck, cardId, { imagePosX: posX, imagePosY: posY });
				this.history.record(serializeDeck(deck));
				this.requestSave();
			},
			onClearImage: (cardId) => {
				updateCard(deck, cardId, { image: "", imagePosX: 50, imagePosY: 50 });
				if (this.editingTarget?.cardId === cardId && this.editingTarget.field === "image") {
					this.editingTarget = null;
				}
				this.commitChanges();
			},
			onAddToGroup: (cardId) => {
				const sourceCard = findCard(deck, cardId);
				const created = createCardInCell(deck, sourceCard.row, sourceCard.col);
				this.selectedCardIds = new Set([created.id]);
				this.editingCellTitle = null;
				this.editingTarget = { cardId: created.id, field: "title" };
				this.commitChanges();
			},
			onDuplicate: (cardId) => {
				const copy = duplicateCard(deck, cardId);
				this.selectedCardIds = new Set([copy.id]);
				this.editingTarget = null;
				this.commitChanges();
			},
			onDelete: (cardId) => {
				deleteCard(deck, cardId);
				this.selectedCardIds.delete(cardId);
				if (this.editingTarget?.cardId === cardId) {
					this.editingTarget = null;
				}
				this.commitChanges();
			},
			onImageDrop: (targetCard, dataTransfer) => {
				void this.handleDirectImageDropOnCard(targetCard, dataTransfer);
			}
		});

		cardEl.setAttr("draggable", editingField === null ? "true" : "false");

		cardEl.addEventListener("contextmenu", (event: MouseEvent) => {
			if (Date.now() - this.lastTouchEndTime < 500 || this.touchMode !== "none") {
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			if (this.editingTarget?.cardId === card.id) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			this.openCardContextMenuAt(event.clientX, event.clientY, card, event);
		});

		cardEl.addEventListener("dragstart", (event: DragEvent) => {
			if (this.editingTarget?.cardId === card.id || this.isSpaceDown) {
				event.preventDefault();
				return;
			}
			event.stopPropagation();
			this.hideHoverPreview();
			this.hideHoverCell();
			this.hideCellPencil();

			let dragIds: string[];
			if (this.selectedCardIds.has(card.id) && this.selectedCardIds.size > 1) {
				dragIds = getOrderedCards(deck)
					.filter((candidate) => this.selectedCardIds.has(candidate.id))
					.map((candidate) => candidate.id);
			} else {
				this.selectedCardIds = new Set([card.id]);
				dragIds = [card.id];
			}

			this.dragPayload = { cardIds: dragIds, anchorCardId: card.id, sourceTypeKey };
			const dragSet = new Set(dragIds);
			this.worldEl?.querySelectorAll<HTMLElement>(".deck-card[data-card-id]").forEach((el) => {
				if (el.dataset.cardId && dragSet.has(el.dataset.cardId)) {
					el.addClass("is-dragging");
				}
			});
			event.dataTransfer?.setData("text/plain", dragIds.join(","));
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
			}
		});

		cardEl.addEventListener("dragend", () => {
			this.dragPayload = null;
			this.hideHoverCell();
			this.clearDropHighlights();
			this.contentEl.querySelectorAll(".deck-card.is-dragging").forEach((el) => {
				el.removeClass("is-dragging");
			});
		});

		if (deck.view.compact && editingField === null) {
			cardEl.addEventListener("mouseenter", () => {
				if (
					this.dragPayload === null &&
					this.editingTarget === null &&
					!this.isPanning &&
					!this.isBoxSelecting
				) {
					this.showHoverPreview(cardEl, card, deck, deckFile);
				}
			});
			cardEl.addEventListener("mouseleave", () => {
				this.hideHoverPreview();
			});
		}

		return cardEl;
	}

	private clearDropHighlights(): void {
		this.contentEl
			.querySelectorAll(".is-stack-drop-target, .is-type-col-drop-target, .is-image-drop-target")
			.forEach((el) => {
				el.removeClass("is-stack-drop-target");
				el.removeClass("is-type-col-drop-target");
				el.removeClass("is-image-drop-target");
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
			isSelected: false,
			editingField: null,
			interactive: false
		});

		const anchorRect = anchorEl.getBoundingClientRect();
		const previewWidth = CARD_WIDTH;
		const previewHeight = CARD_HEIGHT;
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

	private createEmptyCardAtCell(row: number, col: number, initialTypeLine = ""): void {
		const deck = this.requireDeck();
		const card = createCardInCell(deck, row, col, { typeLine: initialTypeLine });
		this.selectedCardIds = new Set([card.id]);
		this.editingCellTitle = null;
		this.editingTarget = { cardId: card.id, field: "title" };
		this.commitChanges();
	}

	private getViewportCenterCell(): CellCoord {
		if (!this.viewportEl) {
			throw new Error("Canvas viewport is not mounted");
		}
		const rect = this.viewportEl.getBoundingClientRect();
		return this.screenToCell(rect.left + rect.width / 2, rect.top + rect.height / 2);
	}

	private async saveDataTransferImage(
		dataTransfer: DataTransfer,
		suggestedBaseName: string
	): Promise<string | null> {
		const deckFile = this.requireFile();

		const externalImage = extractImageFileFromDataTransfer(dataTransfer);
		if (externalImage) {
			return saveImageNextToDeck(
				this.app,
				deckFile,
				externalImage,
				suggestedBaseName || externalImage.name.replace(/\.[^.]+$/, "") || "card-art",
				externalImage.name
			);
		}

		const vaultImage = extractVaultImageFromDataTransfer(this.app, deckFile, dataTransfer);
		if (vaultImage) {
			return copyVaultImageNextToDeck(this.app, deckFile, vaultImage);
		}

		return null;
	}

	private async handleDirectImageDropOnCard(
		card: DeckCard,
		dataTransfer: DataTransfer
	): Promise<void> {
		const deck = this.requireDeck();
		try {
			const savedName = await this.saveDataTransferImage(dataTransfer, card.title.trim());
			if (!savedName) {
				return;
			}
			updateCard(deck, card.id, { image: savedName, imagePosX: 50, imagePosY: 50 });
			this.selectedCardIds = new Set([card.id]);
			this.commitChanges();
		} catch (error) {
			new Notice(`Failed to attach image: ${(error as Error).message}`);
			throw error;
		}
	}

	private async handleImageDropOnEmptyCanvas(
		row: number,
		col: number,
		dataTransfer: DataTransfer
	): Promise<void> {
		const deck = this.requireDeck();
		try {
			const savedName = await this.saveDataTransferImage(dataTransfer, "");
			if (!savedName) {
				return;
			}
			const created = createCardInCell(deck, row, col, { image: savedName });
			this.selectedCardIds = new Set([created.id]);
			this.editingCellTitle = null;
			this.editingTarget = { cardId: created.id, field: "title" };
			this.commitChanges();
		} catch (error) {
			new Notice(`Failed to attach image: ${(error as Error).message}`);
			throw error;
		}
	}

	private async handleClipboardImagePaste(imageFile: File): Promise<void> {
		const deck = this.requireDeck();
		const deckFile = this.requireFile();
		try {
			if (this.selectedCardIds.size === 1) {
				const singleId = Array.from(this.selectedCardIds)[0];
				if (deck.cards[singleId]) {
					const card = deck.cards[singleId];
					const savedName = await saveImageNextToDeck(
						this.app,
						deckFile,
						imageFile,
						card.title.trim() || "card-art",
						imageFile.name
					);
					updateCard(deck, card.id, { image: savedName, imagePosX: 50, imagePosY: 50 });
					this.commitChanges();
					return;
				}
			}

			const cell = this.getViewportCenterCell();
			const savedName = await saveImageNextToDeck(
				this.app,
				deckFile,
				imageFile,
				"card-art",
				imageFile.name
			);
			const created = createCardInCell(deck, cell.row, cell.col, { image: savedName });
			this.selectedCardIds = new Set([created.id]);
			this.editingCellTitle = null;
			this.editingTarget = { cardId: created.id, field: "title" };
			this.commitChanges();
		} catch (error) {
			new Notice(`Failed to paste image: ${(error as Error).message}`);
			throw error;
		}
	}
}

import { App, Notice, setIcon, TFile } from "obsidian";
import { resolveCanvasColorRgb } from "./color-utils";
import { getCardColor, normalizeTypeKey, parseTypeLine } from "./deck-model";
import { resolveDeckImageResourceUrl } from "./image-handler";
import { CanvasColor, CardEditableField, DeckCard, DeckCardPatch } from "./types";

export interface RenderCardOptions {
	app: App;
	deckFile: TFile;
	card: DeckCard;
	typeColors: Record<string, CanvasColor>;
	compact: boolean;
	isSelected: boolean;
	editingField: CardEditableField | null;
	interactive?: boolean;
	onSelect?: (cardId: string, additive: boolean) => void;
	onStartEdit?: (cardId: string, field: CardEditableField) => void;
	onCommitEdit?: (
		cardId: string,
		patch: DeckCardPatch,
		nextField: CardEditableField | null
	) => void;
	onCancelEdit?: () => void;
	onUpdateImagePosition?: (cardId: string, posX: number, posY: number) => void;
	onClearImage?: (cardId: string) => void;
	onAddToGroup?: (cardId: string) => void;
	onDuplicate?: (cardId: string) => void;
	onDelete?: (cardId: string) => void;
	onImageDrop?: (card: DeckCard, dataTransfer: DataTransfer) => void;
	isInternalDragActive?: () => boolean;
}

const FULL_FIELD_ORDER: readonly CardEditableField[] = [
	"title",
	"value",
	"typeLine",
	"description"
];

const COMPACT_FIELD_ORDER: readonly CardEditableField[] = [
	"title",
	"value",
	"typeLine"
];

function getAdjacentField(
	current: CardEditableField,
	direction: 1 | -1,
	compact: boolean
): CardEditableField | null {
	const order = compact ? COMPACT_FIELD_ORDER : FULL_FIELD_ORDER;
	const idx = order.indexOf(current);
	if (idx === -1) {
		return null;
	}
	const nextIdx = idx + direction;
	if (nextIdx < 0 || nextIdx >= order.length) {
		return null;
	}
	return order[nextIdx];
}

function applyCardColorStyle(cardEl: HTMLElement, color: CanvasColor | null): void {
	if (color !== null) {
		cardEl.addClass("has-card-color");
		cardEl.style.setProperty("--deck-card-color", resolveCanvasColorRgb(color));
	} else {
		cardEl.removeClass("has-card-color");
		cardEl.style.removeProperty("--deck-card-color");
	}
}

function resolveCardImageUrl(
	app: App,
	deckFile: TFile,
	imagePath: string
): { url: string | null; missing: boolean } {
	if (imagePath.trim().length === 0) {
		return { url: null, missing: false };
	}
	const url = resolveDeckImageResourceUrl(app, deckFile, imagePath);
	return { url, missing: url === null };
}

function renderCardActions(parent: HTMLElement, card: DeckCard, options: RenderCardOptions): void {
	const actions = parent.createDiv({ cls: "deck-card-actions" });

	if (options.onAddToGroup) {
		const addBtn = actions.createEl("button", {
			cls: "deck-card-action-btn",
			attr: { type: "button", "aria-label": "Add card to group", title: "Add card to group" }
		});
		setIcon(addBtn, "plus");
		addBtn.addEventListener("mousedown", (event) => event.stopPropagation());
		addBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onAddToGroup?.(card.id);
		});
	}

	if (options.onDuplicate) {
		const dupBtn = actions.createEl("button", {
			cls: "deck-card-action-btn",
			attr: { type: "button", "aria-label": "Duplicate card", title: "Duplicate card" }
		});
		setIcon(dupBtn, "copy");
		dupBtn.addEventListener("mousedown", (event) => event.stopPropagation());
		dupBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onDuplicate?.(card.id);
		});
	}

	if (options.onDelete) {
		const delBtn = actions.createEl("button", {
			cls: "deck-card-action-btn is-danger",
			attr: { type: "button", "aria-label": "Delete card", title: "Delete card" }
		});
		setIcon(delBtn, "trash-2");
		delBtn.addEventListener("mousedown", (event) => event.stopPropagation());
		delBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onDelete?.(card.id);
		});
	}
}

function renderTypeLineTokens(
	container: HTMLElement,
	typeLine: string,
	typeColors: Record<string, CanvasColor>
): void {
	const trimmed = typeLine.trim();
	if (trimmed.length === 0) {
		container.createSpan({ cls: "deck-card-empty-hint", text: "Types" });
		return;
	}

	const rawTokens = trimmed.split(/\s+/);
	for (const token of rawTokens) {
		if (/^[-–—]+$/.test(token)) {
			container.createSpan({ cls: "deck-card-type-sep", text: "—" });
			continue;
		}
		const key = normalizeTypeKey(token);
		const color = typeColors[key];
		const tokenEl = container.createSpan({ cls: "deck-card-type-token", text: token });
		if (color !== undefined) {
			tokenEl.addClass("is-colored");
			tokenEl.style.setProperty("--deck-token-color", resolveCanvasColorRgb(color));
		}
	}
}

function focusInputEnd(el: HTMLInputElement | HTMLTextAreaElement): void {
	window.setTimeout(() => {
		el.focus();
		const len = el.value.length;
		el.setSelectionRange(len, len);
	}, 0);
}

function createInlineTextInput(
	parent: HTMLElement,
	cls: string,
	initialValue: string,
	placeholder: string,
	field: CardEditableField,
	cardId: string,
	compact: boolean,
	options: RenderCardOptions,
	buildPatch: (raw: string) => DeckCardPatch | null
): HTMLInputElement {
	const input = parent.createEl("input", {
		cls,
		attr: {
			type: "text",
			placeholder
		}
	});
	input.value = initialValue;

	let finished = false;
	const commit = (nextField: CardEditableField | null): void => {
		if (finished) {
			return;
		}
		finished = true;
		const patch = buildPatch(input.value);
		if (patch === null) {
			options.onCancelEdit?.();
			return;
		}
		options.onCommitEdit?.(cardId, patch, nextField);
	};

	const cancel = (): void => {
		if (finished) {
			return;
		}
		finished = true;
		options.onCancelEdit?.();
	};

	input.addEventListener("click", (event) => event.stopPropagation());
	input.addEventListener("mousedown", (event) => event.stopPropagation());
	input.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key === "Enter") {
			event.preventDefault();
			commit(null);
		} else if (event.key === "Escape") {
			event.preventDefault();
			cancel();
		} else if (event.key === "Tab") {
			event.preventDefault();
			const dir: 1 | -1 = event.shiftKey ? -1 : 1;
			commit(getAdjacentField(field, dir, compact));
		}
	});
	input.addEventListener("blur", () => {
		commit(null);
	});

	focusInputEnd(input);
	return input;
}

function parseNumericPatch(raw: string): DeckCardPatch | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return { value: null };
	}
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) {
		new Notice(`"${trimmed}" is not a valid number.`);
		return null;
	}
	return { value: parsed };
}

function renderTitleSlot(
	parent: HTMLElement,
	cls: string,
	card: DeckCard,
	options: RenderCardOptions
): void {
	const interactive = options.interactive ?? true;
	const isEditing = interactive && options.editingField === "title";

	if (isEditing) {
		createInlineTextInput(
			parent,
			`${cls} deck-inline-input`,
			card.title,
			"Card title",
			"title",
			card.id,
			options.compact,
			options,
			(raw) => ({ title: raw.trim() })
		);
		return;
	}

	const titleEl = parent.createDiv({ cls: `${cls} deck-editable-zone` });
	if (card.title.trim().length > 0) {
		titleEl.setText(card.title);
	} else {
		titleEl.createSpan({ cls: "deck-card-empty-hint", text: "Title" });
	}

	if (interactive) {
		titleEl.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onStartEdit?.(card.id, "title");
		});
	}
}

function renderValueSlot(
	parent: HTMLElement,
	compact: boolean,
	card: DeckCard,
	options: RenderCardOptions
): void {
	const interactive = options.interactive ?? true;
	const isEditing = interactive && options.editingField === "value";
	const baseCls = compact ? "deck-card-value-badge is-compact" : "deck-card-value-badge";

	if (isEditing) {
		const input = createInlineTextInput(
			parent,
			`${baseCls} deck-inline-value-input`,
			card.value !== null ? String(card.value) : "",
			"0",
			"value",
			card.id,
			compact,
			options,
			parseNumericPatch
		);
		input.setAttr("inputmode", "decimal");
		return;
	}

	const badgeEl = parent.createDiv({
		cls: `${baseCls} deck-editable-zone${card.value === null ? " is-empty-value" : ""}`
	});
	if (card.value !== null) {
		badgeEl.setText(String(card.value));
	} else {
		badgeEl.createSpan({ cls: "deck-card-empty-hint", text: "#" });
	}

	if (interactive) {
		badgeEl.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onStartEdit?.(card.id, "value");
		});
	}
}

function renderTypeLineSlot(
	parent: HTMLElement,
	cls: string,
	card: DeckCard,
	options: RenderCardOptions
): void {
	const interactive = options.interactive ?? true;
	const isEditing = interactive && options.editingField === "typeLine";

	if (isEditing) {
		createInlineTextInput(
			parent,
			`${cls} deck-inline-input`,
			card.typeLine,
			"Protagonist Character - Human Witch",
			"typeLine",
			card.id,
			options.compact,
			options,
			(raw) => ({ typeLine: raw.trim() })
		);
		return;
	}

	const typeEl = parent.createDiv({ cls: `${cls} deck-editable-zone` });
	if (options.compact) {
		const parsed = parseTypeLine(card.typeLine);
		if (parsed.length > 0) {
			typeEl.setText(card.typeLine.trim());
		} else {
			typeEl.createSpan({ cls: "deck-card-empty-hint", text: "Types" });
		}
	} else {
		renderTypeLineTokens(typeEl, card.typeLine, options.typeColors);
	}

	if (interactive) {
		typeEl.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onStartEdit?.(card.id, "typeLine");
		});
	}
}

function renderDescriptionSlot(
	parent: HTMLElement,
	card: DeckCard,
	options: RenderCardOptions
): void {
	const interactive = options.interactive ?? true;
	const isEditing = interactive && options.editingField === "description";

	if (isEditing) {
		const textarea = parent.createEl("textarea", {
			cls: "deck-tcg-description deck-inline-textarea",
			attr: { placeholder: "Description" }
		});
		textarea.value = card.description;

		let finished = false;
		const commit = (nextField: CardEditableField | null): void => {
			if (finished) {
				return;
			}
			finished = true;
			options.onCommitEdit?.(card.id, { description: textarea.value }, nextField);
		};

		const cancel = (): void => {
			if (finished) {
				return;
			}
			finished = true;
			options.onCancelEdit?.();
		};

		textarea.addEventListener("click", (event) => event.stopPropagation());
		textarea.addEventListener("mousedown", (event) => event.stopPropagation());
		textarea.addEventListener("keydown", (event) => {
			event.stopPropagation();
			if (event.key === "Escape") {
				event.preventDefault();
				cancel();
			} else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
				event.preventDefault();
				commit(null);
			} else if (event.key === "Tab" && event.shiftKey) {
				event.preventDefault();
				commit("typeLine");
			}
		});
		textarea.addEventListener("blur", () => {
			commit(null);
		});

		focusInputEnd(textarea);
		return;
	}

	const descBox = parent.createDiv({ cls: "deck-tcg-description deck-editable-zone" });
	if (card.description.trim().length > 0) {
		descBox.setText(card.description);
	} else {
		descBox.createSpan({ cls: "deck-card-empty-hint", text: "Description" });
	}

	if (interactive) {
		descBox.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onStartEdit?.(card.id, "description");
		});
	}
}

export function renderDeckCard(
	container: HTMLElement,
	options: RenderCardOptions
): HTMLElement {
	const { card, typeColors, compact } = options;
	const interactive = options.interactive ?? true;
	const isEditingAny = interactive && options.editingField !== null;
	const cardColor = getCardColor(card, typeColors);
	const resolvedImage = resolveCardImageUrl(options.app, options.deckFile, card.image);

	const cardEl = container.createDiv({
		cls: [
			"deck-card",
			compact ? "is-compact" : "is-full",
			options.isSelected ? "is-selected" : "",
			isEditingAny ? "is-editing" : ""
		]
			.filter(Boolean)
			.join(" "),
		attr: {
			"data-card-id": card.id
		}
	});
	applyCardColorStyle(cardEl, cardColor);

	if (compact) {
		const row = cardEl.createDiv({ cls: "deck-card-compact-row" });

		if (resolvedImage.url) {
			const thumb = row.createDiv({ cls: "deck-card-compact-thumb" });
			const thumbImg = thumb.createEl("img", {
				attr: {
					src: resolvedImage.url,
					alt: card.title || "Card art",
					draggable: "false",
					loading: "lazy",
					decoding: "async"
				}
			});
			thumbImg.style.objectPosition = `${card.imagePosX}% ${card.imagePosY}%`;
		}

		const info = row.createDiv({ cls: "deck-card-compact-info" });
		renderTitleSlot(info, "deck-card-compact-title", card, options);
		renderTypeLineSlot(info, "deck-card-compact-types", card, options);
		renderValueSlot(row, true, card, options);

		if (interactive && !isEditingAny) {
			renderCardActions(cardEl, card, options);
		}
	} else {
		const frame = cardEl.createDiv({ cls: "deck-tcg-frame" });

		const header = frame.createDiv({ cls: "deck-tcg-header" });
		renderTitleSlot(header, "deck-tcg-title", card, options);
		renderValueSlot(header, false, card, options);

		const isRecenteringImage = interactive && options.editingField === "image" && resolvedImage.url !== null;
		const artBox = frame.createDiv({
			cls: [
				"deck-tcg-art",
				resolvedImage.url ? "has-image" : "is-blank",
				isRecenteringImage ? "is-recentering" : ""
			]
				.filter(Boolean)
				.join(" ")
		});
		if (resolvedImage.url) {
			const artImg = artBox.createEl("img", {
				cls: "deck-tcg-art-img",
				attr: {
					src: resolvedImage.url,
					alt: card.title || "Card artwork",
					draggable: "false",
					loading: "lazy",
					decoding: "async"
				}
			});
			artImg.style.objectPosition = `${card.imagePosX}% ${card.imagePosY}%`;

			if (isRecenteringImage) {
				artBox.addEventListener("click", (event) => {
					event.stopPropagation();
				});

				artBox.addEventListener("dblclick", (event) => {
					event.stopPropagation();
					artImg.style.objectPosition = "50% 50%";
					options.onUpdateImagePosition?.(card.id, 50, 50);
				});

				artBox.addEventListener("mousedown", (event) => {
					if (event.button !== 0) {
						return;
					}
					const target = event.target as HTMLElement | null;
					if (target?.closest(".deck-art-recenter-controls")) {
						return;
					}
					event.preventDefault();
					event.stopPropagation();

					const rect = artBox.getBoundingClientRect();
					if (rect.width <= 0 || rect.height <= 0) {
						return;
					}

					const startX = event.clientX;
					const startY = event.clientY;
					const originPosX = card.imagePosX;
					const originPosY = card.imagePosY;
					let currentPosX = originPosX;
					let currentPosY = originPosY;

					artBox.addClass("is-dragging-image");

					const handleMouseMove = (moveEvent: MouseEvent): void => {
						const dx = moveEvent.clientX - startX;
						const dy = moveEvent.clientY - startY;
						const rawX = originPosX - (dx / rect.width) * 100;
						const rawY = originPosY - (dy / rect.height) * 100;
						currentPosX = Math.round(Math.max(0, Math.min(100, rawX)) * 10) / 10;
						currentPosY = Math.round(Math.max(0, Math.min(100, rawY)) * 10) / 10;
						artImg.style.objectPosition = `${currentPosX}% ${currentPosY}%`;
					};

					const handleMouseUp = (): void => {
						document.removeEventListener("mousemove", handleMouseMove);
						document.removeEventListener("mouseup", handleMouseUp);
						artBox.removeClass("is-dragging-image");
						options.onUpdateImagePosition?.(card.id, currentPosX, currentPosY);
					};

					document.addEventListener("mousemove", handleMouseMove);
					document.addEventListener("mouseup", handleMouseUp);
				});

				artBox.addEventListener(
					"touchstart",
					(event: TouchEvent) => {
						if (event.touches.length !== 1) {
							return;
						}
						const target = event.target as HTMLElement | null;
						if (target?.closest(".deck-art-recenter-controls")) {
							return;
						}
						event.preventDefault();
						event.stopPropagation();

						const rect = artBox.getBoundingClientRect();
						if (rect.width <= 0 || rect.height <= 0) {
							return;
						}

						const touch = event.touches[0];
						const startX = touch.clientX;
						const startY = touch.clientY;
						const originPosX = card.imagePosX;
						const originPosY = card.imagePosY;
						let currentPosX = originPosX;
						let currentPosY = originPosY;

						artBox.addClass("is-dragging-image");

						const handleTouchMove = (moveEvent: TouchEvent): void => {
							if (moveEvent.touches.length !== 1) {
								return;
							}
							moveEvent.preventDefault();
							moveEvent.stopPropagation();
							const moveTouch = moveEvent.touches[0];
							const dx = moveTouch.clientX - startX;
							const dy = moveTouch.clientY - startY;
							const rawX = originPosX - (dx / rect.width) * 100;
							const rawY = originPosY - (dy / rect.height) * 100;
							currentPosX = Math.round(Math.max(0, Math.min(100, rawX)) * 10) / 10;
							currentPosY = Math.round(Math.max(0, Math.min(100, rawY)) * 10) / 10;
							artImg.style.objectPosition = `${currentPosX}% ${currentPosY}%`;
						};

						const handleTouchEnd = (endEvent: TouchEvent): void => {
							endEvent.stopPropagation();
							artBox.removeEventListener("touchmove", handleTouchMove);
							artBox.removeEventListener("touchend", handleTouchEnd);
							artBox.removeEventListener("touchcancel", handleTouchEnd);
							artBox.removeClass("is-dragging-image");
							options.onUpdateImagePosition?.(card.id, currentPosX, currentPosY);
						};

						artBox.addEventListener("touchmove", handleTouchMove, { passive: false });
						artBox.addEventListener("touchend", handleTouchEnd);
						artBox.addEventListener("touchcancel", handleTouchEnd);
					},
					{ passive: false }
				);

				const recenterControls = artBox.createDiv({ cls: "deck-art-recenter-controls" });
				const resetBtn = recenterControls.createEl("button", {
					cls: "deck-art-recenter-btn",
					attr: { type: "button", "aria-label": "Reset image position", title: "Reset center" }
				});
				setIcon(resetBtn, "rotate-ccw");
				resetBtn.addEventListener("mousedown", (event) => event.stopPropagation());
				resetBtn.addEventListener("click", (event) => {
					event.stopPropagation();
					artImg.style.objectPosition = "50% 50%";
					options.onUpdateImagePosition?.(card.id, 50, 50);
				});

				const doneBtn = recenterControls.createEl("button", {
					cls: "deck-art-recenter-btn is-done",
					attr: { type: "button", "aria-label": "Done recentering", title: "Done" }
				});
				setIcon(doneBtn, "check");
				doneBtn.addEventListener("mousedown", (event) => event.stopPropagation());
				doneBtn.addEventListener("click", (event) => {
					event.stopPropagation();
					options.onCancelEdit?.();
				});
			} else if (interactive) {
				artBox.addEventListener("click", (event) => {
					const target = event.target as HTMLElement | null;
					if (target?.closest(".deck-art-clear-btn")) {
						return;
					}
					event.stopPropagation();
					options.onStartEdit?.(card.id, "image");
				});

				if (options.onClearImage) {
					const clearImgBtn = artBox.createEl("button", {
						cls: "deck-art-clear-btn",
						attr: { type: "button", "aria-label": "Remove image", title: "Remove image" }
					});
					setIcon(clearImgBtn, "x");
					clearImgBtn.addEventListener("mousedown", (event) => event.stopPropagation());
					clearImgBtn.addEventListener("click", (event) => {
						event.stopPropagation();
						options.onClearImage?.(card.id);
					});
				}
			}
		} else if (resolvedImage.missing) {
			const missingEl = artBox.createDiv({ cls: "deck-tcg-art-missing" });
			setIcon(missingEl.createSpan({ cls: "deck-tcg-art-icon" }), "image-off");
			missingEl.createSpan({ text: `Missing: ${card.image}` });
		}

		renderTypeLineSlot(frame, "deck-tcg-type-bar", card, options);
		renderDescriptionSlot(frame, card, options);

		if (interactive && !isEditingAny) {
			renderCardActions(cardEl, card, options);
		}
	}

	if (interactive) {
		cardEl.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onSelect?.(card.id, event.shiftKey || event.ctrlKey || event.metaKey);
		});

		if (options.onImageDrop) {
			cardEl.addEventListener("dragover", (event) => {
				if (options.isInternalDragActive?.() || !event.dataTransfer) {
					return;
				}
				const types = Array.from(event.dataTransfer.types);
				if (!types.includes("Files") && !types.includes("text/plain")) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				cardEl.addClass("is-image-drop-target");
			});

			cardEl.addEventListener("dragleave", (event) => {
				if (event.relatedTarget instanceof Node && cardEl.contains(event.relatedTarget)) {
					return;
				}
				cardEl.removeClass("is-image-drop-target");
			});

			cardEl.addEventListener("drop", (event) => {
				cardEl.removeClass("is-image-drop-target");
				if (options.isInternalDragActive?.() || !event.dataTransfer) {
					return;
				}
				const types = Array.from(event.dataTransfer.types);
				if (!types.includes("Files") && !types.includes("text/plain")) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				options.onImageDrop?.(card, event.dataTransfer);
			});
		}
	}

	return cardEl;
}

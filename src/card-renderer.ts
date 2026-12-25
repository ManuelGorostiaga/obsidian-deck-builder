import { App, setIcon, TFile } from "obsidian";
import { resolveCanvasColorRgb } from "./color-utils";
import { getCardColor, normalizeTypeKey, parseTypeLine } from "./deck-model";
import { resolveDeckImageResourceUrl } from "./image-handler";
import { CanvasColor, DeckCard } from "./types";

export interface RenderCardOptions {
	app: App;
	deckFile: TFile;
	card: DeckCard;
	typeColors: Record<string, CanvasColor>;
	compact: boolean;
	imageOverrideUrl?: string | null;
	interactive?: boolean;
	onEdit?: (card: DeckCard) => void;
	onDuplicate?: (card: DeckCard) => void;
	onDelete?: (card: DeckCard) => void;
	onImageDrop?: (card: DeckCard, dataTransfer: DataTransfer) => void;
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

function renderCardActions(
	parent: HTMLElement,
	card: DeckCard,
	options: RenderCardOptions
): void {
	const actions = parent.createDiv({ cls: "deck-card-actions" });

	if (options.onEdit) {
		const editBtn = actions.createEl("button", {
			cls: "deck-card-action-btn",
			attr: { type: "button", "aria-label": "Edit card", title: "Edit card" }
		});
		setIcon(editBtn, "pencil");
		editBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onEdit?.(card);
		});
	}

	if (options.onDuplicate) {
		const dupBtn = actions.createEl("button", {
			cls: "deck-card-action-btn",
			attr: { type: "button", "aria-label": "Duplicate card", title: "Duplicate card" }
		});
		setIcon(dupBtn, "copy");
		dupBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onDuplicate?.(card);
		});
	}

	if (options.onDelete) {
		const delBtn = actions.createEl("button", {
			cls: "deck-card-action-btn is-danger",
			attr: { type: "button", "aria-label": "Delete card", title: "Delete card" }
		});
		setIcon(delBtn, "trash-2");
		delBtn.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onDelete?.(card);
		});
	}
}

function resolveCardImageUrl(options: RenderCardOptions): {
	url: string | null;
	missing: boolean;
} {
	if (options.imageOverrideUrl !== undefined) {
		return { url: options.imageOverrideUrl, missing: false };
	}
	if (options.card.image.trim().length === 0) {
		return { url: null, missing: false };
	}
	const url = resolveDeckImageResourceUrl(options.app, options.deckFile, options.card.image);
	return { url, missing: url === null };
}

function renderTypeLineTokens(
	container: HTMLElement,
	typeLine: string,
	typeColors: Record<string, CanvasColor>
): void {
	const trimmed = typeLine.trim();
	if (trimmed.length === 0) {
		container.createSpan({ cls: "deck-card-type-empty", text: "Untyped" });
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

export function renderDeckCard(
	container: HTMLElement,
	options: RenderCardOptions
): HTMLElement {
	const { card, typeColors, compact } = options;
	const interactive = options.interactive ?? true;
	const cardColor = getCardColor(card, typeColors);
	const resolvedImage = resolveCardImageUrl(options);

	const cardEl = container.createDiv({
		cls: compact ? "deck-card is-compact" : "deck-card is-full",
		attr: {
			"data-card-id": card.id
		}
	});
	applyCardColorStyle(cardEl, cardColor);

	if (compact) {
		const row = cardEl.createDiv({ cls: "deck-card-compact-row" });

		if (resolvedImage.url) {
			const thumb = row.createDiv({ cls: "deck-card-compact-thumb" });
			thumb.createEl("img", {
				attr: {
					src: resolvedImage.url,
					alt: card.title || "Card art",
					draggable: "false"
				}
			});
		}

		const info = row.createDiv({ cls: "deck-card-compact-info" });
		info.createDiv({
			cls: "deck-card-compact-title",
			text: card.title.trim().length > 0 ? card.title : "Untitled Card"
		});

		const parsedTypes = parseTypeLine(card.typeLine);
		if (parsedTypes.length > 0) {
			info.createDiv({
				cls: "deck-card-compact-types",
				text: card.typeLine.trim()
			});
		}

		if (card.value !== null) {
			row.createDiv({
				cls: "deck-card-value-badge is-compact",
				text: String(card.value)
			});
		}

		if (interactive) {
			renderCardActions(cardEl, card, options);
		}
	} else {
		const frame = cardEl.createDiv({ cls: "deck-tcg-frame" });

		const header = frame.createDiv({ cls: "deck-tcg-header" });
		header.createDiv({
			cls: "deck-tcg-title",
			text: card.title.trim().length > 0 ? card.title : "Untitled Card"
		});
		if (card.value !== null) {
			header.createDiv({
				cls: "deck-card-value-badge",
				text: String(card.value)
			});
		}

		const artBox = frame.createDiv({ cls: "deck-tcg-art" });
		if (resolvedImage.url) {
			artBox.createEl("img", {
				cls: "deck-tcg-art-img",
				attr: {
					src: resolvedImage.url,
					alt: card.title || "Card artwork",
					draggable: "false"
				}
			});
		} else if (resolvedImage.missing) {
			const missingEl = artBox.createDiv({ cls: "deck-tcg-art-missing" });
			setIcon(missingEl.createSpan({ cls: "deck-tcg-art-icon" }), "image-off");
			missingEl.createSpan({ text: `Missing: ${card.image}` });
		} else {
			const placeholder = artBox.createDiv({ cls: "deck-tcg-art-placeholder" });
			setIcon(placeholder.createSpan({ cls: "deck-tcg-art-icon" }), "image-plus");
			placeholder.createSpan({ text: "Drop art" });
		}

		const typeBar = frame.createDiv({ cls: "deck-tcg-type-bar" });
		renderTypeLineTokens(typeBar, card.typeLine, typeColors);

		const descBox = frame.createDiv({ cls: "deck-tcg-description" });
		if (card.description.trim().length > 0) {
			descBox.setText(card.description);
		} else {
			descBox.addClass("is-empty");
			descBox.setText("No description");
		}

		if (interactive) {
			renderCardActions(cardEl, card, options);
		}
	}

	if (interactive && options.onImageDrop) {
		cardEl.addEventListener("dragover", (event) => {
			if (!event.dataTransfer) {
				return;
			}
			const hasFiles = Array.from(event.dataTransfer.types).includes("Files");
			if (!hasFiles) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			cardEl.addClass("is-image-drop-target");
		});

		cardEl.addEventListener("dragleave", () => {
			cardEl.removeClass("is-image-drop-target");
		});

		cardEl.addEventListener("drop", (event) => {
			cardEl.removeClass("is-image-drop-target");
			if (!event.dataTransfer) {
				return;
			}
			const hasFiles = Array.from(event.dataTransfer.types).includes("Files");
			if (!hasFiles) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			options.onImageDrop?.(card, event.dataTransfer);
		});
	}

	return cardEl;
}

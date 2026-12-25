import { App, Modal, Notice, setIcon, TFile } from "obsidian";
import { renderDeckCard } from "./card-renderer";
import { resolveCanvasColorRgb } from "./color-utils";
import { getFirstColoredType, normalizeTypeKey, parseTypeLine } from "./deck-model";
import {
	copyVaultImageNextToDeck,
	extractImageFileFromDataTransfer,
	extractVaultImageFromDataTransfer,
	readImageFromSystemClipboard,
	resolveDeckImageResourceUrl,
	saveImageNextToDeck
} from "./image-handler";
import { CanvasColor, DeckCard, DeckCardInput } from "./types";

export interface CardEditorModalOptions {
	app: App;
	deckFile: TFile;
	typeColors: Record<string, CanvasColor>;
	existingCard?: DeckCard;
	initialTypeLine?: string;
	initialPendingFile?: File;
	onSubmit: (input: DeckCardInput) => void;
	onDelete?: () => void;
}

export class CardEditorModal extends Modal {
	private readonly deckFile: TFile;
	private readonly typeColors: Record<string, CanvasColor>;
	private readonly existingCard?: DeckCard;
	private readonly onSubmitCallback: (input: DeckCardInput) => void;
	private readonly onDeleteCallback?: () => void;

	private titleValue: string;
	private valueText: string;
	private typeLineValue: string;
	private descriptionValue: string;
	private savedImagePath: string;
	private pendingImageBlob: Blob | null = null;
	private pendingImageFileName: string | undefined;
	private pendingVaultImageFile: TFile | null = null;
	private previewObjectUrl: string | null = null;

	private previewHostEl!: HTMLElement;
	private parsedTagsEl!: HTMLElement;
	private imageStatusEl!: HTMLElement;
	private dropzoneEl!: HTMLElement;
	private valueErrorEl!: HTMLElement;
	private isSaving = false;

	constructor(options: CardEditorModalOptions) {
		super(options.app);
		this.deckFile = options.deckFile;
		this.typeColors = options.typeColors;
		this.existingCard = options.existingCard;
		this.onSubmitCallback = options.onSubmit;
		this.onDeleteCallback = options.onDelete;

		this.titleValue = options.existingCard?.title ?? "";
		this.valueText =
			options.existingCard && options.existingCard.value !== null
				? String(options.existingCard.value)
				: "";
		this.typeLineValue = options.existingCard?.typeLine ?? options.initialTypeLine ?? "";
		this.descriptionValue = options.existingCard?.description ?? "";
		this.savedImagePath = options.existingCard?.image ?? "";

		if (options.initialPendingFile) {
			this.stageExternalImage(options.initialPendingFile);
		}
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.modalEl.addClass("deck-card-modal");

		contentEl.createEl("h2", {
			cls: "deck-modal-heading",
			text: this.existingCard ? "Edit Card" : "New Card"
		});

		const layout = contentEl.createDiv({ cls: "deck-modal-layout" });
		const formCol = layout.createDiv({ cls: "deck-modal-form" });
		const previewCol = layout.createDiv({ cls: "deck-modal-preview-col" });

		previewCol.createDiv({ cls: "deck-modal-section-label", text: "Card Preview" });
		this.previewHostEl = previewCol.createDiv({ cls: "deck-modal-preview-host" });

		const topRow = formCol.createDiv({ cls: "deck-modal-field-row" });

		const titleField = topRow.createDiv({ cls: "deck-modal-field is-grow" });
		titleField.createEl("label", { cls: "deck-modal-label", text: "Title" });
		const titleInput = titleField.createEl("input", {
			cls: "deck-modal-input",
			attr: {
				type: "text",
				placeholder: "Card name"
			}
		});
		titleInput.value = this.titleValue;
		titleInput.addEventListener("input", () => {
			this.titleValue = titleInput.value;
			this.refreshPreview();
		});

		const valueField = topRow.createDiv({ cls: "deck-modal-field is-compact" });
		valueField.createEl("label", { cls: "deck-modal-label", text: "Value" });
		const valueInput = valueField.createEl("input", {
			cls: "deck-modal-input",
			attr: {
				type: "text",
				inputmode: "decimal",
				placeholder: "0"
			}
		});
		valueInput.value = this.valueText;
		valueInput.addEventListener("input", () => {
			this.valueText = valueInput.value;
			this.refreshPreview();
		});
		this.valueErrorEl = valueField.createDiv({ cls: "deck-modal-field-error" });

		const typeField = formCol.createDiv({ cls: "deck-modal-field" });
		typeField.createEl("label", {
			cls: "deck-modal-label",
			text: "Types (Supertype, Card Type, Subtype)"
		});
		const typeInput = typeField.createEl("input", {
			cls: "deck-modal-input",
			attr: {
				type: "text",
				placeholder: "Protagonist Character - Human Witch"
			}
		});
		typeInput.value = this.typeLineValue;
		typeInput.addEventListener("input", () => {
			this.typeLineValue = typeInput.value;
			this.refreshParsedTags();
			this.refreshPreview();
		});
		this.parsedTagsEl = typeField.createDiv({ cls: "deck-modal-parsed-tags" });

		const imageField = formCol.createDiv({ cls: "deck-modal-field" });
		imageField.createEl("label", { cls: "deck-modal-label", text: "Card Artwork" });
		this.dropzoneEl = imageField.createDiv({ cls: "deck-image-dropzone" });

		const dropzoneIcon = this.dropzoneEl.createSpan({ cls: "deck-dropzone-icon" });
		setIcon(dropzoneIcon, "image-plus");
		const dropzoneCopy = this.dropzoneEl.createDiv({ cls: "deck-dropzone-copy" });
		dropzoneCopy.createDiv({
			cls: "deck-dropzone-title",
			text: "Paste (Ctrl+V), drag & drop, or click to pick an image"
		});
		this.imageStatusEl = dropzoneCopy.createDiv({ cls: "deck-dropzone-status" });

		const fileInput = imageField.createEl("input", {
			cls: "deck-hidden-file-input",
			attr: {
				type: "file",
				accept: "image/*"
			}
		});
		fileInput.addEventListener("change", () => {
			const selected = fileInput.files?.[0];
			if (selected) {
				this.stageExternalImage(selected);
				this.refreshImageStatus();
				this.refreshPreview();
			}
			fileInput.value = "";
		});

		this.dropzoneEl.addEventListener("click", () => {
			fileInput.click();
		});

		const imageActions = imageField.createDiv({ cls: "deck-image-action-row" });
		const pasteBtn = imageActions.createEl("button", {
			cls: "deck-secondary-btn",
			attr: { type: "button" }
		});
		setIcon(pasteBtn.createSpan({ cls: "deck-btn-icon" }), "clipboard-paste");
		pasteBtn.createSpan({ text: "Paste from clipboard" });
		pasteBtn.addEventListener("click", () => {
			void this.handleClipboardButtonPaste();
		});

		const clearImgBtn = imageActions.createEl("button", {
			cls: "deck-secondary-btn",
			attr: { type: "button" }
		});
		setIcon(clearImgBtn.createSpan({ cls: "deck-btn-icon" }), "x");
		clearImgBtn.createSpan({ text: "Clear image" });
		clearImgBtn.addEventListener("click", () => {
			this.clearStagedImage();
			this.savedImagePath = "";
			this.refreshImageStatus();
			this.refreshPreview();
		});

		const descField = formCol.createDiv({ cls: "deck-modal-field" });
		descField.createEl("label", { cls: "deck-modal-label", text: "Description" });
		const descInput = descField.createEl("textarea", {
			cls: "deck-modal-textarea",
			attr: {
				rows: "4",
				placeholder: "Card rules, abilities, or notes..."
			}
		});
		descInput.value = this.descriptionValue;
		descInput.addEventListener("input", () => {
			this.descriptionValue = descInput.value;
			this.refreshPreview();
		});

		const footer = contentEl.createDiv({ cls: "deck-modal-footer" });
		if (this.existingCard && this.onDeleteCallback) {
			const deleteBtn = footer.createEl("button", {
				cls: "mod-warning",
				text: "Delete Card",
				attr: { type: "button" }
			});
			deleteBtn.addEventListener("click", () => {
				this.onDeleteCallback?.();
				this.close();
			});
		}

		const footerRight = footer.createDiv({ cls: "deck-modal-footer-right" });
		const cancelBtn = footerRight.createEl("button", {
			text: "Cancel",
			attr: { type: "button" }
		});
		cancelBtn.addEventListener("click", () => this.close());

		const saveBtn = footerRight.createEl("button", {
			cls: "mod-cta",
			text: this.existingCard ? "Save Changes" : "Create Card",
			attr: { type: "button" }
		});
		saveBtn.addEventListener("click", () => {
			void this.handleSubmit();
		});

		this.bindDropTarget(this.dropzoneEl);
		this.bindDropTarget(this.previewHostEl);

		this.modalEl.addEventListener("paste", (event: ClipboardEvent) => {
			if (!event.clipboardData) {
				return;
			}
			const imageFile = extractImageFileFromDataTransfer(event.clipboardData);
			if (!imageFile) {
				return;
			}
			event.preventDefault();
			this.stageExternalImage(imageFile);
			this.refreshImageStatus();
			this.refreshPreview();
		});

		this.modalEl.addEventListener("keydown", (event: KeyboardEvent) => {
			if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
				event.preventDefault();
				void this.handleSubmit();
			}
		});

		this.refreshParsedTags();
		this.refreshImageStatus();
		this.refreshPreview();

		window.setTimeout(() => {
			titleInput.focus();
			titleInput.select();
		}, 10);
	}

	onClose(): void {
		this.revokePreviewUrl();
		this.contentEl.empty();
	}

	private bindDropTarget(targetEl: HTMLElement): void {
		targetEl.addEventListener("dragover", (event) => {
			event.preventDefault();
			targetEl.addClass("is-drag-over");
		});

		targetEl.addEventListener("dragleave", () => {
			targetEl.removeClass("is-drag-over");
		});

		targetEl.addEventListener("drop", (event) => {
			event.preventDefault();
			targetEl.removeClass("is-drag-over");
			if (!event.dataTransfer) {
				return;
			}

			const externalFile = extractImageFileFromDataTransfer(event.dataTransfer);
			if (externalFile) {
				this.stageExternalImage(externalFile);
				this.refreshImageStatus();
				this.refreshPreview();
				return;
			}

			const vaultImage = extractVaultImageFromDataTransfer(
				this.app,
				this.deckFile,
				event.dataTransfer
			);
			if (vaultImage) {
				this.stageVaultImage(vaultImage);
				this.refreshImageStatus();
				this.refreshPreview();
				return;
			}

			new Notice("Dropped item is not a supported image file.");
		});
	}

	private async handleClipboardButtonPaste(): Promise<void> {
		try {
			const file = await readImageFromSystemClipboard();
			if (!file) {
				new Notice("No image found in clipboard.");
				return;
			}
			this.stageExternalImage(file);
			this.refreshImageStatus();
			this.refreshPreview();
		} catch (error) {
			new Notice(`Clipboard read failed: ${(error as Error).message}`);
			throw error;
		}
	}

	private stageExternalImage(file: File): void {
		this.revokePreviewUrl();
		this.pendingImageBlob = file;
		this.pendingImageFileName = file.name;
		this.pendingVaultImageFile = null;
		this.previewObjectUrl = URL.createObjectURL(file);
	}

	private stageVaultImage(file: TFile): void {
		this.revokePreviewUrl();
		this.pendingImageBlob = null;
		this.pendingImageFileName = undefined;
		this.pendingVaultImageFile = file;
	}

	private clearStagedImage(): void {
		this.revokePreviewUrl();
		this.pendingImageBlob = null;
		this.pendingImageFileName = undefined;
		this.pendingVaultImageFile = null;
	}

	private revokePreviewUrl(): void {
		if (this.previewObjectUrl) {
			URL.revokeObjectURL(this.previewObjectUrl);
			this.previewObjectUrl = null;
		}
	}

	private parseNumericValueInput(): { valid: boolean; value: number | null } {
		const trimmed = this.valueText.trim();
		if (trimmed.length === 0) {
			return { valid: true, value: null };
		}
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed)) {
			return { valid: false, value: null };
		}
		return { valid: true, value: parsed };
	}

	private getPreviewImageUrl(): string | null {
		if (this.previewObjectUrl) {
			return this.previewObjectUrl;
		}
		if (this.pendingVaultImageFile) {
			return this.app.vault.getResourcePath(this.pendingVaultImageFile);
		}
		if (this.savedImagePath.trim().length > 0) {
			return resolveDeckImageResourceUrl(this.app, this.deckFile, this.savedImagePath);
		}
		return null;
	}

	private refreshImageStatus(): void {
		if (this.pendingImageBlob) {
			const folder = this.deckFile.parent?.path || "vault root";
			this.imageStatusEl.setText(
				`Ready to save "${this.pendingImageFileName ?? "pasted-image"}" into ${folder}`
			);
		} else if (this.pendingVaultImageFile) {
			const folder = this.deckFile.parent?.path || "vault root";
			this.imageStatusEl.setText(
				`Ready to attach "${this.pendingVaultImageFile.name}" in ${folder}`
			);
		} else if (this.savedImagePath.trim().length > 0) {
			this.imageStatusEl.setText(`Current image: ${this.savedImagePath}`);
		} else {
			this.imageStatusEl.setText("No image selected (will be saved in deck folder)");
		}
	}

	private refreshParsedTags(): void {
		this.parsedTagsEl.empty();
		const tags = parseTypeLine(this.typeLineValue);
		if (tags.length === 0) {
			this.parsedTagsEl.createSpan({
				cls: "deck-modal-tags-hint",
				text: 'Separated by spaces, excluding "-" (e.g. Protagonist Character - Human Witch -> 4 types)'
			});
			return;
		}

		const firstColored = getFirstColoredType(
			{
				id: "preview",
				title: this.titleValue,
				image: "",
				typeLine: this.typeLineValue,
				description: "",
				value: null
			},
			this.typeColors
		);

		for (const tag of tags) {
			const key = normalizeTypeKey(tag);
			const color = this.typeColors[key];
			const isPrimaryColor = firstColored !== null && firstColored.key === key;
			const pill = this.parsedTagsEl.createSpan({
				cls: `deck-modal-tag-pill${isPrimaryColor ? " is-card-color-source" : ""}`
			});
			if (color !== undefined) {
				const dot = pill.createSpan({ cls: "deck-modal-tag-dot" });
				dot.style.setProperty("--deck-swatch-rgb", resolveCanvasColorRgb(color));
			}
			pill.createSpan({ text: tag });
		}
	}

	private refreshPreview(): void {
		this.previewHostEl.empty();
		const numeric = this.parseNumericValueInput();
		this.valueErrorEl.setText(numeric.valid ? "" : "Enter a valid number");

		const previewCard: DeckCard = {
			id: this.existingCard?.id ?? "preview",
			title: this.titleValue,
			image: this.savedImagePath,
			typeLine: this.typeLineValue,
			description: this.descriptionValue,
			value: numeric.valid ? numeric.value : null
		};

		renderDeckCard(this.previewHostEl, {
			app: this.app,
			deckFile: this.deckFile,
			card: previewCard,
			typeColors: this.typeColors,
			compact: false,
			imageOverrideUrl: this.getPreviewImageUrl(),
			interactive: false
		});
	}

	private async handleSubmit(): Promise<void> {
		if (this.isSaving) {
			return;
		}

		const numeric = this.parseNumericValueInput();
		if (!numeric.valid) {
			this.valueErrorEl.setText("Enter a valid number");
			return;
		}

		this.isSaving = true;
		try {
			let finalImagePath = this.savedImagePath;
			if (this.pendingImageBlob) {
				finalImagePath = await saveImageNextToDeck(
					this.app,
					this.deckFile,
					this.pendingImageBlob,
					this.titleValue.trim() || this.pendingImageFileName?.replace(/\.[^.]+$/, "") || "card-art",
					this.pendingImageFileName
				);
			} else if (this.pendingVaultImageFile) {
				finalImagePath = await copyVaultImageNextToDeck(
					this.app,
					this.deckFile,
					this.pendingVaultImageFile
				);
			}

			this.onSubmitCallback({
				title: this.titleValue.trim(),
				image: finalImagePath,
				typeLine: this.typeLineValue.trim(),
				description: this.descriptionValue,
				value: numeric.value
			});
			this.close();
		} catch (error) {
			this.isSaving = false;
			new Notice(`Failed to save card: ${(error as Error).message}`);
			throw error;
		}
	}
}

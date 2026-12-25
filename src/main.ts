import { normalizePath, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import { createDefaultDeck, serializeDeck } from "./deck-model";
import { DeckView } from "./deck-view";
import { DECK_ICON_ID, registerDeckIcons } from "./icons";
import { DECK_FILE_EXTENSION, DECK_VIEW_TYPE } from "./types";

export default class DeckBuilderPlugin extends Plugin {
	async onload(): Promise<void> {
		registerDeckIcons();
		this.registerView(DECK_VIEW_TYPE, (leaf) => new DeckView(leaf));
		this.registerExtensions([DECK_FILE_EXTENSION], DECK_VIEW_TYPE);

		this.addRibbonIcon(DECK_ICON_ID, "Create new deck", () => {
			const activeFile = this.app.workspace.getActiveFile();
			const targetFolder = activeFile?.parent ?? this.app.vault.getRoot();
			void this.createNewDeckFile(targetFolder);
		});

		this.addCommand({
			id: "create-new-deck",
			name: "Create new deck",
			callback: () => {
				const activeFile = this.app.workspace.getActiveFile();
				const targetFolder = activeFile?.parent ?? this.app.vault.getRoot();
				void this.createNewDeckFile(targetFolder);
			}
		});

		this.addCommand({
			id: "toggle-compact-view",
			name: "Toggle compact view",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(DeckView);
				if (!view) {
					return false;
				}
				if (!checking) {
					view.toggleCompactView();
				}
				return true;
			}
		});

		this.addCommand({
			id: "toggle-group-by-mode",
			name: "Switch grouping (Layout / Card Type)",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(DeckView);
				if (!view) {
					return false;
				}
				if (!checking) {
					view.toggleGroupByMode();
				}
				return true;
			}
		});

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
				const folder = file instanceof TFolder ? file : file.parent;
				if (!folder) {
					return;
				}
				menu.addItem((item) => {
					item
						.setTitle("New deck")
						.setIcon(DECK_ICON_ID)
						.onClick(() => {
							void this.createNewDeckFile(folder);
						});
				});
			})
		);
	}

	private async createNewDeckFile(folder: TFolder): Promise<TFile> {
		try {
			const path = this.getAvailableDeckPath(folder);
			const initialContent = serializeDeck(createDefaultDeck());
			const created = await this.app.vault.create(path, initialContent);
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(created);
			return created;
		} catch (error) {
			new Notice(`Failed to create deck: ${(error as Error).message}`);
			throw error;
		}
	}

	private getAvailableDeckPath(folder: TFolder): string {
		const prefix = folder.isRoot() ? "" : `${folder.path}/`;
		let index = 0;
		while (index < 10000) {
			const name = index === 0 ? "Untitled.deck" : `Untitled ${index}.deck`;
			const fullPath = normalizePath(`${prefix}${name}`);
			if (!this.app.vault.getAbstractFileByPath(fullPath)) {
				return fullPath;
			}
			index += 1;
		}
		throw new Error(`Unable to find available filename for new deck in "${folder.path}"`);
	}
}

import { App, normalizePath, TFile } from "obsidian";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"]);

const MIME_TO_EXTENSION: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"image/bmp": "bmp",
	"image/svg+xml": "svg",
	"image/avif": "avif"
};

export function isImageExtension(extension: string): boolean {
	return IMAGE_EXTENSIONS.has(extension.toLowerCase());
}

export function isImageFile(file: File): boolean {
	if (file.type.startsWith("image/")) {
		return true;
	}
	const dotIndex = file.name.lastIndexOf(".");
	if (dotIndex === -1) {
		return false;
	}
	return isImageExtension(file.name.slice(dotIndex + 1));
}

export function extractImageFileFromDataTransfer(dataTransfer: DataTransfer): File | null {
	if (dataTransfer.items) {
		for (let i = 0; i < dataTransfer.items.length; i += 1) {
			const item = dataTransfer.items[i];
			if (item.kind === "file") {
				const file = item.getAsFile();
				if (file && isImageFile(file)) {
					return file;
				}
			}
		}
	}

	if (dataTransfer.files) {
		for (let i = 0; i < dataTransfer.files.length; i += 1) {
			const file = dataTransfer.files[i];
			if (isImageFile(file)) {
				return file;
			}
		}
	}

	return null;
}

export function extractVaultImageFromDataTransfer(
	app: App,
	deckFile: TFile,
	dataTransfer: DataTransfer
): TFile | null {
	const rawText = dataTransfer.getData("text/plain").trim();
	if (rawText.length === 0) {
		return null;
	}

	const wikiMatch = rawText.match(/^!?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/);
	const candidate = wikiMatch ? wikiMatch[1].trim() : rawText;

	const direct = app.vault.getAbstractFileByPath(normalizePath(candidate));
	if (direct instanceof TFile && isImageExtension(direct.extension)) {
		return direct;
	}

	const linked = app.metadataCache.getFirstLinkpathDest(candidate, deckFile.path);
	if (linked instanceof TFile && isImageExtension(linked.extension)) {
		return linked;
	}

	return null;
}

export async function readImageFromSystemClipboard(): Promise<File | null> {
	if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
		throw new Error("Clipboard image reading is not supported in this environment");
	}

	const items = await navigator.clipboard.read();
	for (const item of items) {
		for (const mimeType of item.types) {
			if (mimeType.startsWith("image/")) {
				const blob = await item.getType(mimeType);
				const extension = MIME_TO_EXTENSION[mimeType] ?? "png";
				return new File([blob], `pasted-image.${extension}`, { type: mimeType });
			}
		}
	}

	return null;
}

function sanitizeBaseName(raw: string): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return cleaned.length > 0 ? cleaned.slice(0, 48) : "card-art";
}

function determineImageExtension(blob: Blob, originalFileName?: string): string {
	if (originalFileName) {
		const dotIndex = originalFileName.lastIndexOf(".");
		if (dotIndex !== -1) {
			const ext = originalFileName.slice(dotIndex + 1).toLowerCase();
			if (isImageExtension(ext)) {
				return ext;
			}
		}
	}
	const mapped = MIME_TO_EXTENSION[blob.type];
	if (mapped) {
		return mapped;
	}
	return "png";
}

function getUniqueFilePathInFolder(
	app: App,
	folderPath: string,
	baseName: string,
	extension: string
): { fileName: string; fullPath: string } {
	let counter = 1;
	while (counter < 10000) {
		const suffix = counter === 1 ? "" : `-${counter}`;
		const fileName = `${baseName}${suffix}.${extension}`;
		const fullPath = normalizePath(folderPath.length > 0 ? `${folderPath}/${fileName}` : fileName);
		if (!app.vault.getAbstractFileByPath(fullPath)) {
			return { fileName, fullPath };
		}
		counter += 1;
	}
	throw new Error(`Unable to allocate unique image filename for "${baseName}.${extension}"`);
}

export async function saveImageNextToDeck(
	app: App,
	deckFile: TFile,
	imageBlob: Blob,
	suggestedBaseName: string,
	originalFileName?: string
): Promise<string> {
	const folderPath = deckFile.parent ? deckFile.parent.path : "";
	const baseName = sanitizeBaseName(suggestedBaseName);
	const extension = determineImageExtension(imageBlob, originalFileName);
	const { fileName, fullPath } = getUniqueFilePathInFolder(app, folderPath, baseName, extension);
	const arrayBuffer = await imageBlob.arrayBuffer();
	if (arrayBuffer.byteLength === 0) {
		throw new Error("Cannot save empty image data");
	}
	await app.vault.createBinary(fullPath, arrayBuffer);
	return fileName;
}

export async function copyVaultImageNextToDeck(
	app: App,
	deckFile: TFile,
	sourceFile: TFile
): Promise<string> {
	const deckFolderPath = deckFile.parent ? deckFile.parent.path : "";
	const sourceFolderPath = sourceFile.parent ? sourceFile.parent.path : "";
	if (deckFolderPath === sourceFolderPath) {
		return sourceFile.name;
	}
	const data = await app.vault.readBinary(sourceFile);
	const { fileName, fullPath } = getUniqueFilePathInFolder(
		app,
		deckFolderPath,
		sanitizeBaseName(sourceFile.basename),
		sourceFile.extension
	);
	await app.vault.createBinary(fullPath, data);
	return fileName;
}

export function resolveDeckImageFile(app: App, deckFile: TFile, imagePath: string): TFile | null {
	const trimmed = imagePath.trim();
	if (trimmed.length === 0) {
		return null;
	}

	const folderPath = deckFile.parent ? deckFile.parent.path : "";
	if (folderPath.length > 0) {
		const siblingPath = normalizePath(`${folderPath}/${trimmed}`);
		const siblingFile = app.vault.getAbstractFileByPath(siblingPath);
		if (siblingFile instanceof TFile) {
			return siblingFile;
		}
	}

	const directFile = app.vault.getAbstractFileByPath(normalizePath(trimmed));
	if (directFile instanceof TFile) {
		return directFile;
	}

	const linkedFile = app.metadataCache.getFirstLinkpathDest(trimmed, deckFile.path);
	if (linkedFile instanceof TFile) {
		return linkedFile;
	}

	return null;
}

export function resolveDeckImageResourceUrl(
	app: App,
	deckFile: TFile,
	imagePath: string
): string | null {
	const file = resolveDeckImageFile(app, deckFile, imagePath);
	if (!file) {
		return null;
	}
	return app.vault.getResourcePath(file);
}

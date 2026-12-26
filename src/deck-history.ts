export class DeckHistory {
	private undoStack: string[] = [];
	private redoStack: string[] = [];
	private currentSnapshot: string | null = null;
	private readonly maxEntries: number;

	constructor(maxEntries = 100) {
		if (!Number.isInteger(maxEntries) || maxEntries < 1) {
			throw new Error(`Invalid maxEntries for DeckHistory: ${String(maxEntries)}`);
		}
		this.maxEntries = maxEntries;
	}

	reset(snapshot: string | null): void {
		this.undoStack = [];
		this.redoStack = [];
		this.currentSnapshot = snapshot;
	}

	record(snapshot: string): boolean {
		if (this.currentSnapshot === null) {
			this.currentSnapshot = snapshot;
			return false;
		}
		if (snapshot === this.currentSnapshot) {
			return false;
		}
		this.undoStack.push(this.currentSnapshot);
		if (this.undoStack.length > this.maxEntries) {
			this.undoStack.shift();
		}
		this.redoStack = [];
		this.currentSnapshot = snapshot;
		return true;
	}

	canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	undo(): string | null {
		if (this.undoStack.length === 0) {
			return null;
		}
		if (this.currentSnapshot === null) {
			throw new Error("DeckHistory cannot undo without a current snapshot");
		}
		const previous = this.undoStack.pop() as string;
		this.redoStack.push(this.currentSnapshot);
		this.currentSnapshot = previous;
		return previous;
	}

	redo(): string | null {
		if (this.redoStack.length === 0) {
			return null;
		}
		if (this.currentSnapshot === null) {
			throw new Error("DeckHistory cannot redo without a current snapshot");
		}
		const next = this.redoStack.pop() as string;
		this.undoStack.push(this.currentSnapshot);
		this.currentSnapshot = next;
		return next;
	}
}

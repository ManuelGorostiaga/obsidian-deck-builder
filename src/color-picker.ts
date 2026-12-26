import { CANVAS_COLOR_PRESETS, isHexCanvasColor } from "./color-utils";
import { CanvasColor } from "./types";

export interface ColorCirclesOptions {
	selectedColor: CanvasColor | null;
	onSelect: (color: CanvasColor | null) => void;
}

export function renderCanvasColorCircles(
	container: HTMLElement,
	options: ColorCirclesOptions
): HTMLElement {
	const wrapper = container.createDiv({ cls: "deck-color-circles" });

	const noneButton = wrapper.createEl("button", {
		cls: `deck-color-circle is-none${options.selectedColor === null ? " is-active" : ""}`,
		attr: {
			type: "button",
			"aria-label": "No color",
			title: "No color"
		}
	});
	noneButton.addEventListener("click", (event) => {
		event.stopPropagation();
		options.onSelect(null);
	});

	for (const preset of CANVAS_COLOR_PRESETS) {
		const isActive = options.selectedColor === preset.id;
		const circleButton = wrapper.createEl("button", {
			cls: `deck-color-circle${isActive ? " is-active" : ""}`,
			attr: {
				type: "button",
				"aria-label": preset.name,
				title: preset.name,
				"data-canvas-color": preset.id
			}
		});
		circleButton.style.setProperty("--deck-swatch-rgb", preset.cssRgbVar);
		circleButton.style.backgroundColor = `rgb(${preset.cssRgbVar})`;
		circleButton.addEventListener("click", (event) => {
			event.stopPropagation();
			options.onSelect(preset.id);
		});
	}

	const isCustomActive = options.selectedColor !== null && isHexCanvasColor(options.selectedColor);
	const customLabel = wrapper.createEl("label", {
		cls: `deck-color-circle is-custom${isCustomActive ? " is-active" : ""}`,
		attr: {
			"aria-label": "Custom color",
			title: isCustomActive ? `Custom color (${options.selectedColor})` : "Custom color"
		}
	});
	if (isCustomActive && options.selectedColor) {
		customLabel.style.setProperty("--deck-custom-hex", options.selectedColor);
	}
	customLabel.addEventListener("click", (event) => {
		event.stopPropagation();
	});

	const colorInput = customLabel.createEl("input", {
		cls: "deck-color-custom-input",
		attr: {
			type: "color",
			value: isCustomActive && options.selectedColor ? options.selectedColor : "#7c3aed"
		}
	});
	colorInput.addEventListener("change", (event) => {
		event.stopPropagation();
		const chosen = colorInput.value.toLowerCase();
		if (!isHexCanvasColor(chosen)) {
			throw new Error(`Invalid custom hex color selected: "${chosen}"`);
		}
		options.onSelect(chosen);
	});

	return wrapper;
}

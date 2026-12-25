import { CanvasColor, PresetCanvasColor } from "./types";

export interface CanvasColorPreset {
	id: PresetCanvasColor;
	name: string;
	cssRgbVar: string;
}

export const CANVAS_COLOR_PRESETS: readonly CanvasColorPreset[] = [
	{ id: "1", name: "Red", cssRgbVar: "var(--color-red-rgb)" },
	{ id: "2", name: "Orange", cssRgbVar: "var(--color-orange-rgb)" },
	{ id: "3", name: "Yellow", cssRgbVar: "var(--color-yellow-rgb)" },
	{ id: "4", name: "Green", cssRgbVar: "var(--color-green-rgb)" },
	{ id: "5", name: "Cyan", cssRgbVar: "var(--color-cyan-rgb)" },
	{ id: "6", name: "Purple", cssRgbVar: "var(--color-purple-rgb)" }
];

const PRESET_RGB_MAP: Record<PresetCanvasColor, string> = {
	"1": "var(--color-red-rgb)",
	"2": "var(--color-orange-rgb)",
	"3": "var(--color-yellow-rgb)",
	"4": "var(--color-green-rgb)",
	"5": "var(--color-cyan-rgb)",
	"6": "var(--color-purple-rgb)"
};

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function isPresetCanvasColor(value: string): value is PresetCanvasColor {
	return Object.prototype.hasOwnProperty.call(PRESET_RGB_MAP, value);
}

export function isHexCanvasColor(value: string): value is `#${string}` {
	return HEX_COLOR_PATTERN.test(value);
}

export function isValidCanvasColor(value: unknown): value is CanvasColor {
	if (typeof value !== "string") {
		return false;
	}
	return isPresetCanvasColor(value) || isHexCanvasColor(value);
}

export function hexToRgbTriplet(hex: string): string {
	if (!isHexCanvasColor(hex)) {
		throw new Error(`Invalid hex color: "${hex}"`);
	}
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	return `${r}, ${g}, ${b}`;
}

export function resolveCanvasColorRgb(color: CanvasColor): string {
	if (isPresetCanvasColor(color)) {
		return PRESET_RGB_MAP[color];
	}
	if (isHexCanvasColor(color)) {
		return hexToRgbTriplet(color);
	}
	throw new Error(`Unsupported canvas color: "${String(color)}"`);
}

export function resolveCanvasColorCss(color: CanvasColor): string {
	return `rgb(${resolveCanvasColorRgb(color)})`;
}

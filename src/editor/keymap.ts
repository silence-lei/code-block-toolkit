import { keymap, type EditorView } from '@codemirror/view';
import { Compartment, EditorSelection, type Extension } from '@codemirror/state';
import type CodeBlockToolkitPlugin from '../main';
import { findCodeBlockAt } from '../code-blocks';

export const DEFAULT_HOTKEY = 'Mod-a';

const MODIFIER_ALIASES: Record<string, string> = {
	mod: 'Mod',
	ctrl: 'Ctrl',
	control: 'Ctrl',
	c: 'Ctrl',
	cmd: 'Cmd',
	meta: 'Cmd',
	m: 'Cmd',
	alt: 'Alt',
	a: 'Alt',
	shift: 'Shift',
	s: 'Shift',
};

const NAMED_KEYS = new Set([
	' ',
	'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Insert',
	'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
	'Home', 'End', 'PageUp', 'PageDown',
	'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
]);

/**
 * Validate and canonicalise a CodeMirror-style key binding.
 * Returns `null` when the value cannot be used as a keymap entry.
 */
export function normalizeHotkey(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;

	const parts = trimmed.split(/-(?!$)/);
	const keyPart = parts.pop();
	if (!keyPart) return null;

	const modifiers: string[] = [];
	for (const part of parts) {
		const normalized = MODIFIER_ALIASES[part.toLowerCase()];
		if (!normalized) return null;
		if (!modifiers.includes(normalized)) modifiers.push(normalized);
	}
	if (modifiers.length > 4) return null;

	let key = keyPart;
	if (key === 'Space') key = ' ';
	else if (/^[A-Za-z]$/.test(key)) {
		// CodeMirror reports shifted letters in uppercase.
		key = modifiers.includes('Shift') ? key.toUpperCase() : key.toLowerCase();
	} else if (/^[\x21-\x7E]$/.test(key) && key !== '-') {
		// Single printable punctuation key.
	} else if (!NAMED_KEYS.has(key)) return null;

	return [...modifiers, key].join('-');
}

/**
 * Smart select: code content → whole code block → (falls through to Obsidian's
 * default select-all when the whole block is already selected).
 */
export function createSmartSelectBinding(plugin: CodeBlockToolkitPlugin): Extension {
	const hotkey = normalizeHotkey(plugin.settings.smartSelectHotkey) ?? DEFAULT_HOTKEY;
	return keymap.of([{
		key: hotkey,
		run: (view: EditorView): boolean => {
			if (!plugin.settings.enableSmartSelect) return false;

			const state = view.state;
			const selection = state.selection.main;
			const block = findCodeBlockAt(state, selection.from);
			if (!block || block.contentFrom >= block.contentTo) return false;

			const contentSelected = selection.from === block.contentFrom && selection.to === block.contentTo;
			const blockSelected = selection.from === block.from && selection.to === block.to;

			if (!contentSelected && !blockSelected) {
				view.dispatch({
					selection: EditorSelection.create([
						EditorSelection.range(block.contentFrom, block.contentTo),
					]),
				});
				return true;
			}
			if (contentSelected && !blockSelected) {
				view.dispatch({
					selection: EditorSelection.create([
						EditorSelection.range(block.from, block.to),
					]),
				});
				return true;
			}
			return false;
		},
	}]);
}

/** Compartment holder so the hotkey can be reconfigured without reloading Obsidian. */
export function createSmartSelectCompartment(plugin: CodeBlockToolkitPlugin): {
	compartment: Compartment;
	extension: Extension;
} {
	const compartment = new Compartment();
	return { compartment, extension: compartment.of(createSmartSelectBinding(plugin)) };
}

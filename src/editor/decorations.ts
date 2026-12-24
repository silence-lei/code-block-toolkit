import { Notice } from 'obsidian';
import {
	Decoration,
	EditorView,
	WidgetType,
	type DecorationSet,
} from '@codemirror/view';
import {
	StateEffect,
	StateField,
	type EditorState,
	type Extension,
	type Range,
	type Transaction,
} from '@codemirror/state';
import type CodeBlockToolkitPlugin from '../main';
import {
	buildCopyText,
	codeBlockField,
	findCodeBlockByLine,
	getCodeBlocks,
	getContentLineCount,
} from '../code-blocks';
import { foldSummary, t } from '../i18n';
import type { CodeBlockInfo, CopyMode, FoldEffect } from '../types';

/** Toggle the folded state of the code block whose opening fence starts at `from`. */
export const foldEffect = StateEffect.define<FoldEffect>();
/** Force a full decoration refresh after settings change. */
export const refreshDecorationsEffect = StateEffect.define<void>();

/** Set of document offsets of folded opening fences, remapped across edits. */
export const foldState = StateField.define<Set<number>>({
	create: () => new Set<number>(),
	update(value, transaction) {
		let next = new Set(value);
		if (transaction.docChanged) {
			const mapped = new Set<number>();
			for (const position of value) mapped.add(transaction.changes.mapPos(position));
			const validStarts = new Set(getCodeBlocks(transaction.state).map((block) => block.from));
			next = new Set([...mapped].filter((position) => validStarts.has(position)));
		}
		for (const effect of transaction.effects) {
			if (!effect.is(foldEffect)) continue;
			if (effect.value.folded) next.add(effect.value.from);
			else next.delete(effect.value.from);
		}
		return next;
	},
});

async function writeClipboard(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// Fall through to the selection-based fallback below.
	}

	try {
		const textarea = createEl('textarea') as HTMLTextAreaElement;
		textarea.value = text;
		textarea.readOnly = true;
		textarea.style.position = 'fixed';
		textarea.style.top = '-9999px';
		textarea.style.opacity = '0';
		document.body.appendChild(textarea);
		let copied = false;
		try {
			textarea.select();
			copied = document.execCommand('copy');
		} finally {
			textarea.remove();
		}
		return copied;
	} catch {
		return false;
	}
}

class LineNumberWidget extends WidgetType {
	constructor(private readonly lineNum: number) {
		super();
	}

	toDOM(): HTMLElement {
		const element = createEl('span');
		element.className = 'cbt-line-number';
		element.textContent = String(this.lineNum);
		element.contentEditable = 'false';
		return element;
	}

	eq(other: WidgetType): boolean {
		return other instanceof LineNumberWidget && this.lineNum === other.lineNum;
	}
}

/** Forces a visible gap after an expanded code block. */
class BlockSpacerWidget extends WidgetType {
	toDOM(): HTMLElement {
		const element = createEl('div');
		element.className = 'cbt-block-spacer';
		return element;
	}

	eq(other: WidgetType): boolean {
		return other instanceof BlockSpacerWidget;
	}

	get estimatedHeight(): number {
		return 12;
	}
}

/**
 * Header rendered before the opening fence: fold arrow, language label and
 * line count (when folded), and the copy button.
 */
class HeaderWidget extends WidgetType {
	constructor(
		private readonly lineNumber: number,
		private readonly isFolded: boolean,
		private readonly language: string,
		private readonly lineCount: number,
		private readonly clickToEdit: boolean,
		private readonly enableFolding: boolean,
		private readonly showCopyButton: boolean,
		private readonly copyMode: CopyMode,
	) {
		super();
	}

	toDOM(view: EditorView): HTMLElement {
		const wrap = createEl('span');
		wrap.className = 'cbt-header-wrap'
			+ (this.clickToEdit && this.enableFolding ? ' is-editable' : '');

		if (this.enableFolding) {
			const indicator = createEl('span');
			indicator.className = 'cbt-fold-indicator' + (this.isFolded ? ' is-folded' : '');
			indicator.contentEditable = 'false';
			const arrow = createEl('span');
			arrow.className = 'cbt-fold-arrow';
			indicator.appendChild(arrow);
			wrap.appendChild(indicator);

			indicator.addEventListener('click', (event) => {
				event.stopPropagation();
				event.preventDefault();
				const line = view.state.doc.line(this.lineNumber);
				view.dispatch({
					effects: foldEffect.of({ from: line.from, folded: !this.isFolded }),
				});
			});
		}

		if (this.isFolded && this.enableFolding) {
			const label = createEl('span');
			label.className = 'cbt-lang-label';
			label.textContent = this.language || 'text';
			label.contentEditable = 'false';
			label.title = t('editLanguageTitle');
			wrap.appendChild(label);

			label.addEventListener('click', (event) => {
				event.stopPropagation();
				event.preventDefault();
				if (!this.clickToEdit) return;

				const line = view.state.doc.line(this.lineNumber);
				view.dispatch({ effects: foldEffect.of({ from: line.from, folded: false }) });

				const currentLine = view.state.doc.line(this.lineNumber);
				const fence = currentLine.text.match(/^(\s*)(`{3,}|~{3,})/);
				if (!fence) return;
				const infoStart = currentLine.from + fence[0].length;
				const cursor = this.language ? infoStart + this.language.length : infoStart;
				view.dispatch({ selection: { anchor: cursor, head: cursor } });
			});

			const summary = createEl('span');
			summary.className = 'cbt-fold-summary';
			summary.textContent = foldSummary(this.lineCount);
			summary.contentEditable = 'false';
			wrap.appendChild(summary);
		}

		if (this.showCopyButton) {
			const button = createEl('span');
			button.className = 'cbt-copy-btn';
			button.setAttribute('aria-label', t('copyButtonAria'));
			button.contentEditable = 'false';
			const copyIcon = createEl('span');
			copyIcon.className = 'cbt-copy-icon';
			button.appendChild(copyIcon);
			const checkIcon = createEl('span');
			checkIcon.className = 'cbt-check-icon';
			button.appendChild(checkIcon);
			wrap.appendChild(button);

			button.addEventListener('click', (event) => {
				event.stopPropagation();
				event.preventDefault();
				void this.handleCopy(view, button);
			});
		}

		return wrap;
	}

	private async handleCopy(view: EditorView, button: HTMLElement): Promise<void> {
		const block = findCodeBlockByLine(view.state, this.lineNumber);
		if (!block) return;
		const text = buildCopyText(view.state, block, this.copyMode);
		const copied = await writeClipboard(text);
		if (copied) {
			button.addClass('is-success');
			window.setTimeout(() => button.removeClass('is-success'), 2000);
			new Notice(t('copySuccess'));
		} else {
			new Notice(t('copyFailed'));
		}
	}

	eq(other: WidgetType): boolean {
		return other instanceof HeaderWidget
			&& this.lineNumber === other.lineNumber
			&& this.isFolded === other.isFolded
			&& this.language === other.language
			&& this.lineCount === other.lineCount
			&& this.clickToEdit === other.clickToEdit
			&& this.enableFolding === other.enableFolding
			&& this.showCopyButton === other.showCopyButton
			&& this.copyMode === other.copyMode;
	}
}

function buildDecorationsForBlocks(
	state: EditorState,
	plugin: CodeBlockToolkitPlugin,
	blocks: CodeBlockInfo[],
): Range<Decoration>[] {
	const settings = plugin.settings;
	const foldingEnabled = settings.enableCodeFolding;
	const decorations: Range<Decoration>[] = [];
	const folded = (foldingEnabled ? state.field(foldState, false) : undefined) ?? new Set<number>();

	for (const block of blocks) {
		const isFolded = folded.has(block.from);
		const openingLine = state.doc.line(block.startFenceLine);

		if (foldingEnabled || settings.showCopyButton) {
			const header = Decoration.widget({
				widget: new HeaderWidget(
					block.startFenceLine,
					isFolded,
					block.language,
					getContentLineCount(state, block),
					settings.clickToEditLanguage,
					foldingEnabled,
					settings.showCopyButton,
					settings.copyMode,
				),
				side: -1,
			});
			decorations.push(header.range(openingLine.from));
		}

		if (!isFolded) {
			const spacer = Decoration.widget({ widget: new BlockSpacerWidget(), side: 1, block: true });
			decorations.push(spacer.range(state.doc.line(block.endFenceLine).to));
		}

		let lineCounter = 1;
		for (let lineNo = block.startFenceLine + 1; lineNo < block.endFenceLine; lineNo++) {
			const line = state.doc.line(lineNo);
			if (isFolded) {
				decorations.push(
					Decoration.line({ attributes: { class: 'cbt-folded-content' } }).range(line.from),
				);
			} else if (settings.showLineNumbers) {
				decorations.push(
					Decoration.widget({ widget: new LineNumberWidget(lineCounter), side: -1 }).range(line.from),
				);
			}
			lineCounter++;
		}

		if (isFolded) {
			decorations.push(
				Decoration.line({ attributes: { class: 'cbt-code-block-folded' } }).range(openingLine.from),
			);
			const closingLine = state.doc.line(block.endFenceLine);
			decorations.push(
				Decoration.line({ attributes: { class: 'cbt-folded-content' } }).range(closingLine.from),
			);
		}
	}

	return decorations;
}

interface RangeBoundary {
	from: number;
	to: number;
}

function mergeRanges(ranges: RangeBoundary[]): RangeBoundary[] {
	const sorted = [...ranges].sort((a, b) => a.from - b.from);
	const merged: RangeBoundary[] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
		else merged.push({ ...range });
	}
	return merged;
}

/**
 * Rebuild only the decorations of code blocks touched by a transaction;
 * selection-only transactions reuse the previous DecorationSet untouched.
 */
function updateDecorations(
	value: DecorationSet,
	transaction: Transaction,
	plugin: CodeBlockToolkitPlugin,
): DecorationSet {
	const state = transaction.state;
	const doc = state.doc;
	const foldEffects: StateEffect<FoldEffect>[] = [];
	for (const effect of transaction.effects) {
		if (effect.is(foldEffect)) foldEffects.push(effect);
	}
	const forceRefresh = transaction.effects.some((effect) => effect.is(refreshDecorationsEffect));
	if (!transaction.docChanged && !forceRefresh && foldEffects.length === 0) return value;

	const mapped = transaction.docChanged ? value.map(transaction.changes) : value;
	const blocks = getCodeBlocks(state);
	const ranges: RangeBoundary[] = [];
	const affected = new Map<number, CodeBlockInfo>();

	if (forceRefresh) {
		ranges.push({ from: 0, to: doc.length });
	} else {
		if (transaction.docChanged) {
			transaction.changes.iterChanges((_fromA, _toA, fromB, toB) => {
				ranges.push({
					from: Math.max(0, fromB - 1),
					to: Math.min(doc.length, toB + 1),
				});
			});
		}
		for (const effect of foldEffects) {
			const position = transaction.docChanged
				? transaction.changes.mapPos(effect.value.from)
				: effect.value.from;
			ranges.push({
				from: Math.max(0, position - 1),
				to: Math.min(doc.length, position + 1),
			});
		}
	}

	// Expand every dirty range to whole code blocks, including the neighbouring
	// block whose header widget sits on the boundary of the dirty range.
	for (let index = 0; index < ranges.length; index++) {
		const range = ranges[index];
		for (const block of blocks) {
			if (block.to < range.from || block.from > range.to) continue;
			if (!affected.has(block.from)) {
				affected.set(block.from, block);
				ranges.push({
					from: Math.max(0, block.from - 1),
					to: Math.min(doc.length, block.to + 1),
				});
			}
		}
	}

	const merged = mergeRanges(ranges);
	if (merged.length === 0) return mapped;

	const additions = buildDecorationsForBlocks(state, plugin, [...affected.values()]);
	const isDirty = (from: number, to: number): boolean =>
		merged.some((range) => from <= range.to && to >= range.from);

	return mapped.update({
		filter: (from, to) => !isDirty(from, to),
		filterFrom: merged[0].from,
		filterTo: merged[merged.length - 1].to,
		add: additions,
		sort: true,
	});
}

export function createDecorationsExtension(plugin: CodeBlockToolkitPlugin): Extension[] {
	const decorationField = StateField.define<DecorationSet>({
		create: (state) => {
			const decorations: Range<Decoration>[] = [];
			for (const block of getCodeBlocks(state)) {
				decorations.push(...buildDecorationsForBlocks(state, plugin, [block]));
			}
			return Decoration.set(decorations, true);
		},
		update: (value, transaction) => updateDecorations(value, transaction, plugin),
		provide: (field) => EditorView.decorations.from(field),
	});
	return [codeBlockField, foldState, decorationField];
}

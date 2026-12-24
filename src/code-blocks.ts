import { StateField, type EditorState, type Line } from '@codemirror/state';
import type { CodeBlockInfo, CopyMode, FenceInfo, FenceTrigger } from './types';

/** Matches an opening/closing fence line: indentation, fence characters, info string. */
const FENCE_LINE = /^(\s*)(`{3,}|~{3,})(.*)$/;
/** Matches `title="..."`, `filename='...'` or `title=plain` in an info string. */
const TITLE_DIRECTIVE = /(?:^|\s)(?:title|filename)=(?:"([^"]+)"|'([^']+)'|([^\s]+))/i;

export function parseFenceLine(line: Line): FenceInfo | null {
	const match = line.text.match(FENCE_LINE);
	if (!match) return null;
	return {
		indent: match[1].length,
		fence: match[2],
		info: match[3].trim(),
	};
}

/** Split an info string into its language token and optional title directive. */
export function parseInfoString(info: string): { language: string; title: string | null } {
	const trimmed = info.trim();
	if (!trimmed) return { language: '', title: null };

	const separator = trimmed.search(/\s/);
	const language = separator === -1 ? trimmed : trimmed.slice(0, separator);
	const rest = separator === -1 ? '' : trimmed.slice(separator + 1);
	const titleMatch = rest.match(TITLE_DIRECTIVE);
	const title = titleMatch
		? (titleMatch[1] ?? titleMatch[2] ?? titleMatch[3] ?? null)
		: null;

	return { language, title };
}

/**
 * A closing fence uses the same character and at least as many fence marks as
 * its opening fence, is not indented further, and carries no info string.
 * Shorter fences or fences of another character are code content, not closers.
 */
function matchesClosingFence(info: FenceInfo, opening: FenceInfo): boolean {
	return info.indent <= opening.indent
		&& info.fence[0] === opening.fence[0]
		&& info.fence.length >= opening.fence.length
		&& info.info.length === 0;
}

/** Only top-level (unindented) fences are treated as code blocks. */
export function isOpeningFence(line: Line): boolean {
	const info = parseFenceLine(line);
	return info ? info.indent === 0 : false;
}

export function isClosingFence(line: Line, openingFence: string, indent: number): boolean {
	const info = parseFenceLine(line);
	if (!info) return false;
	return matchesClosingFence(info, { indent, fence: openingFence, info: '' });
}

/**
 * Scan the document once for fenced code blocks. Each opening fence is paired
 * with the first later fence of the same character that is at least as long and
 * has no info string; an unclosed fence extends to the end of the document.
 */
export function findAllCodeBlocks(state: EditorState): CodeBlockInfo[] {
	const blocks: CodeBlockInfo[] = [];
	const doc = state.doc;
	const totalLines = doc.lines;
	let lineNo = 1;

	while (lineNo <= totalLines) {
		const startLine = doc.line(lineNo);
		const opening = parseFenceLine(startLine);

		if (opening && opening.indent === 0) {
			let closingLineNo = -1;
			for (let cursor = lineNo + 1; cursor <= totalLines; cursor++) {
				const info = parseFenceLine(doc.line(cursor));
				if (info && matchesClosingFence(info, opening)) {
					closingLineNo = cursor;
					break;
				}
			}

			const closed = closingLineNo !== -1;
			const endLineNo = closed ? closingLineNo : totalLines;
			const endLine = doc.line(endLineNo);
			const contentFrom = Math.min(startLine.to + 1, doc.length);
			const contentToLimit = closed ? endLine.from - 1 : endLine.to;
			const contentTo = Math.max(contentFrom, contentToLimit);
			const { language, title } = parseInfoString(opening.info);

			blocks.push({
				from: startLine.from,
				to: endLine.to,
				startFenceLine: lineNo,
				endFenceLine: endLineNo,
				contentFrom,
				contentTo,
				language,
				rawInfo: opening.info,
				title,
				indent: opening.indent,
				closed,
			});

			lineNo = closed ? closingLineNo + 1 : totalLines + 1;
			continue;
		}
		lineNo++;
	}
	return blocks;
}

/**
 * Cached code-block ranges for the current document. Recomputed only when the
 * document changes; every other consumer reads the cached array instead of
 * rescanning the document on each transaction or widget update.
 */
export const codeBlockField = StateField.define<CodeBlockInfo[]>({
	create: (state) => findAllCodeBlocks(state),
	update: (value, transaction) =>
		transaction.docChanged ? findAllCodeBlocks(transaction.state) : value,
});

export function getCodeBlocks(state: EditorState): CodeBlockInfo[] {
	return state.field(codeBlockField, false) ?? findAllCodeBlocks(state);
}

/** Binary search for the block containing `pos` (ranges are sorted and disjoint). */
export function findCodeBlockAt(state: EditorState, pos: number): CodeBlockInfo | null {
	const blocks = getCodeBlocks(state);
	let low = 0;
	let high = blocks.length - 1;
	let candidate = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if (blocks[mid].from <= pos) {
			candidate = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	if (candidate >= 0 && pos <= blocks[candidate].to) return blocks[candidate];
	return null;
}

/** Binary search for the block spanning `lineNumber`. */
export function findCodeBlockByLine(state: EditorState, lineNumber: number): CodeBlockInfo | null {
	const blocks = getCodeBlocks(state);
	let low = 0;
	let high = blocks.length - 1;
	let candidate = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if (blocks[mid].startFenceLine <= lineNumber) {
			candidate = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	if (candidate >= 0 && lineNumber <= blocks[candidate].endFenceLine) return blocks[candidate];
	return null;
}

export function extractCodeContent(state: EditorState, block: CodeBlockInfo): string {
	if (block.contentFrom >= block.contentTo) return '';
	return state.doc.sliceString(block.contentFrom, block.contentTo);
}

/** Build the text that the copy button should write to the clipboard. */
export function buildCopyText(state: EditorState, block: CodeBlockInfo, mode: CopyMode): string {
	const code = extractCodeContent(state, block);
	if (mode === 'code') return code;

	const opening = state.doc.line(block.startFenceLine).text;
	const closing = block.closed ? `\n${state.doc.line(block.endFenceLine).text}` : '';
	return `${opening}\n${code}${closing}`;
}

export function isInCodeBlockContent(state: EditorState, pos: number): boolean {
	const block = findCodeBlockAt(state, pos);
	return block ? pos >= block.contentFrom && pos <= block.contentTo : false;
}

export function isInCodeBlock(state: EditorState, pos: number): boolean {
	return findCodeBlockAt(state, pos) !== null;
}

export function getLineNumber(state: EditorState, pos: number): number {
	return state.doc.lineAt(pos).number;
}

export function isEndFenceLine(state: EditorState, lineNumber: number): boolean {
	return getCodeBlocks(state).some((block) => block.closed && block.endFenceLine === lineNumber);
}

export function getContentLineCount(state: EditorState, block: CodeBlockInfo): number {
	if (block.contentFrom >= block.contentTo) return 0;
	return state.doc.lineAt(block.contentTo).number
		- state.doc.lineAt(block.contentFrom).number + 1;
}

/**
 * Determine whether the cursor sits on an opening fence line after the fence
 * characters, which is where language autocomplete should be offered.
 */
export function isAtFenceTrigger(state: EditorState, pos: number): FenceTrigger {
	const inactive: FenceTrigger = { isTrigger: false, query: '', from: pos, to: pos };
	const line = state.doc.lineAt(pos);
	const fence = parseFenceLine(line);
	if (!fence || fence.indent > 0) return inactive;
	if (isEndFenceLine(state, line.number)) return inactive;

	const from = line.from + fence.fence.length + fence.indent;
	if (pos < from) return inactive;

	return {
		isTrigger: true,
		query: state.doc.sliceString(from, pos).trim(),
		from,
		to: pos,
	};
}

import {
	EditorSuggest,
	type Editor,
	type EditorPosition,
	type EditorSuggestContext,
	type EditorSuggestTriggerInfo,
	type TFile,
} from 'obsidian';
import type CodeBlockToolkitPlugin from './main';
import { COMMON_LANGUAGES } from './common-languages';
import { isAtFenceTrigger } from './code-blocks';
import { t } from './i18n';
import { buildLanguageList, EMPTY_QUERY_LIMIT, getMatches, sortByUsage } from './languages';
import type { EditorWithCm, LanguageSuggestion, SuggestionMatch } from './types';

/** Paint matched characters as DOM text nodes using Obsidian's element helpers. */
function renderHighlighted(container: HTMLElement, text: string, highlights: number[]): void {
	const marked = new Set(highlights);
	let buffer = '';
	let bufferIsHighlighted = false;

	const flush = (): void => {
		if (!buffer) return;
		const span = container.createSpan();
		if (bufferIsHighlighted) span.addClass('cbt-suggest-highlight');
		span.setText(buffer);
		buffer = '';
	};

	for (let index = 0; index < text.length; index++) {
		const isHighlighted = marked.has(index);
		if (isHighlighted !== bufferIsHighlighted) {
			flush();
			bufferIsHighlighted = isHighlighted;
		}
		buffer += text[index];
	}
	flush();
}

export class LanguageSuggest extends EditorSuggest<SuggestionMatch> {
	private allSuggestions: LanguageSuggestion[] = [];

	constructor(private readonly plugin: CodeBlockToolkitPlugin) {
		super(plugin.app);
		this.updateSuggestions();
	}

	updateSuggestions(): void {
		this.allSuggestions = sortByUsage(
			buildLanguageList(this.plugin.settings.customLanguages),
			this.plugin.languageUsage,
		);
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		const view = (editor as EditorWithCm).cm;
		if (!view) return null;
		const offset = editor.posToOffset(cursor);
		const trigger = isAtFenceTrigger(view.state, offset);
		if (!trigger.isTrigger) return null;
		return {
			start: editor.offsetToPos(trigger.from),
			end: editor.offsetToPos(trigger.to),
			query: trigger.query,
		};
	}

	getSuggestions(context: EditorSuggestContext): SuggestionMatch[] {
		const usage = this.plugin.languageUsage;
		const query = context.query.trim().toLowerCase();
		if (query) return getMatches(query, this.allSuggestions, usage).slice(0, EMPTY_QUERY_LIMIT);

		let source: LanguageSuggestion[];
		if (this.plugin.settings.showAllLanguagesByDefault) {
			source = this.allSuggestions;
		} else {
			const seen = new Set<string>();
			source = [];
			for (const item of this.allSuggestions) {
				const key = item.identifier.toLowerCase();
				const isRecent = (usage[key] ?? 0) > 0;
				if ((isRecent || COMMON_LANGUAGES.has(key)) && !seen.has(key)) {
					seen.add(key);
					source.push(item);
				}
			}
		}
		return source.slice(0, EMPTY_QUERY_LIMIT).map((item) => ({ item, score: 0, highlights: [] }));
	}

	renderSuggestion(match: SuggestionMatch, el: HTMLElement): void {
		const item = match.item;
		const row = el.createDiv({ cls: 'cbt-suggest-item' });
		row.createDiv({ cls: `cbt-suggest-badge ${item.colorClass}` }).setText(item.abbreviation);
		renderHighlighted(row.createDiv({ cls: 'cbt-suggest-name' }), item.name, match.highlights);
		if (item.isCustom) row.createDiv({ cls: 'cbt-suggest-custom' }).setText(t('custom'));
	}

	selectSuggestion(match: SuggestionMatch, _evt: MouseEvent | KeyboardEvent): void {
		const context = this.context;
		if (!context) return;
		const editor = context.editor;
		editor.replaceRange(match.item.identifier, context.start, context.end);
		const line = editor.getLine(context.start.line);
		editor.setCursor({ line: context.start.line, ch: line.length });
		this.plugin.recordLanguageUse(match.item.identifier);
		this.close();
	}
}

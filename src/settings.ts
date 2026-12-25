import {
	App,
	Modal,
	Notice,
	PluginSettingTab,
	Setting,
	type SettingDefinitionItem,
} from 'obsidian';
import type CodeBlockToolkitPlugin from './main';
import { normalizeHotkey } from './editor/keymap';
import { currentLocale, t } from './i18n';
import type { StringKey } from './strings';
import type { CodeBlockToolkitSettings, CustomLanguage } from './types';

export const DEFAULT_SETTINGS: CodeBlockToolkitSettings = {
	showAllLanguagesByDefault: true,
	enableSmartSelect: true,
	showCopyButton: true,
	showLineNumbers: false,
	enableCodeFolding: true,
	smartSelectHotkey: 'Mod-a',
	clickToEditLanguage: false,
	copyMode: 'code',
	customLanguages: [],
};

/** Keys whose change requires rebuilding editor decorations. */
const EXTENSION_KEYS = new Set([
	'showCopyButton',
	'showLineNumbers',
	'enableCodeFolding',
	'clickToEditLanguage',
	'copyMode',
]);

/** Obsidian-style confirmation instead of a blocking native dialog. */
class ResetConfirmationModal extends Modal {
	constructor(app: App, private readonly onConfirm: () => Promise<void>) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const zh = currentLocale() === 'zh';
		contentEl.createEl('p', { text: t('customLangResetConfirm') });
		new Setting(contentEl)
			.addButton((button) => button
				.setButtonText(zh ? '取消' : 'Cancel')
				.onClick(() => this.close()))
			.addButton((button) => button
				.setButtonText(zh ? '确定' : t('customLangReset'))
				.setWarning()
				.onClick(async () => {
					this.close();
					await this.onConfirm();
				}));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

interface ImportedLanguage {
	identifier?: unknown;
	abbreviation?: unknown;
}

export class CodeBlockToolkitSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: CodeBlockToolkitPlugin) {
		super(app, plugin);
	}

	/** Declarative definitions used by Obsidian 1.13.0+ for rendering and settings search. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				name: t('settingShowAllLanguages'),
				desc: t('settingShowAllLanguagesDesc'),
				control: {
					type: 'toggle',
					key: 'showAllLanguagesByDefault',
					defaultValue: DEFAULT_SETTINGS.showAllLanguagesByDefault,
				},
			},
			{
				name: t('settingEnableSmartSelect'),
				desc: t('settingEnableSmartSelectDesc'),
				control: {
					type: 'toggle',
					key: 'enableSmartSelect',
					defaultValue: DEFAULT_SETTINGS.enableSmartSelect,
				},
			},
			{
				name: t('settingShowCopyButton'),
				desc: t('settingShowCopyButtonDesc'),
				control: {
					type: 'toggle',
					key: 'showCopyButton',
					defaultValue: DEFAULT_SETTINGS.showCopyButton,
				},
			},
			{
				name: t('settingShowLineNumbers'),
				desc: t('settingShowLineNumbersDesc'),
				control: {
					type: 'toggle',
					key: 'showLineNumbers',
					defaultValue: DEFAULT_SETTINGS.showLineNumbers,
				},
			},
			{
				name: t('settingEnableFolding'),
				desc: t('settingEnableFoldingDesc'),
				control: {
					type: 'toggle',
					key: 'enableCodeFolding',
					defaultValue: DEFAULT_SETTINGS.enableCodeFolding,
				},
			},
			{
				name: t('settingClickToEditLang'),
				desc: t('settingClickToEditLangDesc'),
				control: {
					type: 'toggle',
					key: 'clickToEditLanguage',
					defaultValue: DEFAULT_SETTINGS.clickToEditLanguage,
				},
			},
			{
				name: t('settingSmartSelectHotkey'),
				desc: t('settingSmartSelectHotkeyDesc'),
				control: {
					type: 'text',
					key: 'smartSelectHotkey',
					defaultValue: DEFAULT_SETTINGS.smartSelectHotkey,
					validate: (value: string) =>
						normalizeHotkey(value) ? '' : t('settingSmartSelectHotkeyInvalid'),
				},
			},
			{
				name: t('settingCopyMode'),
				desc: t('settingCopyModeDesc'),
				control: {
					type: 'dropdown',
					key: 'copyMode',
					defaultValue: DEFAULT_SETTINGS.copyMode,
					options: {
						code: t('copyModeCode'),
						'with-fences': t('copyModeWithFences'),
					},
				},
			},
			{
				name: t('customLangTitle'),
				desc: t('customLangDesc'),
				render: (_setting, group) => {
					this.renderCustomLanguages(group.listEl, () => this.update(), false);
				},
			},
		];
	}

	getControlValue(key: string): unknown {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		return settings[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		settings[key] = key === 'smartSelectHotkey'
			? (normalizeHotkey(String(value)) ?? DEFAULT_SETTINGS.smartSelectHotkey)
			: value;
		await this.plugin.saveSettings();
		if (key === 'smartSelectHotkey') {
			this.plugin.reconfigureSmartSelect();
		} else if (EXTENSION_KEYS.has(key)) {
			this.plugin.refreshExtensions();
		}
	}

	/** Imperative fallback for Obsidian versions older than 1.13.0. */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		const toggleKeys: Array<[keyof CodeBlockToolkitSettings, StringKey, StringKey]> = [
			['showAllLanguagesByDefault', 'settingShowAllLanguages', 'settingShowAllLanguagesDesc'],
			['enableSmartSelect', 'settingEnableSmartSelect', 'settingEnableSmartSelectDesc'],
			['showCopyButton', 'settingShowCopyButton', 'settingShowCopyButtonDesc'],
			['showLineNumbers', 'settingShowLineNumbers', 'settingShowLineNumbersDesc'],
			['enableCodeFolding', 'settingEnableFolding', 'settingEnableFoldingDesc'],
			['clickToEditLanguage', 'settingClickToEditLang', 'settingClickToEditLangDesc'],
		];
		for (const [key, nameKey, descKey] of toggleKeys) {
			new Setting(containerEl)
				.setName(t(nameKey))
				.setDesc(t(descKey))
				.addToggle((toggle) => toggle
					.setValue(Boolean(this.plugin.settings[key]))
					.onChange(async (value) => {
						await this.setControlValue(key, value);
					}));
		}

		const hotkeyError = containerEl.createDiv({ cls: 'cbt-setting-error' });
		hotkeyError.setText(t('settingSmartSelectHotkeyInvalid'));
		hotkeyError.hide();
		new Setting(containerEl)
			.setName(t('settingSmartSelectHotkey'))
			.setDesc(t('settingSmartSelectHotkeyDesc'))
			.addText((text) => text
				.setValue(this.plugin.settings.smartSelectHotkey)
				.onChange((value) => {
					const normalized = normalizeHotkey(value);
					if (!normalized) {
						text.inputEl.addClass('is-invalid');
						hotkeyError.show();
						return;
					}
					text.inputEl.removeClass('is-invalid');
					hotkeyError.hide();
					void this.setControlValue('smartSelectHotkey', normalized);
				}));

		new Setting(containerEl)
			.setName(t('settingCopyMode'))
			.setDesc(t('settingCopyModeDesc'))
			.addDropdown((dropdown) => dropdown
				.addOption('code', t('copyModeCode'))
				.addOption('with-fences', t('copyModeWithFences'))
				.setValue(this.plugin.settings.copyMode)
				.onChange((value) => {
					void this.setControlValue('copyMode', value);
				}));

		this.renderCustomLanguages(containerEl, () => this.display(), true);
	}

	private renderCustomLanguages(
		containerEl: HTMLElement,
		refresh: () => void,
		includeHeading: boolean,
	): void {
		if (includeHeading) {
			new Setting(containerEl).setName(t('customLangTitle')).setHeading();
			containerEl.createEl('p', { text: t('customLangDesc') });
		}

		const addSection = containerEl.createDiv();
		let identifier = '';
		let abbreviation = '';

		new Setting(addSection)
			.setName(t('customLangIdentifier'))
			.addText((text) => text
				.setPlaceholder(t('customLangIdentifierPlaceholder'))
				.onChange((value) => { identifier = value.trim().toLowerCase(); }));

		new Setting(addSection)
			.setName(t('customLangAbbr'))
			.addText((text) => text
				.setPlaceholder(t('customLangAbbrPlaceholder'))
				.onChange((value) => { abbreviation = value.trim().toUpperCase().slice(0, 3); }));

		new Setting(addSection)
			.addButton((button) => button
				.setButtonText(t('customLangAdd'))
				.setCta()
				.onClick(async () => {
					if (!identifier) return;
					const exists = this.plugin.settings.customLanguages.some(
						(item) => item.identifier.toLowerCase() === identifier,
					);
					if (exists) return;
					this.plugin.settings.customLanguages.push({
						identifier,
						abbreviation: abbreviation || undefined,
					});
					await this.plugin.saveSettings();
					this.plugin.updateLanguageSuggestions();
					refresh();
				}));

		new Setting(containerEl).setName(t('customLangList')).setHeading();
		const list = containerEl.createDiv();
		const languages = this.plugin.settings.customLanguages;

		if (languages.length === 0) {
			list.createEl('p', { text: t('customLangEmpty'), cls: 'setting-item-description' });
		} else {
			for (const language of languages) {
				const row = list.createDiv({ cls: 'cbt-custom-lang-item' });
				row.createDiv({ cls: 'cbt-custom-lang-badge' }).setText(
					language.abbreviation
						? language.abbreviation.slice(0, 3).toUpperCase()
						: language.identifier.slice(0, 2).toUpperCase(),
				);
				row.createDiv({ cls: 'cbt-custom-lang-name' }).setText(language.identifier);
				const remove = row.createDiv({ cls: 'cbt-custom-lang-delete' });
				remove.setText(t('delete'));
				remove.addEventListener('click', () => {
					void (async () => {
						this.plugin.settings.customLanguages = this.plugin.settings.customLanguages
							.filter((item) => item.identifier !== language.identifier);
						await this.plugin.saveSettings();
						this.plugin.updateLanguageSuggestions();
						refresh();
					})();
				});
			}
		}

		new Setting(containerEl).setName(t('customLangBatchImport')).setHeading();
		containerEl.createEl('p', {
			text: t('customLangBatchImportDesc'),
			cls: 'setting-item-description',
		});

		let batch = '';
		new Setting(containerEl)
			.addTextArea((text) => text
				.setPlaceholder(t('customLangBatchImportPlaceholder'))
				.onChange((value) => { batch = value; }));

		new Setting(containerEl)
			.addButton((button) => button
				.setButtonText(t('customLangImport'))
				.onClick(async () => {
					const identifiers = batch.split(/[,，、;；\n\r]+/)
						.map((value) => value.trim().toLowerCase())
						.filter((value) => value.length > 0);
					for (const value of identifiers) {
						const exists = this.plugin.settings.customLanguages.some(
							(item) => item.identifier.toLowerCase() === value,
						);
						if (!exists) this.plugin.settings.customLanguages.push({ identifier: value });
					}
					await this.plugin.saveSettings();
					this.plugin.updateLanguageSuggestions();
					refresh();
				}));

		const importExportGroup = containerEl.createDiv({ cls: 'cbt-import-export-group' });

		new Setting(importExportGroup)
			.addButton((button) => button
				.setButtonText(t('customLangExportConfig'))
				.onClick(() => {
					const json = JSON.stringify(this.plugin.settings.customLanguages, null, 2);
					const blob = new Blob([json], { type: 'application/json' });
					const url = URL.createObjectURL(blob);
					const anchor = createEl('a');
					anchor.href = url;
					anchor.download = 'code-block-toolkit-languages.json';
					anchor.click();
					URL.revokeObjectURL(url);
				}));

		new Setting(importExportGroup)
			.addButton((button) => button
				.setButtonText(t('customLangImportConfig'))
				.onClick(() => {
					const input = createEl('input');
					input.type = 'file';
					input.accept = '.json,application/json';
					input.onchange = async (event: Event) => {
						const target = event.target as HTMLInputElement;
						const file = target.files?.[0];
						if (!file) return;
						try {
							const parsed: unknown = JSON.parse(await file.text());
							if (Array.isArray(parsed)) {
								for (const raw of parsed as ImportedLanguage[]) {
									if (!raw || typeof raw !== 'object' || !('identifier' in raw)) continue;
									const value = String(raw.identifier ?? '').toLowerCase();
									if (!value) continue;
									const exists = this.plugin.settings.customLanguages.some(
										(item) => item.identifier.toLowerCase() === value,
									);
									if (exists) continue;
									const custom: CustomLanguage = { identifier: value };
									if (typeof raw.abbreviation === 'string') {
										custom.abbreviation = raw.abbreviation;
									}
									this.plugin.settings.customLanguages.push(custom);
								}
								await this.plugin.saveSettings();
								this.plugin.updateLanguageSuggestions();
								refresh();
								new Notice(t('importSuccess'));
							}
						} catch {
							new Notice(t('importFailed'));
						}
					};
					input.click();
				}));

		new Setting(containerEl)
			.setName(t('customLangReset'))
			.setDesc(t('customLangResetDesc'))
			.addButton((button) => button
				.setButtonText(t('customLangReset'))
				.setWarning()
				.onClick(() => {
					new ResetConfirmationModal(this.app, async () => {
						this.plugin.settings.customLanguages = [];
						await this.plugin.saveSettings();
						this.plugin.updateLanguageSuggestions();
						refresh();
					}).open();
				}));
	}
}

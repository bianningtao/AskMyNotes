import {
  App,
  ItemView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  SuggestModal,
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  setIcon
} from 'obsidian';

const VIEW_TYPE = 'ask-my-notes-view';
const CONTEXT_CHAR_LIMIT = 20000;
const HISTORY_LIMIT = 50;
const DEFAULT_MODELS = [
  'Qwen/Qwen3-235B-A22B-Instruct-2507',
  'Pro/moonshotai/Kimi-K2.5',
  'Pro/zai-org/GLM-4.7'
];

interface ContextTarget {
  path: string;
  type: 'file' | 'folder';
  display: string;
}

interface AskMyNotesSettings {
  apiBaseUrl: string;
  apiKey: string;
  defaultModel: string;
  modelOptions: string[];
  systemPrompt: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  contextTargets?: ContextTarget[];
  streaming?: boolean;
  error?: string;
}

interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string;
  selectedTargets: ContextTarget[];
  messages: ChatMessage[];
}

interface AskMyNotesData {
  settings: AskMyNotesSettings;
  sessions: ChatSession[];
  activeSessionId?: string | null;
}

const DEFAULT_SETTINGS: AskMyNotesSettings = {
  apiBaseUrl: '',
  apiKey: '',
  defaultModel: '',
  modelOptions: [],
  systemPrompt:
    'You are an assistant that answers based on the supplied Obsidian notes. Cite note titles when possible and keep responses concise unless instructed otherwise.'
};

const BRAND_ICON_SVG = `
<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="#111111"/>
  <rect x="5.5" y="7.5" width="21" height="16" rx="5" fill="white"/>
  <path d="M14 23L10.8 28" stroke="white" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="15" cy="15" r="5.5" stroke="#111111" stroke-width="2.5" fill="none"/>
  <path d="M20 12.5V20c0 3-2 5-5 5" stroke="#FF6B00" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="16.5" cy="13.5" r="1.5" fill="#FF6B00"/>
</svg>
`;

export default class AskMyNotesPlugin extends Plugin {
  settings: AskMyNotesSettings = DEFAULT_SETTINGS;
  sessions: ChatSession[] = [];
  activeSessionId: string | null = null;

  async onload() {
    await this.loadPluginData();

    this.registerView(VIEW_TYPE, (leaf) => new AskMyNotesView(leaf, this));

    this.addRibbonIcon('message-square', '打开 Ask My Notes 面板', () => {
      this.activateView();
    });

    this.addCommand({
      id: 'open-ask-my-notes',
      name: '打开右侧问答面板',
      callback: () => this.activateView()
    });

    this.app.workspace.onLayoutReady(() => {
      this.activateView();
    });

    this.addSettingTab(new AskMyNotesSettingTab(this.app, this));
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];

    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) {
        new Notice('无法创建右侧面板');
        return;
      }
      await rightLeaf.setViewState({ type: VIEW_TYPE, active: true });
      leaf = rightLeaf;
    }

    workspace.revealLeaf(leaf);
  }

  getActiveSession(): ChatSession {
    const session = this.sessions.find((s) => s.id === this.activeSessionId);
    if (session) return session;
    if (this.sessions.length === 0) {
      const created = this.createSession('新会话');
      return created;
    }
    this.activeSessionId = this.sessions[0].id;
    return this.sessions[0];
  }

  createSession(title = '新会话'): ChatSession {
    const session: ChatSession = {
      id: `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: this.settings.defaultModel,
      selectedTargets: [],
      messages: []
    };
    this.sessions.unshift(session);
    this.activeSessionId = session.id;
    void this.savePluginData();
    this.refreshOpenViews();
    return session;
  }

  deleteSession(id: string) {
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.sessions.length === 0) {
      this.createSession('新会话');
    }
    if (this.activeSessionId === id) {
      this.activeSessionId = this.sessions[0]?.id ?? null;
    }
    void this.savePluginData();
    this.refreshOpenViews();
  }

  setActiveSession(id: string) {
    if (this.activeSessionId === id) return;
    this.activeSessionId = id;
    void this.savePluginData();
    this.refreshOpenViews();
  }

  async loadPluginData() {
    const raw = (await this.loadData()) as AskMyNotesData | AskMyNotesSettings | null;
    if (!raw) {
      this.settings = { ...DEFAULT_SETTINGS };
      this.createSession('新会话');
      return;
    }

    if ('sessions' in raw) {
      this.settings = { ...DEFAULT_SETTINGS, ...raw.settings };
      this.sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
      this.activeSessionId = raw.activeSessionId ?? raw.sessions[0]?.id ?? null;
    } else {
      this.settings = { ...DEFAULT_SETTINGS, ...(raw as AskMyNotesSettings) };
      this.sessions = [];
      this.activeSessionId = null;
    }

    if (this.sessions.length === 0) {
      this.createSession('新会话');
    } else if (!this.activeSessionId) {
      this.activeSessionId = this.sessions[0].id;
    }
  }

  async savePluginData() {
    const payload: AskMyNotesData = {
      settings: this.settings,
      sessions: this.sessions
        .slice(0, HISTORY_LIMIT)
        .map((session) => ({ ...session, messages: session.messages.slice(-HISTORY_LIMIT) })),
      activeSessionId: this.activeSessionId
    };
    await this.saveData(payload);
  }

  async saveSettings() {
    await this.savePluginData();
    this.refreshOpenViews();
  }

  refreshOpenViews() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof AskMyNotesView) {
        view.refreshAll();
      }
    }
  }
}

class AskMyNotesView extends ItemView {
  private plugin: AskMyNotesPlugin;
  private historyPanel!: HTMLDivElement;
  private historyButton!: HTMLButtonElement;
  private newSessionButton!: HTMLButtonElement;
  private sessionNameEl!: HTMLSpanElement;
  private messageListEl!: HTMLDivElement;
  private composerInput!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private modelSelect!: HTMLSelectElement;
  private contextContainer!: HTMLDivElement;
  private isStreaming = false;
  private currentAbortController: AbortController | null = null;
  private historyVisible = false;

  constructor(leaf: WorkspaceLeaf, plugin: AskMyNotesPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return 'Ask My Notes';
  }

  getIcon() {
    return 'message-square';
  }

  async onOpen() {
    this.renderLayout();
    this.refreshAll();
  }

  async onClose() {}

  refreshAll() {
    this.renderSessionList();
    this.updateSessionTitleDisplay();
    this.renderMessages();
    this.renderContextArea();
  }

  private updateSessionTitleDisplay() {
    if (!this.sessionNameEl) return;
    const session = this.plugin.getActiveSession();
    this.sessionNameEl.setText(this.truncateText(session.title || '新会话', 20));
  }

  private renderLayout() {
    const container = this.contentEl;
    container.empty();
    container.addClass('ask-my-notes-view');

    const header = container.createDiv({ cls: 'ask-my-notes-header' });
    const titleRow = header.createDiv({ cls: 'ask-my-notes-title-row' });
    const titleHeading = titleRow.createDiv({ cls: 'ask-my-notes-title' });
    const headingIcon = titleHeading.createDiv({ cls: 'ask-my-notes-brand-icon' });
    headingIcon.innerHTML = BRAND_ICON_SVG;
    titleHeading.createSpan({ text: 'Ask My Notes' });
    const titleActions = titleRow.createDiv({ cls: 'ask-my-notes-title-actions' });
    this.historyButton = titleActions.createEl('button', {
      cls: 'ask-my-notes-icon-btn',
      attr: { 'aria-label': '历史会话' }
    });
    setIcon(this.historyButton, 'history');
    this.historyButton.addEventListener('click', () => this.toggleHistoryPanel());

    this.newSessionButton = titleActions.createEl('button', {
      cls: 'ask-my-notes-icon-btn',
      attr: { 'aria-label': '新建会话' }
    });
    setIcon(this.newSessionButton, 'plus');
    this.newSessionButton.addEventListener('click', () => {
      this.plugin.createSession('新会话');
      this.hideHistoryPanel();
    });

    this.sessionNameEl = header.createSpan({ cls: 'ask-my-notes-session-name', text: '' });

    this.historyPanel = container.createDiv({ cls: 'ask-my-notes-history-panel is-hidden' });

    this.messageListEl = container.createDiv({ cls: 'ask-my-notes-message-list' });

    const composerWrapper = container.createDiv({ cls: 'ask-my-notes-composer' });
    const inputShell = composerWrapper.createDiv({ cls: 'ask-my-notes-input-shell' });

    this.contextContainer = inputShell.createDiv({ cls: 'ask-my-notes-inline-context' });
    this.composerInput = inputShell.createEl('textarea', {
      cls: 'ask-my-notes-textarea',
      attr: { placeholder: '输入问题，Enter 发送，Shift+Enter 换行，@某个文件或文件夹问答' }
    });
    this.composerInput.addEventListener('keydown', (evt) => {
      if (evt.key === '@' && !this.isStreaming) {
        evt.preventDefault();
        this.openContextPicker();
        return;
      }
      if (evt.key === 'Enter' && !evt.shiftKey) {
        evt.preventDefault();
        void this.sendMessage();
      }
    });
    this.composerInput.addEventListener('input', () => this.updateSendButtonState());

    const footerRow = inputShell.createDiv({ cls: 'ask-my-notes-input-footer' });
    const modelLabel = footerRow.createSpan({ text: '模型' });
    modelLabel.addClass('ask-my-notes-footer-label');
    this.modelSelect = footerRow.createEl('select', { cls: 'ask-my-notes-model-select' });
    this.modelSelect.addEventListener('change', () => {
      const session = this.plugin.getActiveSession();
      const value = this.modelSelect.value.trim();
      session.model = value;
      session.updatedAt = Date.now();
      void this.plugin.savePluginData();
      this.refreshContextModelLabel();
    });

    this.sendButton = footerRow.createEl('button', {
      cls: 'ask-my-notes-send-button is-disabled',
      attr: { 'aria-label': '发送' }
    });
    setIcon(this.sendButton, 'arrow-up');
    this.sendButton.addEventListener('click', () => this.handleSendButtonClick());
    this.updateSendButtonState();
  }

  private renderSessionList() {
    if (!this.historyPanel) return;
    this.historyPanel.empty();
    const container = this.historyPanel.createDiv({ cls: 'ask-my-notes-history-list' });
    const sessions = this.plugin.sessions;

    if (sessions.length === 0) {
      container.createSpan({ text: '暂无会话' });
      return;
    }

    sessions.forEach((session) => {
      const item = container.createDiv({
        cls: `ask-my-notes-history-item${session.id === this.plugin.activeSessionId ? ' is-active' : ''}`
      });
      const name = session.title?.trim() || '新会话';
      item.createDiv({ cls: 'ask-my-notes-history-name', text: this.truncateText(name, 16) });
      item.createDiv({
        cls: 'ask-my-notes-history-meta',
        text: new Date(session.updatedAt).toLocaleString()
      });

      item.addEventListener('click', () => {
        this.plugin.setActiveSession(session.id);
        this.hideHistoryPanel();
      });

      const deleteBtn = item.createEl('button', {
        cls: 'ask-my-notes-history-delete',
        attr: { 'aria-label': '删除会话' }
      });
      setIcon(deleteBtn, 'trash-2');
      deleteBtn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        const confirmed = confirm(`删除会话「${name}」？`);
        if (confirmed) {
          this.plugin.deleteSession(session.id);
          this.renderSessionList();
        }
      });
    });

    this.historyPanel.toggleClass('is-visible', this.historyVisible);
    this.historyPanel.toggleClass('is-hidden', !this.historyVisible);
  }

  private renderMessages() {
    const session = this.plugin.getActiveSession();
    this.messageListEl.empty();

    session.messages.forEach((message) => {
      const wrapper = this.messageListEl.createDiv({
        cls: `ask-my-notes-bubble ${message.role === 'user' ? 'is-user' : 'is-assistant'}`
      });

      const meta = wrapper.createDiv({ cls: 'ask-my-notes-bubble-meta' });
      if (message.role === 'user') {
        meta.createSpan({ text: '我' });
      } else {
        const icon = meta.createDiv({ cls: 'ask-my-notes-brand-icon is-inline' });
        icon.innerHTML = BRAND_ICON_SVG;
      }
      meta.createSpan({ text: new Date(message.timestamp).toLocaleTimeString() });

      if (message.contextTargets && message.contextTargets.length > 0) {
        const ctxRow = wrapper.createDiv({ cls: 'ask-my-notes-bubble-context' });
        message.contextTargets.forEach((target) => {
          ctxRow.createSpan({ text: target.display, cls: 'ask-my-notes-pill' });
        });
      }

      const body = wrapper.createDiv({ cls: 'ask-my-notes-bubble-body' });
      body.setText(message.content || (message.streaming ? '生成中…' : '')); 

      if (message.error) {
        const err = wrapper.createDiv({ cls: 'ask-my-notes-bubble-error', text: message.error });
        err.addClass('has-error');
      }

      const actions = wrapper.createDiv({ cls: 'ask-my-notes-bubble-actions' });
      const copyBtn = actions.createEl('button', {
        cls: 'ask-my-notes-icon-btn',
        attr: { 'aria-label': '复制回答' }
      });
      setIcon(copyBtn, 'copy');
      copyBtn.addEventListener('click', () => this.copyText(message.content));

      if (message.role === 'assistant') {
        const regenBtn = actions.createEl('button', {
          cls: 'ask-my-notes-icon-btn',
          attr: { 'aria-label': '重新生成' }
        });
        setIcon(regenBtn, 'refresh-ccw');
        regenBtn.toggleClass('is-disabled', message.streaming === true);
        regenBtn.addEventListener('click', () => {
          if (message.streaming) return;
          void this.regenerateResponse(message.id);
        });
      }
    });

    this.messageListEl.scrollTop = this.messageListEl.scrollHeight;
  }

  private refreshContextModelLabel() {
    if (!this.modelSelect) return;
    Array.from(this.modelSelect.options).forEach((option) => {
      option.textContent = this.truncateText(option.value, 30);
      option.setAttr('title', option.value);
    });
  }

  private truncateText(text: string, max: number) {
    if (text.length <= max) return text;
    return `${text.slice(0, max - 1)}…`;
  }

  private getConfiguredModel(session: ChatSession): string | null {
    return (
      session.model ||
      this.plugin.settings.defaultModel ||
      this.plugin.settings.modelOptions[0] ||
      null
    );
  }

  private renderContextArea() {
    const session = this.plugin.getActiveSession();
    this.contextContainer.empty();

    session.selectedTargets.forEach((target) => {
      const pill = this.contextContainer.createDiv({ cls: 'ask-my-notes-pill' });
      pill.createSpan({ text: target.display });
      const remove = pill.createEl('button', { text: '×', attr: { 'aria-label': '移除上下文' } });
      remove.addEventListener('click', () => {
        session.selectedTargets = session.selectedTargets.filter((t) => t.path !== target.path);
        session.updatedAt = Date.now();
        void this.plugin.savePluginData();
        this.renderContextArea();
      });
    });

    this.modelSelect.empty();
    const uniqueModels = Array.from(new Set(this.plugin.settings.modelOptions)).filter(Boolean);
    uniqueModels.forEach((model) => {
      const option = this.modelSelect.createEl('option', {
        value: model,
        text: this.truncateText(model, 30)
      });
      if (session.model === model) option.selected = true;
    });
    if (this.modelSelect.options.length === 0) {
      const placeholder = this.modelSelect.createEl('option', {
        value: '',
        text: '请在设置中配置模型'
      });
      placeholder.selected = true;
      this.modelSelect.disabled = true;
    } else {
      this.modelSelect.disabled = false;
      if (!session.model) {
        session.model = uniqueModels[0];
      }
      this.modelSelect.value = session.model;
    }
    this.refreshContextModelLabel();
  }

  private async sendMessage() {
    if (this.isStreaming) return;
    const content = this.composerInput.value.trim();
    if (!content) {
      new Notice('请输入问题');
      return;
    }
    this.hideHistoryPanel();
    const session = this.plugin.getActiveSession();
    this.composerInput.value = '';
    this.updateSendButtonState();

    const userMessage: ChatMessage = {
      id: this.generateId(),
      role: 'user',
      content,
      timestamp: Date.now(),
      contextTargets: session.selectedTargets.map((t) => ({ ...t }))
    };

    session.messages.push(userMessage);
    session.updatedAt = Date.now();
    if (!session.title || session.title === '新会话') {
      const titleModel = this.getConfiguredModel(session);
      session.title = await this.generateSessionTitle(content, titleModel);
      this.updateSessionTitleDisplay();
    }

    const assistantMessage: ChatMessage = {
      id: this.generateId(),
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      streaming: true
    };
    session.messages.push(assistantMessage);

    await this.plugin.savePluginData();
    this.renderSessionList();
    this.renderMessages();

    this.isStreaming = true;
    this.setComposerInteractivity(true);
    this.updateSendButtonState();

    try {
      const activeModel = this.getConfiguredModel(session);
      if (!activeModel) {
        assistantMessage.streaming = false;
        assistantMessage.error = '请先在设置中配置 API Base URL、API Key 以及模型参数。';
        this.renderMessages();
        return;
      }
      const context = await this.collectContext(userMessage.contextTargets || []);
      await this.streamModelResponse(session, userMessage, context, assistantMessage, activeModel);
      assistantMessage.streaming = false;
      assistantMessage.timestamp = Date.now();
    } catch (error) {
      assistantMessage.streaming = false;
      assistantMessage.error = error instanceof Error ? error.message : String(error);
      new Notice('提问失败，请查看控制台');
      console.error(error);
    } finally {
      this.isStreaming = false;
      this.currentAbortController = null;
      this.setComposerInteractivity(false);
      this.updateSendButtonState();
      await this.plugin.savePluginData();
      this.renderMessages();
    }
  }

  private handleSendButtonClick() {
    if (this.isStreaming) {
      this.abortStream();
    } else {
      if (!this.composerInput?.value.trim()) return;
      void this.sendMessage();
    }
  }

  private toggleHistoryPanel(forceState?: boolean) {
    if (!this.historyPanel) return;
    this.historyVisible = forceState ?? !this.historyVisible;
    this.renderSessionList();
  }

  private hideHistoryPanel() {
    if (!this.historyVisible) return;
    this.historyVisible = false;
    this.renderSessionList();
  }

  private setComposerInteractivity(disabled: boolean) {
    if (!this.composerInput) return;
    this.composerInput.disabled = disabled;
    this.composerInput.toggleClass('is-disabled', disabled);
  }

  private updateSendButtonState() {
    if (!this.sendButton || !this.composerInput) return;
    if (this.isStreaming) {
      this.sendButton.removeClass('is-disabled');
      this.sendButton.removeClass('is-ready');
      this.sendButton.addClass('is-stop');
      setIcon(this.sendButton, 'square');
      this.sendButton.setAttr('aria-label', '停止当前回答');
      this.sendButton.disabled = false;
      return;
    }
    this.sendButton.removeClass('is-stop');
    const hasText = this.composerInput.value.trim().length > 0;
    setIcon(this.sendButton, 'arrow-up');
    this.sendButton.setAttr('aria-label', '发送问题');
    if (hasText) {
      this.sendButton.removeClass('is-disabled');
      this.sendButton.addClass('is-ready');
      this.sendButton.disabled = false;
    } else {
      this.sendButton.removeClass('is-ready');
      this.sendButton.addClass('is-disabled');
      this.sendButton.disabled = true;
    }
  }

  private async collectContext(targets: ContextTarget[]): Promise<string> {
    if (targets.length === 0) return '';
    const parts: string[] = [];

    for (const target of targets) {
      if (target.type === 'file') {
        const file = this.app.vault.getAbstractFileByPath(target.path);
        if (file instanceof TFile) {
          const content = await this.app.vault.cachedRead(file);
          parts.push(`# 文件: ${file.path}\n${content}`);
        }
      } else {
        const folder = this.app.vault.getAbstractFileByPath(target.path);
        if (folder instanceof TFolder) {
          const files = this.getFolderMarkdownFiles(folder);
          for (const file of files) {
            const content = await this.app.vault.cachedRead(file);
            parts.push(`# 文件: ${file.path}\n${content}`);
          }
        }
      }

      const joined = parts.join('\n\n');
      if (joined.length > CONTEXT_CHAR_LIMIT) {
        parts.push('... (上下文已截断)');
        break;
      }
    }

    return parts.join('\n\n').slice(0, CONTEXT_CHAR_LIMIT);
  }

  private getFolderMarkdownFiles(folder: TFolder): TFile[] {
    const results: TFile[] = [];
    const visit = (node: TFolder) => {
      for (const child of node.children) {
        if (child instanceof TFile) {
          if (child.extension === 'md') results.push(child);
        } else if (child instanceof TFolder) {
          visit(child);
        }
      }
    };
    visit(folder);
    return results;
  }

  private async streamModelResponse(
    session: ChatSession,
    userMessage: ChatMessage,
    context: string,
    assistantMessage: ChatMessage,
    model: string
  ) {
    const { apiBaseUrl, apiKey, systemPrompt } = this.plugin.settings;
    if (!apiBaseUrl || !apiKey) throw new Error('请先在设置中配置 API 接口与密钥。');

    const controller = new AbortController();
    this.currentAbortController = controller;
    this.isStreaming = true;

    const historyMessages = session.messages
      .filter((m) => m.timestamp < userMessage.timestamp)
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
      .map((message) => ({
        role: message.role,
        content: message.content
      }));

    const payload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        ...historyMessages,
        {
          role: 'user',
          content: `${context ? `以下是来自 Obsidian 的上下文：\n${context}\n---\n` : ''}${userMessage.content}`
        }
      ],
      stream: true,
      temperature: 0.2
    };

    const response = await fetch(apiBaseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!response.body) {
      assistantMessage.content = await response.text();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const segments = buffer.split('\n');
      buffer = segments.pop() ?? '';
      for (let segment of segments) {
        segment = segment.trim();
        if (!segment) continue;
        if (segment.startsWith('data:')) segment = segment.slice(5).trim();
        if (!segment || segment === '[DONE]') continue;
        const delta = this.extractText(segment);
        if (delta) {
          fullText += delta;
          assistantMessage.content = fullText;
          this.renderMessages();
        }
      }
    }

    if (buffer.trim() && buffer.trim() !== '[DONE]') {
      const delta = this.extractText(buffer.trim());
      if (delta) {
        fullText += delta;
        assistantMessage.content = fullText;
      }
    }
  }

  private async generateSessionTitle(question: string, model: string | null): Promise<string> {
    const seed = question.replace(/\s+/g, ' ').trim();
    if (!seed) return '新会话';

    const { apiBaseUrl, apiKey } = this.plugin.settings;
    if (!apiBaseUrl || !apiKey || !model) {
      return this.truncateText(seed, 10);
    }

    try {
      const payload = {
        model,
        stream: false,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content: '请将给定的问题概括为不超过10个字的中文标题，避免标点。'
          },
          {
            role: 'user',
            content: seed
          }
        ]
      };

      const response = await fetch(apiBaseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        const title =
          data?.choices?.[0]?.message?.content ??
          data?.choices?.[0]?.text ??
          '';
        if (typeof title === 'string' && title.trim()) {
          return this.truncateText(title.trim(), 10);
        }
      }
    } catch (error) {
      console.warn('Failed to generate session title', error);
    }

    return this.truncateText(seed, 10);
  }

  private extractText(payload: string): string {
    try {
      const json = JSON.parse(payload);
      const choice = json?.choices?.[0];
      const sources = [choice?.delta, choice?.message, choice];
      for (const source of sources) {
        const text = this.readText(source);
        if (text) return text;
      }
      return typeof json?.text === 'string' ? json.text : '';
    } catch {
      return payload;
    }
  }

  private readText(source: any): string {
    if (!source) return '';
    if (typeof source === 'string') return source;
    if (typeof source.content === 'string') return source.content;
    if (Array.isArray(source.content)) {
      return source.content.map((part: any) => this.readText(part)).join('');
    }
    if (typeof source.text === 'string') return source.text;
    if (Array.isArray(source)) {
      return source.map((part: any) => this.readText(part)).join('');
    }
    return '';
  }

  private openContextPicker() {
    const session = this.plugin.getActiveSession();
    const modal = new ContextSuggestModal(this.app, session.selectedTargets, (target) => {
      const exists = session.selectedTargets.some((t) => t.path === target.path);
      if (!exists) {
        session.selectedTargets.push(target);
        session.updatedAt = Date.now();
        void this.plugin.savePluginData();
        this.renderContextArea();
      }
    });
    modal.open();
  }

  private abortStream(message?: string) {
    if (this.currentAbortController) {
      this.currentAbortController.abort();
    }
    this.currentAbortController = null;
    this.isStreaming = false;
    this.setComposerInteractivity(false);
    this.updateSendButtonState();
  }

  private copyText(content: string | undefined) {
    if (!content) {
      new Notice('没有可复制的内容');
      return;
    }
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard
        .writeText(content)
        .then(() => new Notice('内容已复制'), () => new Notice('复制失败，请手动复制'));
    } else {
      const temp = document.createElement('textarea');
      temp.value = content;
      document.body.appendChild(temp);
      temp.select();
      try {
        document.execCommand('copy');
        new Notice('内容已复制');
      } catch {
        new Notice('复制失败，请手动复制');
      } finally {
        document.body.removeChild(temp);
      }
    }
  }

  private async regenerateResponse(messageId: string) {
    if (this.isStreaming) {
      new Notice('请先等待当前回答结束');
      return;
    }
    const session = this.plugin.getActiveSession();
    const index = session.messages.findIndex((m) => m.id === messageId);
    if (index === -1) {
      new Notice('未找到要重新生成的回答');
      return;
    }
    const assistantMessage = session.messages[index];
    const userMessage = [...session.messages]
      .slice(0, index)
      .reverse()
      .find((m) => m.role === 'user');

    if (!userMessage) {
      new Notice('缺少对应的用户问题，无法重新生成');
      return;
    }

    assistantMessage.content = '';
    assistantMessage.error = undefined;
    assistantMessage.streaming = true;
    assistantMessage.timestamp = Date.now();
    this.renderMessages();

    this.isStreaming = true;
    this.setComposerInteractivity(true);
    this.updateSendButtonState();

    try {
      const activeModel = this.getConfiguredModel(session);
      if (!activeModel) {
        assistantMessage.streaming = false;
        assistantMessage.error = '请在设置中配置模型后再重新生成。';
        this.renderMessages();
        return;
      }
      const contextTargets =
        userMessage.contextTargets && userMessage.contextTargets.length > 0
          ? userMessage.contextTargets
          : session.selectedTargets;
      const context = await this.collectContext(contextTargets);
      await this.streamModelResponse(session, userMessage, context, assistantMessage, activeModel);
      assistantMessage.streaming = false;
      assistantMessage.timestamp = Date.now();
    } catch (error) {
      assistantMessage.streaming = false;
      assistantMessage.error = error instanceof Error ? error.message : String(error);
      new Notice('重新生成失败，请查看控制台');
      console.error(error);
    } finally {
      this.isStreaming = false;
      this.currentAbortController = null;
      this.setComposerInteractivity(false);
      this.updateSendButtonState();
      await this.plugin.savePluginData();
      this.renderMessages();
    }
  }

  private generateId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

class ContextSuggestModal extends SuggestModal<ContextTarget> {
  private selectedTargets: ContextTarget[];
  private onSelect: (target: ContextTarget) => void;

  constructor(app: App, selectedTargets: ContextTarget[], onSelect: (target: ContextTarget) => void) {
    super(app);
    this.selectedTargets = selectedTargets;
    this.onSelect = onSelect;
    this.setPlaceholder('输入文件或文件夹名称…');
  }

  getSuggestions(query: string): ContextTarget[] {
    const normalized = query.toLowerCase();
    const suggestions: ContextTarget[] = [];
    const selectedKeys = new Set(this.selectedTargets.map((t) => `${t.type}:${t.path}`));

    this.app.vault.getAllLoadedFiles().forEach((file) => {
      if (!(file instanceof TFile)) return;
      const path = file.path;
      if (!normalized || path.toLowerCase().includes(normalized)) {
        const key = `file:${path}`;
        if (!selectedKeys.has(key)) {
          suggestions.push({ path, type: 'file', display: `📄 ${path}` });
        }
      }
    });

    const folders = this.getAllFolders();
    folders.forEach((folder) => {
      if (folder.path === '/') return;
      if (!normalized || folder.path.toLowerCase().includes(normalized)) {
        const key = `folder:${folder.path}`;
        if (!selectedKeys.has(key)) {
          suggestions.push({ path: folder.path, type: 'folder', display: `📁 ${folder.path}` });
        }
      }
    });

    suggestions.sort((a, b) => a.display.localeCompare(b.display));
    return suggestions.slice(0, 80);
  }

  renderSuggestion(value: ContextTarget, el: HTMLElement) {
    el.createSpan({ text: value.display });
  }

  onChooseSuggestion(item: ContextTarget) {
    this.onSelect(item);
  }

  private getAllFolders(): TFolder[] {
    const folders: TFolder[] = [];
    const root = this.app.vault.getRoot();
    const visit = (folder: TFolder) => {
      folders.push(folder);
      folder.children.forEach((child: TAbstractFile) => {
        if (child instanceof TFolder) visit(child);
      });
    };
    visit(root);
    return folders;
  }
}

class AskMyNotesSettingTab extends PluginSettingTab {
  plugin: AskMyNotesPlugin;

  constructor(app: App, plugin: AskMyNotesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Ask My Notes 设置' });

    new Setting(containerEl)
      .setName('API Base URL')
      .setDesc('任意兼容 OpenAI Chat Completions 的接口地址，例如自建代理。')
      .addText((text) =>
        text
          .setPlaceholder('https://api.your-provider.com/v1/chat/completions')
          .setValue(this.plugin.settings.apiBaseUrl)
          .onChange(async (value) => {
            this.plugin.settings.apiBaseUrl = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('API Key')
      .setDesc('仅保存在本地。请确保你的密钥具备访问所选模型的权限。')
      .addText((text) => {
        text
          .setPlaceholder('sk-XXXXXXXXXXXXXXXXXXXX')
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveSettings();
          });
        text.inputEl.setAttr('type', 'password');
      });

    new Setting(containerEl)
      .setName('默认模型')
      .setDesc('新建会话时默认使用的模型。')
      .addText((text) =>
        text
          .setPlaceholder('例如：gpt-4o-mini')
          .setValue(this.plugin.settings.defaultModel)
          .onChange(async (value) => {
            this.plugin.settings.defaultModel = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('可用模型列表')
      .setDesc('下拉框展示的模型，换行分隔。')
      .addTextArea((text) => {
        text.setPlaceholder('model-a\nmodel-b\nmodel-c');
        text.setValue(this.plugin.settings.modelOptions.join('\n'));
        text.onChange(async (value) => {
          this.plugin.settings.modelOptions = value
            .split('\n')
            .map((v) => v.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('系统提示词')
      .setDesc('用于设定助手语气与引用规范。')
      .addTextArea((text) =>
        text
          .setValue(this.plugin.settings.systemPrompt)
          .onChange(async (value) => {
            this.plugin.settings.systemPrompt = value;
            await this.plugin.saveSettings();
          })
      );
  }
}

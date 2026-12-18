import * as vscode from "vscode";
import { ResolvedAssets } from "./assetResolver";
import { logPreview } from "./output";

export interface PreviewPanelOptions {
  syncScroll: boolean;
  resourceRoots: vscode.Uri[];
}

export interface PreviewScrollTarget {
  line: number;
  topRatio?: number;
}

interface PreviewMessage {
  source?: string;
  type?: string;
  line?: number;
  topRatio?: number;
  ok?: boolean;
  smooth?: boolean;
  message?: string;
  key?: string;
  preserveScroll?: boolean;
  updateId?: number;
  requestId?: number;
}

interface PendingContentUpdate {
  id: number;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingScrollAck {
  id: number;
  timer: ReturnType<typeof setTimeout>;
}

const CONTENT_ACK_TIMEOUT_MS = 6_000;
const SCROLL_ACK_TIMEOUT_MS = 1_500;

export class PreviewPanel {
  private static instance: PreviewPanel | undefined;

  private panel: vscode.WebviewPanel | undefined;
  private currentKey = "";
  private extensionUri: vscode.Uri | undefined;
  private onVisibleLine: ((line: number) => void) | undefined;
  private onScrollApplied: ((line: number, ok: boolean) => void) | undefined;
  private onContentReady: (() => void) | undefined;
  private onRevealLine: ((line: number) => void) | undefined;
  private onDebug: ((message: string) => void) | undefined;
  private onDisposeCallback: (() => void) | undefined;
  private pendingScroll: PreviewScrollTarget | undefined;
  private currentHtml = "";
  private pendingUpdate: PendingContentUpdate | undefined;
  private pendingScrollAck: PendingScrollAck | undefined;
  private nextUpdateId = 1;
  private nextScrollRequestId = 1;
  private bridgeReady = false;
  private contentReady = false;

  static getInstance(): PreviewPanel {
    if (!PreviewPanel.instance) {
      PreviewPanel.instance = new PreviewPanel();
    }
    return PreviewPanel.instance;
  }

  configure(extensionUri: vscode.Uri): void {
    this.extensionUri = extensionUri;
  }

  setOnDispose(handler: (() => void) | undefined): void {
    this.onDisposeCallback = handler;
  }

  setOnVisibleLine(handler: ((line: number) => void) | undefined): void {
    this.onVisibleLine = handler;
  }

  setOnScrollApplied(handler: ((line: number, ok: boolean) => void) | undefined): void {
    this.onScrollApplied = handler;
  }

  setOnContentReady(handler: (() => void) | undefined): void {
    this.onContentReady = handler;
  }

  setOnRevealLine(handler: ((line: number) => void) | undefined): void {
    this.onRevealLine = handler;
  }

  setOnDebug(handler: ((message: string) => void) | undefined): void {
    this.onDebug = handler;
  }

  hasPanel(): boolean {
    return this.panel !== undefined;
  }

  adopt(panel: vscode.WebviewPanel): void {
    if (this.panel !== panel) {
      this.clearPendingUpdate();
      this.clearPendingScrollAck();
      this.currentKey = "";
      this.currentHtml = panel.webview.html;
      this.bridgeReady = false;
      this.contentReady = false;
    }
    this.panel = panel;
    this.wirePanel(panel);
  }

  queueScrollToLine(line: number, smooth = true, topRatio?: number): void {
    this.pendingScroll = { line, topRatio };
    this.scrollPreviewToLine(line, smooth, topRatio);
  }

  clearPendingScroll(): void {
    this.pendingScroll = undefined;
    this.clearPendingScrollAck();
  }

  getWebview(): vscode.Webview | undefined {
    return this.panel?.webview;
  }

  private postScrollTarget(target: PreviewScrollTarget, smooth: boolean): void {
    const panel = this.panel;
    if (!panel || !this.bridgeReady) {
      return;
    }
    this.clearPendingScrollAck();
    const requestId = this.nextScrollRequestId++;
    const timer = setTimeout(() => {
      if (this.pendingScrollAck?.id !== requestId) {
        return;
      }
      this.pendingScrollAck = undefined;
      this.recoverBridge("scroll acknowledgement timed out");
    }, SCROLL_ACK_TIMEOUT_MS);
    this.pendingScrollAck = { id: requestId, timer };
    void panel.webview.postMessage({
      source: "knotis-preview-extension",
      type: "scrollToLine",
      line: target.line,
      topRatio: target.topRatio,
      smooth,
      requestId,
    }).then((posted) => {
      if (!posted && this.pendingScrollAck?.id === requestId) {
        this.clearPendingScrollAck();
        this.recoverBridge("scroll message was not delivered");
      }
    }, () => {
      if (this.pendingScrollAck?.id === requestId) {
        this.clearPendingScrollAck();
        this.recoverBridge("scroll message failed");
      }
    });
  }

  private clearPendingUpdate(): void {
    if (this.pendingUpdate) {
      clearTimeout(this.pendingUpdate.timer);
      this.pendingUpdate = undefined;
    }
  }

  private clearPendingScrollAck(): void {
    if (this.pendingScrollAck) {
      clearTimeout(this.pendingScrollAck.timer);
      this.pendingScrollAck = undefined;
    }
  }

  private recoverBridge(reason: string): void {
    const panel = this.panel;
    if (!panel || !this.currentHtml) {
      return;
    }
    logPreview(`Preview bridge recovery: ${reason}; reloading the current document.`);
    this.clearPendingUpdate();
    this.clearPendingScrollAck();
    this.bridgeReady = false;
    this.contentReady = false;
    panel.webview.html = this.currentHtml;
  }

  private wirePanel(panel: vscode.WebviewPanel): void {
    panel.webview.onDidReceiveMessage((message: PreviewMessage) => {
      if (this.panel !== panel) {
        return;
      }
      if (
        message.source === "knotis-preview" &&
        message.type === "visibleLine" &&
        typeof message.line === "number" &&
        this.contentReady
      ) {
        // The reader scrolled the preview itself, so its position is now the one a
        // live update must restore; keeping the last editor-sent line here made
        // every edit snap the preview back to where the editor had last moved it.
        this.pendingScroll = { line: message.line, topRatio: 0 };
        this.onVisibleLine?.(message.line);
        return;
      }
      if (message.source === "knotis-preview" && message.type === "scrollApplied") {
        if (message.requestId !== undefined) {
          if (!this.pendingScrollAck || message.requestId !== this.pendingScrollAck.id) {
            return;
          }
          this.clearPendingScrollAck();
        } else if (this.pendingScrollAck) {
          this.clearPendingScrollAck();
        }
        if (typeof message.line === "number") {
          this.onScrollApplied?.(message.line, Boolean(message.ok));
        }
        return;
      }
      if (message.source === "knotis-preview" && message.type === "contentReady") {
        this.bridgeReady = true;
        if (
          this.pendingUpdate &&
          message.updateId !== undefined &&
          message.updateId !== this.pendingUpdate.id
        ) {
          return;
        }
        if (this.pendingUpdate) {
          this.clearPendingUpdate();
        }
        this.contentReady = true;
        if (message.key) {
          this.currentKey = message.key;
        }
        if (this.pendingScroll && message.preserveScroll !== true) {
          this.postScrollTarget(this.pendingScroll, false);
        }
        this.onContentReady?.();
        return;
      }
      if (message.source === "knotis-preview" && message.type === "updateRejected") {
        if (
          this.pendingUpdate &&
          (message.updateId === undefined || message.updateId === this.pendingUpdate.id)
        ) {
          this.recoverBridge("in-place update was rejected");
        }
        return;
      }
      if (
        message.source === "knotis-preview" &&
        message.type === "revealLine" &&
        typeof message.line === "number"
      ) {
        this.onRevealLine?.(message.line);
        return;
      }
      if (
        message.source === "knotis-preview" &&
        message.type === "debug" &&
        typeof message.message === "string"
      ) {
        this.onDebug?.(message.message);
      }
    });

    panel.onDidDispose(() => {
      if (this.panel !== panel) {
        return;
      }
      this.panel = undefined;
      this.currentKey = "";
      this.currentHtml = "";
      this.clearPendingUpdate();
      this.clearPendingScrollAck();
      this.bridgeReady = false;
      this.contentReady = false;
      this.onDisposeCallback?.();
    });
  }

  private ensurePanel(
    assets: ResolvedAssets,
    column: vscode.ViewColumn,
  ): vscode.Webview {
    if (!this.extensionUri) {
      throw new Error("PreviewPanel is not configured with extensionUri");
    }

    const resourceRoots = [this.extensionUri, ...assets.resourceRoots];

    if (this.panel) {
      // Update resource roots each time — switching sites reuses the panel but
      // needs access to the new site's asset directories.
      this.panel.webview.options = {
        enableScripts: true,
        localResourceRoots: resourceRoots,
      };
      return this.panel.webview;
    }

    this.panel = vscode.window.createWebviewPanel(
      "knotisPreview",
      "Knotis",
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: resourceRoots,
      },
    );

    this.wirePanel(this.panel);

    return this.panel.webview;
  }

  showContent(
    previewKey: string,
    assets: ResolvedAssets,
    buildHtml: (webview: vscode.Webview) => string,
    column: vscode.ViewColumn = vscode.ViewColumn.Beside,
  ): void {
    const canUpdateInPlace = Boolean(
      this.panel && this.currentKey === previewKey && this.bridgeReady,
    );
    const webview = this.ensurePanel(assets, column);
    const html = buildHtml(webview);
    this.currentKey = previewKey;
    this.currentHtml = html;
    this.contentReady = false;
    if (canUpdateInPlace) {
      this.clearPendingUpdate();
      const updateId = this.nextUpdateId++;
      const timer = setTimeout(() => {
        if (this.pendingUpdate?.id !== updateId) {
          return;
        }
        this.recoverBridge("content acknowledgement timed out");
      }, CONTENT_ACK_TIMEOUT_MS);
      this.pendingUpdate = { id: updateId, timer };
      void webview.postMessage({
        source: "knotis-preview-extension",
        type: "updateContent",
        html,
        line: this.pendingScroll?.line,
        topRatio: this.pendingScroll?.topRatio,
        updateId,
      }).then((posted) => {
        if (!posted && this.pendingUpdate?.id === updateId) {
          this.recoverBridge("content message was not delivered");
        }
      }, () => {
        if (this.pendingUpdate?.id === updateId) {
          this.recoverBridge("content message failed");
        }
      });
      this.panel?.reveal(column, true);
      return;
    }
    this.clearPendingUpdate();
    this.clearPendingScrollAck();
    this.bridgeReady = false;
    webview.html = html;
    this.panel?.reveal(column, true);
  }

  showHtml(
    html: string,
    previewKey: string,
    assets: ResolvedAssets,
    column: vscode.ViewColumn = vscode.ViewColumn.Beside,
  ): void {
    const webview = this.ensurePanel(assets, column);
    this.currentKey = previewKey;
    this.currentHtml = html;
    this.clearPendingUpdate();
    this.clearPendingScrollAck();
    this.bridgeReady = false;
    this.contentReady = false;
    webview.html = html;
    this.panel?.reveal(column, true);
  }

  scrollPreviewToLine(line: number, smooth = true, topRatio?: number): void {
    this.pendingScroll = { line, topRatio };
    this.postScrollTarget(this.pendingScroll, smooth);
  }

  dispose(): void {
    const panel = this.panel;
    panel?.dispose();
    this.panel = undefined;
    this.currentKey = "";
    this.currentHtml = "";
    this.clearPendingUpdate();
    this.clearPendingScrollAck();
    this.bridgeReady = false;
    this.contentReady = false;
  }
}

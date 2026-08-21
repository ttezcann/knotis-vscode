import * as vscode from "vscode";

let channel: vscode.OutputChannel | undefined;

export function knotisOutput(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel("Knotis");
  }
  return channel;
}

export function logPreview(message: string): void {
  knotisOutput().appendLine(message);
}

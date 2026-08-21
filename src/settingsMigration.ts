import * as vscode from "vscode";

function valueAtTarget(
  inspected: { globalValue?: boolean; workspaceValue?: boolean; workspaceFolderValue?: boolean } | undefined,
  target: vscode.ConfigurationTarget,
): boolean | undefined {
  if (!inspected) {
    return undefined;
  }
  if (target === vscode.ConfigurationTarget.Global) {
    return inspected.globalValue;
  }
  if (target === vscode.ConfigurationTarget.Workspace) {
    return inspected.workspaceValue;
  }
  return inspected.workspaceFolderValue;
}

function migrateLegacySettingsAtTarget(
  config: vscode.WorkspaceConfiguration,
  target: vscode.ConfigurationTarget,
): void {
  const follow = config.inspect<boolean>("followEditor");
  const followValue = valueAtTarget(follow, target);
  if (followValue !== undefined) {
    void config.update("followEditor", undefined, target);
  }

  const basePath = config.inspect<string>("basePath");
  const basePathValue =
    target === vscode.ConfigurationTarget.Global
      ? basePath?.globalValue
      : target === vscode.ConfigurationTarget.Workspace
        ? basePath?.workspaceValue
        : basePath?.workspaceFolderValue;
  if (basePathValue !== undefined) {
    void config.update("basePath", undefined, target);
  }

  const debounce = config.inspect<number>("liveUpdateDebounceMs");
  const debounceValue =
    target === vscode.ConfigurationTarget.Global
      ? debounce?.globalValue
      : target === vscode.ConfigurationTarget.Workspace
        ? debounce?.workspaceValue
        : debounce?.workspaceFolderValue;
  if (debounceValue !== undefined) {
    void config.update("liveUpdateDebounceMs", undefined, target);
  }
}

export function migrateLegacySettings(): void {
  const config = vscode.workspace.getConfiguration("knotisPreview");
  migrateLegacySettingsAtTarget(config, vscode.ConfigurationTarget.Global);
  migrateLegacySettingsAtTarget(config, vscode.ConfigurationTarget.Workspace);
  migrateLegacySettingsAtTarget(config, vscode.ConfigurationTarget.WorkspaceFolder);
}

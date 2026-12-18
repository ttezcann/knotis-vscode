import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const ZENSICAL_PYTHON_CANDIDATES = [
  ".local/pipx/venvs/zensical/bin/python3.14",
  ".local/pipx/venvs/zensical/bin/python3",
  ".local/pipx/venvs/zensical/bin/python",
];

// `brew install knotis` ships its own Python with the Zensical version Knotis pins, so it
// renders the preview exactly like `knotis build`. Kept after the pipx venv so existing
// pipx setups keep resolving as before.
const HOMEBREW_KNOTIS_PYTHON_CANDIDATES = [
  "/opt/homebrew/opt/knotis/libexec/bin/python",
  "/usr/local/opt/knotis/libexec/bin/python",
  "/home/linuxbrew/.linuxbrew/opt/knotis/libexec/bin/python",
];

export interface PythonResolveEnv {
  homedir: string;
  platform: NodeJS.Platform;
  vars: Record<string, string | undefined>;
  exists: (candidate: string) => boolean;
}

function defaultResolveEnv(): PythonResolveEnv {
  return {
    homedir: os.homedir(),
    platform: process.platform,
    vars: process.env,
    exists: fs.existsSync,
  };
}

export function resolveZensicalPython(configured?: string, env: PythonResolveEnv = defaultResolveEnv()): string {
  const trimmed = configured?.trim();
  if (trimmed) {
    return trimmed;
  }

  const fromEnv = env.vars.ZENSICAL_PYTHON?.trim();
  if (fromEnv && env.exists(fromEnv)) {
    return fromEnv;
  }

  const candidates = [
    ...ZENSICAL_PYTHON_CANDIDATES.map((relative) => path.join(env.homedir, relative)),
    ...HOMEBREW_KNOTIS_PYTHON_CANDIDATES,
  ];
  for (const candidate of candidates) {
    if (env.exists(candidate)) {
      return candidate;
    }
  }

  return env.platform === "win32" ? "python" : "python3";
}

export function zensicalPythonHint(): string {
  return (
    "Install Knotis with `brew install knotis` (detected automatically), or set " +
    `knotisPreview.pythonPath to a Python that has Zensical (e.g. ${HOMEBREW_KNOTIS_PYTHON_CANDIDATES[0]}).`
  );
}

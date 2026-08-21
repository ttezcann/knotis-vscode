import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const ZENSICAL_PYTHON_CANDIDATES = [
  ".local/pipx/venvs/zensical/bin/python3.14",
  ".local/pipx/venvs/zensical/bin/python3",
  ".local/pipx/venvs/zensical/bin/python",
];

export function resolveZensicalPython(configured?: string): string {
  const trimmed = configured?.trim();
  if (trimmed) {
    return trimmed;
  }

  const fromEnv = process.env.ZENSICAL_PYTHON?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) {
    return fromEnv;
  }

  const home = os.homedir();
  for (const relative of ZENSICAL_PYTHON_CANDIDATES) {
    const candidate = path.join(home, relative);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return process.platform === "win32" ? "python" : "python3";
}

export function zensicalPythonHint(): string {
  const home = os.homedir();
  const suggested = path.join(home, ".local/pipx/venvs/zensical/bin/python3");
  return `Set knotisPreview.pythonPath to your Zensical venv python (e.g. ${suggested}).`;
}

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

function resolveWindowsSystemExecutable(relativeSegments: string[], fallbackName: string): string {
  const sysRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const candidate = join(sysRoot, ...relativeSegments);
  return existsSync(candidate) ? candidate : fallbackName;
}

function appendUpdaterLogLine(logFilePath: string | null | undefined, message: string): void {
  if (!logFilePath) return;
  try {
    mkdirSync(dirname(logFilePath), { recursive: true });
    appendFileSync(logFilePath, `[${new Date().toISOString()}] ${message}\n`, "utf8");
  } catch {
    // falha ao gravar log não deve interromper o fluxo de atualização
  }
}

function compareSimpleSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split("-")[0]!.split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, "").split("-")[0]!.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function extractVersionFromArtifactName(fileName: string): string | null {
  const m = /(\d+\.\d+\.\d+)/.exec(fileName);
  return m?.[1] ?? null;
}

/**
 * Limpa scripts temporários (`.vbs`, `.ps1`), downloads parciais (`.part`) e instaladores antigos em `updatesDir`,
 * preservando eventuais arquivos listados em `keepFileNames` ou versões estritamente superiores a `currentVersion`.
 */
export function cleanupOldUpdateArtifacts(
  updatesDir: string,
  keepFileNames: string[] = [],
  options?: { currentVersion?: string | null },
): number {
  if (!updatesDir || !existsSync(updatesDir)) return 0;
  const keepSet = new Set(keepFileNames.map((f) => basename(f).toLowerCase()));
  const currentVer = options?.currentVersion?.trim() || null;
  let removed = 0;

  let entries: string[] = [];
  try {
    entries = readdirSync(updatesDir);
  } catch {
    return 0;
  }

  for (const name of entries) {
    const lower = name.toLowerCase();
    const fullPath = join(updatesDir, name);
    if (keepSet.has(lower)) continue;

    const isTempLauncherOrPart =
      /^apply-update-.*\.(vbs|ps1|cmd)$/i.test(name) || lower.endsWith(".part");
    const isInstallerArchive =
      /^(CriativoOS-Setup-|CriativoOS-|criativo-bundle-).*\.(exe|tar\.gz|dmg|zip|appimage|json)$/i.test(
        name,
      );

    if (!isTempLauncherOrPart && !isInstallerArchive) continue;

    if (isInstallerArchive && currentVer) {
      const fileVer = extractVersionFromArtifactName(name);
      if (fileVer && compareSimpleSemver(fileVer, currentVer) > 0) {
        continue;
      }
    }

    try {
      rmSync(fullPath, { force: true });
      removed += 1;
    } catch {
      // ignora arquivo em uso
    }
  }

  return removed;
}

export interface NativeUpdateRelaunchParams {
  platform: NodeJS.Platform;
  currentPid: number;
  currentExePath: string;
  artifactPath: string;
  version?: string | null;
  appImagePath?: string | null;
  logFilePath?: string | null;
  scriptDir?: string | null;
  spawnImpl?: typeof spawn;
  openPathFallback?: (path: string) => void;
}

export interface NativeUpdateLaunchResult {
  launched: boolean;
  strategy:
    | "win32_nsis_native"
    | "win32_elevated_nsis"
    | "darwin_app_relaunch"
    | "linux_appimage_relaunch"
    | "shell_open_fallback";
  args?: string[];
  pid?: number | null;
}

export function resolveWindowsInstallScopeFlag(currentExePath: string): "/allusers" | "/currentuser" {
  const norm = currentExePath.replaceAll("/", "\\").toLowerCase();
  if (norm.includes("\\program files\\") || norm.includes("\\program files (x86)\\")) {
    return "/allusers";
  }
  return "/currentuser";
}

/**
 * Dispara atualização nativa diretamente (padrão OpenBot / electron-updater `--updated --force-run`),
 * pulando a seleção de escopo (`/currentuser` ou `/allusers`), exibindo a janela nativa NSIS
 * com barra de progresso e relançando o app automaticamente.
 */
export function launchNativeUpdateAndRelaunch(
  params: NativeUpdateRelaunchParams,
): NativeUpdateLaunchResult {
  const lowerArtifact = params.artifactPath.toLowerCase();
  const spawnFn = params.spawnImpl ?? spawn;

  if (params.platform === "win32" && lowerArtifact.endsWith(".exe")) {
    const installScopeFlag = resolveWindowsInstallScopeFlag(params.currentExePath);
    const args = ["--updated", "--force-run", installScopeFlag];
    appendUpdaterLogLine(
      params.logFilePath,
      `[AutoUpdate] Iniciando instalador NSIS nativo: "${params.artifactPath}" ${args.join(" ")} (pidAtual=${params.currentPid}, ver=${params.version ?? "n/d"})`,
    );

    try {
      const installerProc = spawnFn(params.artifactPath, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      installerProc.unref();
      if (typeof installerProc.pid === "number" && installerProc.pid > 0) {
        appendUpdaterLogLine(
          params.logFilePath,
          `[AutoUpdate] Instalador NSIS iniciado com sucesso (pid=${installerProc.pid}).`,
        );
        return {
          launched: true,
          strategy: "win32_nsis_native",
          args,
          pid: installerProc.pid,
        };
      }
    } catch (err) {
      appendUpdaterLogLine(
        params.logFilePath,
        `[AutoUpdate] Falha ao iniciar instalador direto (${err instanceof Error ? err.message : String(err)}); tentando elevação PowerShell.`,
      );
    }

    try {
      const psExe = resolveWindowsSystemExecutable(
        ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
        "powershell.exe",
      );
      const escapedInstaller = params.artifactPath.replace(/'/g, "''");
      const psCmd = `Start-Process -FilePath '${escapedInstaller}' -ArgumentList '--updated','--force-run','${installScopeFlag}' -Verb RunAs`;
      const elevProc = spawnFn(
        psExe,
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psCmd],
        {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      elevProc.unref();
      appendUpdaterLogLine(
        params.logFilePath,
        `[AutoUpdate] Instalador NSIS iniciado com elevação RunAs (pid=${elevProc.pid ?? "n/d"}).`,
      );
      return {
        launched: true,
        strategy: "win32_elevated_nsis",
        args,
        pid: elevProc.pid ?? null,
      };
    } catch (err2) {
      appendUpdaterLogLine(
        params.logFilePath,
        `[AutoUpdate] Fallback para shell.openPath após erro no launcher elevado: ${err2 instanceof Error ? err2.message : String(err2)}`,
      );
    }
  }

  if (params.platform === "darwin" && lowerArtifact.endsWith(".zip")) {
    const appMarker = ".app/Contents/MacOS/";
    const idx = params.currentExePath.indexOf(appMarker);
    if (idx > 0) {
      const appBundlePath = params.currentExePath.slice(0, idx + 4);
      const macScript = [
        'target_pid="$CRIATIVO_UPDATER_PID"',
        'while kill -0 "$target_pid" 2>/dev/null; do sleep 0.25; done',
        'tmp_dir=$(mktemp -d)',
        'ditto -xk "$CRIATIVO_UPDATER_INSTALLER" "$tmp_dir" 2>/dev/null || unzip -q "$CRIATIVO_UPDATER_INSTALLER" -d "$tmp_dir" 2>/dev/null',
        'new_app=$(find "$tmp_dir" -maxdepth 2 -name "*.app" -type d | head -n 1)',
        'if [ -n "$new_app" ]; then bak_app="${CRIATIVO_UPDATER_APP}.bak.$$"; rm -rf "$bak_app"; if mv "$CRIATIVO_UPDATER_APP" "$bak_app"; then if mv "$new_app" "$CRIATIVO_UPDATER_APP"; then rm -rf "$bak_app"; else mv "$bak_app" "$CRIATIVO_UPDATER_APP" 2>/dev/null || true; fi; fi; fi',
        'rm -rf "$tmp_dir"',
        'open -n "$CRIATIVO_UPDATER_APP"',
      ].join("; ");
      const helper = spawnFn("/bin/sh", ["-c", macScript], {
        detached: true,
        stdio: "ignore",
        env: {
          ...process.env,
          CRIATIVO_UPDATER_PID: String(params.currentPid),
          CRIATIVO_UPDATER_INSTALLER: params.artifactPath,
          CRIATIVO_UPDATER_APP: appBundlePath,
        },
      });
      helper.unref();
      return { launched: true, strategy: "darwin_app_relaunch", pid: helper.pid ?? null };
    }
  }

  if (
    params.platform === "linux" &&
    lowerArtifact.endsWith(".appimage") &&
    params.appImagePath &&
    params.appImagePath.trim().length > 0
  ) {
    const linuxScript = [
      'target_pid="$CRIATIVO_UPDATER_PID"',
      'while kill -0 "$target_pid" 2>/dev/null; do sleep 0.25; done',
      'tmp_app="${CRIATIVO_UPDATER_APPIMAGE}.new.$$"',
      'if cp -f "$CRIATIVO_UPDATER_INSTALLER" "$tmp_app" && chmod +x "$tmp_app" && mv -f "$tmp_app" "$CRIATIVO_UPDATER_APPIMAGE"; then "$CRIATIVO_UPDATER_APPIMAGE" >/dev/null 2>&1 & else rm -f "$tmp_app"; fi',
    ].join("; ");
    const helper = spawnFn("/bin/sh", ["-c", linuxScript], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        CRIATIVO_UPDATER_PID: String(params.currentPid),
        CRIATIVO_UPDATER_INSTALLER: params.artifactPath,
        CRIATIVO_UPDATER_APPIMAGE: params.appImagePath,
      },
    });
    helper.unref();
    return { launched: true, strategy: "linux_appimage_relaunch", pid: helper.pid ?? null };
  }

  params.openPathFallback?.(params.artifactPath);
  return { launched: true, strategy: "shell_open_fallback" };
}

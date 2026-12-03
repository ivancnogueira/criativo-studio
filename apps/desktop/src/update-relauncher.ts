import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

function resolveWindowsSystemExecutable(relativeSegments: string[], fallbackName: string): string {
  const sysRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const candidate = join(sysRoot, ...relativeSegments);
  return existsSync(candidate) ? candidate : fallbackName;
}

/**
 * Gera script VBScript mínimo para iniciar o PowerShell de forma desacoplada e 100% invisível no Windows,
 * garantindo sobrevivência do updater após `app.exit(0)` imediato do processo Electron.
 */
export function buildWindowsVbsHiddenLauncher(psExePath: string, ps1Path: string): string {
  const esc = (v: string) => v.replace(/"/g, '""');
  const cmdLine = `"${esc(psExePath)}" -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -WindowStyle Hidden -File "${esc(ps1Path)}"`;
  return [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "${cmdLine}", 0, False`,
  ].join("\r\n");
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
  openPathFallback?: (path: string) => void;
}

/**
 * Gera o script PowerShell (gravado em arquivo temporário `.ps1` e alimentado via variáveis
 * CRIATIVO_UPDATER_*) que aguarda todos os processos do CriativoOS fecharem, libera travas
 * residuais de arquivo, executa o instalador NSIS em `/S /currentuser --updated` com retry/fallback
 * e reabre o app automaticamente.
 */
export function buildWindowsUpdateRelaunchScript(): string {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$targetPid = 0",
    "[int]::TryParse($env:CRIATIVO_UPDATER_PID, [ref]$targetPid) | Out-Null",
    "$installer = $env:CRIATIVO_UPDATER_INSTALLER",
    "$exePath = $env:CRIATIVO_UPDATER_EXE",
    "$ver = $env:CRIATIVO_UPDATER_VERSION",
    "$installDir = if ($exePath) { Split-Path -Parent $exePath } else { '' }",
    "$logPath = if ($env:CRIATIVO_UPDATER_LOG) { $env:CRIATIVO_UPDATER_LOG } elseif ($installer) { Join-Path (Split-Path -Parent $installer) 'updater.log' } else { Join-Path $env:TEMP 'criativo-updater.log' }",
    "function Write-UpdateLog([string]$msg) {",
    "  try {",
    "    $dir = Split-Path -Parent $logPath",
    "    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
    "    Add-Content -LiteralPath $logPath -Value (\"[\" + (Get-Date).ToString('o') + \"] \" + $msg) -Encoding UTF8",
    "  } catch {}",
    "}",
    "function Get-RunningStudioPids([string]$dirPath) {",
    "  $pids = New-Object System.Collections.Generic.List[int]",
    "  if (-not $dirPath) { return $pids }",
    "  $normDir = $dirPath.TrimEnd('\\').ToLowerInvariant()",
    "  try {",
    "    $procs = Get-CimInstance Win32_Process -Filter \"Name = 'CriativoOS.exe'\" -ErrorAction SilentlyContinue",
    "    foreach ($p in $procs) {",
    "      $ep = [string]$p.ExecutablePath",
    "      if ($ep -and $ep.ToLowerInvariant().StartsWith($normDir + '\\')) {",
    "        [void]$pids.Add([int]$p.ProcessId)",
    "      }",
    "    }",
    "  } catch {",
    "    foreach ($p in (Get-Process -Name 'CriativoOS' -ErrorAction SilentlyContinue)) {",
    "      try {",
    "        $ep = $p.Path",
    "        if ($ep -and $ep.ToLowerInvariant().StartsWith($normDir + '\\')) { [void]$pids.Add($p.Id) }",
    "      } catch {}",
    "    }",
    "  }",
    "  return $pids",
    "}",
    "Write-UpdateLog (\"Inicio updater PID=\" + $targetPid + \" ver=\" + $ver + \" installer=\" + $installer + \" exe=\" + $exePath)",
    "try {",
    "  $graceDeadline = (Get-Date).AddSeconds(12)",
    "  while ((Get-Date) -lt $graceDeadline) {",
    "    $mainAlive = ($targetPid -gt 0) -and [bool](Get-Process -Id $targetPid -ErrorAction SilentlyContinue)",
    "    $childPids = Get-RunningStudioPids $installDir",
    "    if (-not $mainAlive -and $childPids.Count -eq 0) { break }",
    "    Start-Sleep -Milliseconds 250",
    "  }",
    "  $leftover = Get-RunningStudioPids $installDir",
    "  if ($targetPid -gt 0 -and (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) -and ($leftover -notcontains $targetPid)) {",
    "    [void]$leftover.Add($targetPid)",
    "  }",
    "  if ($leftover.Count -gt 0) {",
    "    Write-UpdateLog (\"Encerrando processos residuais: \" + ($leftover -join ','))",
    "    foreach ($lid in $leftover) { Stop-Process -Id $lid -Force -ErrorAction SilentlyContinue }",
    "    Start-Sleep -Milliseconds 1500",
    "  }",
    "  $splashForm = $null",
    "  try {",
    "    Add-Type -AssemblyName System.Windows.Forms",
    "    Add-Type -AssemblyName System.Drawing",
    "    $splashForm = New-Object System.Windows.Forms.Form",
    "    $splashForm.FormBorderStyle = 'None'",
    "    $splashForm.StartPosition = 'CenterScreen'",
    "    $splashForm.Size = New-Object System.Drawing.Size(380, 126)",
    "    $splashForm.BackColor = [System.Drawing.Color]::FromArgb(20, 26, 22)",
    "    $splashForm.TopMost = $true",
    "    $splashForm.ShowInTaskbar = $false",
    "    $titleLbl = New-Object System.Windows.Forms.Label",
    "    $titleLbl.AutoSize = $false",
    "    $titleLbl.Dock = 'Fill'",
    "    $titleLbl.TextAlign = 'MiddleCenter'",
    "    $titleLbl.ForeColor = [System.Drawing.Color]::FromArgb(240, 240, 240)",
    "    $titleLbl.Font = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)",
    "    $verText = if ($ver) { ' v' + $ver } else { '' }",
    "    $titleLbl.Text = 'Atualizando CriativoOS' + $verText + \"`n\" + 'Instalando e reiniciando automaticamente...'",
    "    $splashForm.Controls.Add($titleLbl)",
    "    $splashForm.Show()",
    "    [System.Windows.Forms.Application]::DoEvents()",
    "  } catch { $splashForm = $null }",
    "  $nsExitCode = -1",
    "  if ($installer -and (Test-Path -LiteralPath $installer)) {",
    "    for ($attempt = 1; $attempt -le 2; $attempt++) {",
    "      Write-UpdateLog (\"Executando NSIS silencioso tentativa #\" + $attempt)",
    "      $proc = Start-Process -FilePath $installer -ArgumentList @('/S', '/currentuser', '--updated') -PassThru -WindowStyle Hidden",
    "      if ($proc) {",
    "        $instDeadline = (Get-Date).AddSeconds(180)",
    "        while (-not $proc.HasExited -and (Get-Date) -lt $instDeadline) {",
    "          if ($splashForm) { try { [System.Windows.Forms.Application]::DoEvents() } catch {} }",
    "          Start-Sleep -Milliseconds 150",
    "        }",
    "        if (-not $proc.HasExited) {",
    "          Write-UpdateLog 'Timeout de 180s no NSIS silencioso'",
    "          Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue",
    "          $nsExitCode = 1460",
    "        } else {",
    "          $nsExitCode = [int]$proc.ExitCode",
    "        }",
    "      }",
    "      Write-UpdateLog (\"Resultado NSIS tentativa #\" + $attempt + \" exitCode=\" + $nsExitCode)",
    "      if ($nsExitCode -eq 0) { break }",
    "      foreach ($lid in (Get-RunningStudioPids $installDir)) { Stop-Process -Id $lid -Force -ErrorAction SilentlyContinue }",
    "      Start-Sleep -Milliseconds 2000",
    "    }",
    "    if ($splashForm) { try { $splashForm.Close(); $splashForm.Dispose() } catch {}; $splashForm = $null }",
    "    if ($nsExitCode -ne 0) {",
    "      Write-UpdateLog 'Fallback: abrindo instalador assistido visivel'",
    "      Start-Process -FilePath $installer -ArgumentList @('/currentuser', '--updated')",
    "      return",
    "    }",
    "  } else {",
    "    Write-UpdateLog 'Instalador nao encontrado no disco; abortando etapa NSIS'",
    "  }",
    "  if ($splashForm) { try { $splashForm.Close(); $splashForm.Dispose() } catch {}; $splashForm = $null }",
    "  Start-Sleep -Milliseconds 800",
    "  $alreadyUp = Get-RunningStudioPids $installDir",
    "  if ($alreadyUp.Count -eq 0 -and $exePath -and (Test-Path -LiteralPath $exePath)) {",
    "    try {",
    "      Write-UpdateLog (\"Reabrindo CriativoOS: \" + $exePath)",
    "      Start-Process -FilePath $exePath -WorkingDirectory $installDir",
    "    } catch {",
    "      Start-Sleep -Milliseconds 1500",
    "      Start-Process -FilePath $exePath -WorkingDirectory $installDir",
    "    }",
    "  } else {",
    "    Write-UpdateLog (\"Relaunch dispensado (processos ja ativos: \" + ($alreadyUp -join ',') + \")\")",
    "  }",
    "} finally {",
    "  if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {",
    "    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue",
    "  }",
    "  if ($env:CRIATIVO_UPDATER_LAUNCHER -and (Test-Path -LiteralPath $env:CRIATIVO_UPDATER_LAUNCHER)) {",
    "    Remove-Item -LiteralPath $env:CRIATIVO_UPDATER_LAUNCHER -Force -ErrorAction SilentlyContinue",
    "  }",
    "}",
  ].join("\r\n");
}

/**
 * Dispara atualização nativa em segundo plano após o encerramento do processo atual e reabre o CriativoOS.
 */
export function launchNativeUpdateAndRelaunch(params: NativeUpdateRelaunchParams): {
  launched: boolean;
  strategy: "win32_powershell_relaunch" | "darwin_app_relaunch" | "linux_appimage_relaunch" | "shell_open_fallback";
  pid?: number | null;
  launcherMode?: "wscript_vbs" | "cmd_start" | "direct";
} {
  const lowerArtifact = params.artifactPath.toLowerCase();

  if (params.platform === "win32" && lowerArtifact.endsWith(".exe")) {
    const script = buildWindowsUpdateRelaunchScript();
    const scriptTargetDir = params.scriptDir?.trim() || dirname(params.artifactPath);
    mkdirSync(scriptTargetDir, { recursive: true });
    const ts = Date.now();
    const ps1Path = join(scriptTargetDir, `apply-update-${ts}.ps1`);
    writeFileSync(ps1Path, `\uFEFF${script}`, "utf8");

    const psExe = resolveWindowsSystemExecutable(
      ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
      "powershell.exe",
    );
    const wscriptExe = resolveWindowsSystemExecutable(["System32", "wscript.exe"], "wscript.exe");
    const cmdExe = resolveWindowsSystemExecutable(["System32", "cmd.exe"], "cmd.exe");
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      CRIATIVO_UPDATER_PID: String(params.currentPid),
      CRIATIVO_UPDATER_INSTALLER: params.artifactPath,
      CRIATIVO_UPDATER_EXE: params.currentExePath,
      CRIATIVO_UPDATER_VERSION: params.version?.trim() ?? "",
      ...(params.logFilePath ? { CRIATIVO_UPDATER_LOG: params.logFilePath } : {}),
    };

    try {
      const vbsPath = join(scriptTargetDir, `apply-update-${ts}.vbs`);
      writeFileSync(vbsPath, buildWindowsVbsHiddenLauncher(psExe, ps1Path), "utf8");
      const helper = spawn(wscriptExe, ["//B", "//Nologo", vbsPath], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...baseEnv, CRIATIVO_UPDATER_LAUNCHER: vbsPath },
      });
      helper.unref();
      if (typeof helper.pid === "number" && helper.pid > 0) {
        return {
          launched: true,
          strategy: "win32_powershell_relaunch",
          pid: helper.pid,
          launcherMode: "wscript_vbs",
        };
      }
    } catch {
      // fallback para cmd /c start /b /min abaixo
    }

    const helper = spawn(
      cmdExe,
      [
        "/d",
        "/c",
        "start",
        '""',
        "/b",
        "/min",
        psExe,
        "-NoProfile",
        "-NonInteractive",
        "-InputFormat",
        "None",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-File",
        ps1Path,
      ],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: baseEnv,
      },
    );
    helper.unref();
    return {
      launched: true,
      strategy: "win32_powershell_relaunch",
      pid: helper.pid ?? null,
      launcherMode: "cmd_start",
    };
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
      const helper = spawn("/bin/sh", ["-c", macScript], {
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
      return { launched: true, strategy: "darwin_app_relaunch" };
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
    const helper = spawn("/bin/sh", ["-c", linuxScript], {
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
    return { launched: true, strategy: "linux_appimage_relaunch" };
  }

  params.openPathFallback?.(params.artifactPath);
  return { launched: true, strategy: "shell_open_fallback" };
}

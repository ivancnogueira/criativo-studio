import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { sanitizeChildEnv } from "../engine/sandbox/process-confinement.ts";

export interface NativeFolderPickResult {
  canceled: boolean;
  path: string | null;
  unsupported?: boolean;
  error?: string;
}

export function isLoopbackRemoteAddress(remoteAddress: string | undefined | null): boolean {
  const clean = String(remoteAddress ?? "").trim().toLowerCase();
  return (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "::ffff:127.0.0.1" ||
    clean === "localhost"
  );
}

function tryPickFolderViaElectronParentIpc(
  ackTimeoutMs = 1_500,
  resultTimeoutMs = 180_000,
): Promise<NativeFolderPickResult | null> {
  if (typeof process.send !== "function") {
    return Promise.resolve(null);
  }
  const requestId = `pick-${randomUUID()}`;
  return new Promise((resolveIpc) => {
    let settled = false;
    let acked = false;

    const cleanup = () => {
      process.off("message", onMessage);
      clearTimeout(ackTimer);
      clearTimeout(resultTimer);
    };

    const finish = (value: NativeFolderPickResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveIpc(value);
    };

    const onMessage = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const msg = raw as Record<string, unknown>;
      if (msg.requestId !== requestId) return;
      if (msg.type === "criativo:pick-folder-ack") {
        acked = true;
        clearTimeout(ackTimer);
        return;
      }
      if (msg.type === "criativo:pick-folder-result") {
        const pickedPath = typeof msg.path === "string" && msg.path.trim() ? msg.path.trim() : null;
        const errMsg = typeof msg.error === "string" && msg.error.trim() ? msg.error.trim() : undefined;
        finish({
          canceled: Boolean(msg.canceled) || !pickedPath,
          path: pickedPath,
          ...(errMsg ? { error: errMsg } : {}),
        });
      }
    };

    const ackTimer = setTimeout(() => {
      if (!acked) finish(null);
    }, ackTimeoutMs);

    const resultTimer = setTimeout(() => {
      finish({ canceled: true, path: null });
    }, resultTimeoutMs);

    process.on("message", onMessage);
    try {
      process.send?.({ type: "criativo:request-pick-folder", requestId });
    } catch {
      finish(null);
    }
  });
}

function runPickerCommand(
  binary: string,
  args: string[],
  options?: { timeoutMs?: number; windowsHide?: boolean },
): Promise<{ exitCode: number; stdout: string; stderr: string; enoent?: boolean }> {
  const timeoutMs = options?.timeoutMs ?? 120_000;
  const windowsHide = options?.windowsHide ?? true;
  return new Promise((resolveRun) => {
    const { env } = sanitizeChildEnv({
      passthroughKeys: ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"],
    });
    execFile(
      binary,
      args,
      { timeout: timeoutMs, windowsHide, maxBuffer: 256 * 1024, env },
      (error, stdout, stderr) => {
        if (!error) {
          resolveRun({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
          return;
        }
        const errObj = error as NodeJS.ErrnoException & { code?: number | string };
        resolveRun({
          exitCode: typeof errObj.code === "number" ? errObj.code : 1,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? error.message ?? ""),
          enoent: errObj.code === "ENOENT",
        });
      },
    );
  });
}

function buildWindowsModernFolderPickerScript(): string {
  const csCode = `
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class CriativoModernFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialogCom {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler(IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);

  public static string Pick(string title) {
    using (var owner = new Form()) {
      owner.TopMost = true;
      owner.StartPosition = FormStartPosition.CenterScreen;
      owner.FormBorderStyle = FormBorderStyle.FixedToolWindow;
      owner.Width = 1;
      owner.Height = 1;
      owner.ShowInTaskbar = true;
      owner.Opacity = 0.01;
      owner.Show();
      owner.Activate();
      SetForegroundWindow(owner.Handle);
      try {
        var dialog = (IFileDialog)new FileOpenDialogCom();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | 0x00000020u | 0x00000040u);
        dialog.SetTitle(title);
        int hr = dialog.Show(owner.Handle);
        if (hr != 0) return "";
        IShellItem item;
        dialog.GetResult(out item);
        string path;
        item.GetDisplayName(0x80058000u, out path);
        return path ?? "";
      } catch {
        using (var fb = new FolderBrowserDialog()) {
          fb.Description = title;
          fb.ShowNewFolderButton = true;
          return fb.ShowDialog(owner) == DialogResult.OK ? (fb.SelectedPath ?? "") : "";
        }
      }
    }
  }
}
`;
  const encodedCs = Buffer.from(csCode, "utf8").toString("base64");
  return [
    "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "try { [Console]::OutputEncoding = $OutputEncoding } catch {}",
    "Add-Type -AssemblyName System.Windows.Forms",
    `$cs = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedCs}'))`,
    "Add-Type -TypeDefinition $cs -ReferencedAssemblies System.Windows.Forms",
    "$picked = [CriativoModernFolderPicker]::Pick('Selecionar Pasta Autorizada')",
    "if ($picked) { [Console]::Out.Write($picked) }",
  ].join("; ");
}

/**
 * Abre o seletor nativo de pastas do sistema operacional (Windows, macOS ou Linux)
 * quando o Cockpit Web é acessado via navegador local (`127.0.0.1`) fora do Electron.
 * Quando gerenciado pelo Electron Desktop, delega primeiro via IPC ao `dialog.showOpenDialog`
 * em primeiro plano; em modo Node puro, usa o diálogo nativo moderno de cada plataforma.
 */
export async function pickNativeLocalFolder(
  platform: NodeJS.Platform = process.platform,
): Promise<NativeFolderPickResult> {
  const fromElectronParent = await tryPickFolderViaElectronParentIpc();
  if (fromElectronParent) {
    return fromElectronParent;
  }

  if (platform === "win32") {
    const res = await runPickerCommand(
      "powershell.exe",
      [
        "-NoProfile",
        "-STA",
        "-WindowStyle",
        "Hidden",
        "-Command",
        buildWindowsModernFolderPickerScript(),
      ],
      { windowsHide: false },
    );
    const picked = res.stdout.trim();
    if (picked) return { canceled: false, path: picked };
    if (res.exitCode === 0) return { canceled: true, path: null };
    return {
      canceled: true,
      path: null,
      error: "Não foi possível abrir o seletor de pastas do Windows. Cole o caminho manualmente.",
    };
  }

  if (platform === "darwin") {
    const res = await runPickerCommand("osascript", [
      "-e",
      'tell application "System Events" to activate',
      "-e",
      'POSIX path of (choose folder with prompt "Selecionar Pasta Autorizada")',
    ]);
    const picked = res.stdout.trim().replace(/\/+$/, "") || null;
    if (res.exitCode === 0 && picked) return { canceled: false, path: picked };
    if (/User canceled|-128/i.test(res.stderr)) return { canceled: true, path: null };
    return {
      canceled: true,
      path: null,
      error: "Não foi possível abrir o seletor de pastas do macOS. Cole o caminho manualmente.",
    };
  }

  if (platform === "linux") {
    const zenity = await runPickerCommand("zenity", [
      "--file-selection",
      "--directory",
      "--title=Selecionar Pasta Autorizada",
    ]);
    if (!zenity.enoent) {
      const picked = zenity.stdout.trim();
      if (zenity.exitCode === 0 && picked) return { canceled: false, path: picked };
      if (zenity.exitCode === 1 || zenity.exitCode === 5) return { canceled: true, path: null };
    }
    const kdialog = await runPickerCommand("kdialog", [
      "--getexistingdirectory",
      process.env.HOME || "/",
      "--title",
      "Selecionar Pasta Autorizada",
    ]);
    if (!kdialog.enoent) {
      const picked = kdialog.stdout.trim();
      if (kdialog.exitCode === 0 && picked) return { canceled: false, path: picked };
      if (kdialog.exitCode === 1) return { canceled: true, path: null };
    }
    return {
      canceled: true,
      path: null,
      unsupported: true,
      error: "Seletor gráfico indisponível neste Linux (instale 'zenity' ou 'kdialog', ou cole o caminho manualmente).",
    };
  }

  return {
    canceled: true,
    path: null,
    unsupported: true,
    error: "Seletor gráfico indisponível nesta plataforma. Cole o caminho manualmente.",
  };
}

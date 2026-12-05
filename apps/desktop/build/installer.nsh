!macro customInstall
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
    SetAutoClose true
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
    !insertmacro quitSuccess
  ${endIf}
!macroend

!macro customInstall
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
    SetAutoClose true
    !insertmacro doStartApp
    !insertmacro quitSuccess
  ${endIf}
!macroend

; Ganchos do instalador NSIS (tauri.conf.json: bundle.windows.nsis.installerHooks).
; Desinstalar tira o registro de navegador que o Kestrel faz ao abrir (src/padrao.rs).
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Kestrel"
  DeleteRegKey HKCU "Software\Classes\KestrelHTML"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Kestrel"
!macroend

!macro customHeader
  ShowInstDetails show
  !ifdef BUILD_UNINSTALLER
    ShowUninstDetails show
  !endif
!macroend

!macro customInstall
  DetailPrint "Finalizing ${PRODUCT_NAME} setup..."
!macroend

!macro customUnInstallSection
  Section /o "un.Delete Logs & Update Cache" SEC_UN_LOGS
    ${ifNot} ${isUpdated}
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      RMDir /r "$APPDATA\micro-torrent\logs"
      RMDir /r "$APPDATA\micro-torrent\updates"
      RMDir /r "$APPDATA\micro-torrent\Cache"
      RMDir /r "$APPDATA\micro-torrent\Code Cache"
      RMDir /r "$APPDATA\micro-torrent\GPUCache"
      RMDir /r "$APPDATA\MicroTorrent\logs"
      RMDir /r "$APPDATA\MicroTorrent\updates"
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}
    ${endif}
  SectionEnd

  Section /o "un.Delete Settings & Saved Torrent List (AppData)" SEC_UN_SETTINGS
    ${ifNot} ${isUpdated}
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      RMDir /r "$APPDATA\micro-torrent"
      RMDir /r "$APPDATA\MicroTorrent"
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}
    ${endif}
  SectionEnd
!macroend

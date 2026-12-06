!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Instalar Luma"
  !define MUI_WELCOMEPAGE_TEXT "Este asistente instalará Luma en tu equipo. Pulsa Siguiente para elegir dónde instalarlo."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW LumaShowInstallProgress
!macroend

!ifndef BUILD_UNINSTALLER
Function LumaShowInstallProgress
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1004
  StrCmp $1 0 done
  ; PBS_MARQUEE and PBM_SETMARQUEE. The NSIS instruction counter cannot measure extraction.
  System::Call 'user32::GetWindowLongW(p r1, i -16) i.r2'
  IntOp $2 $2 | 0x08
  System::Call 'user32::SetWindowLongW(p r1, i -16, i r2) i'
  SendMessage $1 0x040A 1 32
  done:
FunctionEnd
!endif

!macro customInstall
  ; Discard only generated pages left by earlier builds in this directory.
  RMDir /r "$INSTDIR\resources\web\.next\server\route-cache"
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Instalar Luma"
  !define MUI_WELCOMEPAGE_TEXT "Este asistente instalará Luma en tu equipo. Pulsa Siguiente para elegir dónde instalarlo."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInstall
  ; Discard only generated pages left by earlier builds in this directory.
  RMDir /r "$INSTDIR\resources\web\.next\server\route-cache"
!macroend

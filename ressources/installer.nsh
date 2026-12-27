; Lu par electron-builder avant son propre modèle.
;
; Le composant StdUtils 1.14, livré avec electron-builder, abîme la mémoire quand il lit la ligne de
; commande. Sur Windows 11 récent (24H2 et après), l'installeur et le désinstalleur s'arrêtent alors avec
; 0xC0000374, et une mise à jour peut vider le dossier de l'app (electron-builder n° 10721).
; On lit donc la ligne de commande sans ce composant.
; À retirer quand electron-builder livrera un StdUtils corrigé.

; « --nom » est-il présent ? Répond "true" ou "false". Ne touche ni aux registres, ni au témoin d'erreur.
; Sans LogicLib : le modèle s'en sert déjà à l'intérieur d'un ${If}.
!macroundef _StdU_TestParameter
!macro _StdU_TestParameter out name
  !define /redef TDECK_N ${__COUNTER__}
  Push $0
  Push $1
  Push $2
  Push $3
  StrLen $3 " --${name}"
  StrCpy $0 0
  StrCpy $2 "false"
  suivant_${TDECK_N}:
    StrCpy $1 $CMDLINE 1 $0
    StrCmp $1 "" fini_${TDECK_N}
    StrCpy $1 $CMDLINE $3 $0
    StrCmp $1 " --${name}" 0 avancer_${TDECK_N}
    IntOp $1 $0 + $3
    StrCpy $1 $CMDLINE 1 $1
    StrCmp $1 "" trouve_${TDECK_N}
    StrCmp $1 " " trouve_${TDECK_N}
  avancer_${TDECK_N}:
    IntOp $0 $0 + 1
    Goto suivant_${TDECK_N}
  trouve_${TDECK_N}:
    StrCpy $2 "true"
  fini_${TDECK_N}:
  Pop $3
  Exch $2
  Exch
  Pop $1
  Exch
  Pop $0
  Pop ${out}
!macroend

; $CMDLINE est coupée avant « /D= » par NSIS : on demande la ligne entière à Windows.
!macroundef _StdU_GetAllParams
!macro _StdU_GetAllParams out truncate
  System::Call 'kernel32::GetCommandLine()t.s'
  Pop ${out}
!macroend

; Seulement pour les installeurs qui téléchargent l'app. S'il servait un jour, le savoir à la fabrication.
!macroundef _StdU_GetParameter
!macro _StdU_GetParameter out name default
  !error "StdUtils.GetParameter abime la memoire : voir ressources/installer.nsh"
!macroend

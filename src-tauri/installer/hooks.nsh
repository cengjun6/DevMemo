; DevMemo version_1.1.0-b - Tauri 2 Official NSIS Installer Hooks
; IMPORTANT: Do NOT define Function .onInit, Function un.onInit, MUI pages, or colliding labels.
; All custom logic is strictly encapsulated in the standard Tauri 2 hook macros:
;   NSIS_HOOK_PREINSTALL
;   NSIS_HOOK_POSTINSTALL
;   NSIS_HOOK_PREFINISHPAGE
;   NSIS_HOOK_PREUNINSTALL
;   NSIS_HOOK_POSTUNINSTALL

!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define DEVMEMO_CURRENT_APP_VERSION "version_1.1.0-b"
!define DEVMEMO_SCHEMA_VERSION "2"
!define DEVMEMO_RUNTIME "tauri2"
!define DEVMEMO_WEBVIEW2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define DEVMEMO_WEBVIEW2_KEY "SOFTWARE\Microsoft\EdgeUpdate\Clients\${DEVMEMO_WEBVIEW2_GUID}"
!define DEVMEMO_WEBVIEW2_URL "https://developer.microsoft.com/microsoft-edge/webview2/"
!define DEVMEMO_REG_KEY "Software\DevMemo"
!define DEVMEMO_VER_ALPHABET "0123456789abcdefghijklmnopqrstuvwxyz-."

Var /GLOBAL DM_Ret
Var /GLOBAL DM_WebView2Ver
Var /GLOBAL DM_ExistingVer
Var /GLOBAL DM_ExistingDir
Var /GLOBAL DM_CmpResult
Var /GLOBAL DM_IsUpgrade
Var /GLOBAL DM_PV_Valid
Var /GLOBAL DM_PV_Major
Var /GLOBAL DM_PV_Minor
Var /GLOBAL DM_PV_Patch
Var /GLOBAL DM_PV_Pre
Var /GLOBAL DM_SegCmp
Var /GLOBAL DM_A_Maj
Var /GLOBAL DM_A_Min
Var /GLOBAL DM_A_Pat
Var /GLOBAL DM_A_Pre
Var /GLOBAL DM_B_Maj
Var /GLOBAL DM_B_Min
Var /GLOBAL DM_B_Pat
Var /GLOBAL DM_B_Pre

; ============================================================================
; Helper Macro: Case-insensitive substring search
; Sets _out to "1" if _haystack contains _needle, else "0".
; ============================================================================
!macro DM_StrContains _haystack _needle _out
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5

  StrCpy $0 `${_haystack}`
  StrCpy $1 `${_needle}`
  StrCpy $DM_Ret "0"
  StrLen $2 $0
  StrLen $3 $1

  ${If} $3 = 0
    StrCpy $DM_Ret "1"
  ${ElseIf} $2 >= $3
    StrCpy $4 0
    IntOp $2 $2 - $3
    ${Do}
      ${If} $4 > $2
        ${ExitDo}
      ${EndIf}
      StrCpy $5 $0 $3 $4
      ${If} $5 == $1
        StrCpy $DM_Ret "1"
        ${ExitDo}
      ${EndIf}
      IntOp $4 $4 + 1
    ${Loop}
  ${EndIf}

  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Case-insensitive suffix check
; Sets _out to "1" if _str ends with _suffix, else "0".
; ============================================================================
!macro DM_EndsWithCI _str _suffix _out
  Push $0
  Push $1
  Push $2
  Push $3

  StrCpy $0 `${_str}`
  StrCpy $1 `${_suffix}`
  StrCpy $DM_Ret "0"
  StrLen $2 $0
  StrLen $3 $1

  ${If} $3 = 0
    StrCpy $DM_Ret "1"
  ${ElseIf} $2 >= $3
    IntOp $2 $2 - $3
    StrCpy $2 $0 $3 $2
    ${If} $2 == $1
      StrCpy $DM_Ret "1"
    ${EndIf}
  ${EndIf}

  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Extract "appVersion" value from devmemo-version.json
; Pure NSIS line-by-line parser; works for minified and pretty-printed JSON.
; Sets _out to the version string or "" if missing/unreadable.
; ============================================================================
!macro DM_ReadAppVersionFromJson _file _out
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7

  StrCpy $DM_Ret ""
  StrCpy $7 ""

  ${If} ${FileExists} `${_file}`
    ClearErrors
    FileOpen $0 `${_file}` r
    ${IfNot} ${Errors}
      ${Do}
        ClearErrors
        FileRead $0 $1
        ${If} ${Errors}
          ${ExitDo}
        ${EndIf}

        StrLen $2 $1
        StrCpy $3 0
        ; Search for "appVersion" (12 chars including quotes)
        ${If} $2 >= 12
          IntOp $4 $2 - 12
          ${Do}
            ${If} $3 > $4
              ${ExitDo}
            ${EndIf}
            StrCpy $5 $1 12 $3
            ${If} $5 == '"appVersion"'
              IntOp $3 $3 + 12
              ; Skip whitespace and colon
              ${Do}
                ${If} $3 >= $2
                  ${ExitDo}
                ${EndIf}
                StrCpy $6 $1 1 $3
                ${If} $6 == " "
                ${OrIf} $6 == "$\t"
                ${OrIf} $6 == ":"
                  IntOp $3 $3 + 1
                ${Else}
                  ${ExitDo}
                ${EndIf}
              ${Loop}
              ; Expect opening quote
              ${If} $3 < $2
                StrCpy $6 $1 1 $3
                ${If} $6 == '"'
                  IntOp $3 $3 + 1
                  ${Do}
                    ${If} $3 >= $2
                      ${ExitDo}
                    ${EndIf}
                    StrCpy $6 $1 1 $3
                    ${If} $6 == '"'
                      ${ExitDo}
                    ${EndIf}
                    StrCpy $7 "$7$6"
                    IntOp $3 $3 + 1
                  ${Loop}
                ${EndIf}
              ${EndIf}
              ${ExitDo}
            ${EndIf}
            IntOp $3 $3 + 1
          ${Loop}
        ${EndIf}

        ${If} $7 != ""
          ${ExitDo}
        ${EndIf}
      ${Loop}
      FileClose $0
    ${EndIf}
  ${EndIf}

  StrCpy $DM_Ret $7
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Check if string is non-empty ASCII digits
; Sets _out to "1" if all chars are '0'-'9', else "0".
; ============================================================================
!macro DM_IsAsciiDigits _s _out
  Push $0
  Push $1
  Push $2
  Push $3

  StrCpy $0 `${_s}`
  StrLen $1 $0
  StrCpy $DM_Ret "0"

  ${If} $1 > 0
    StrCpy $DM_Ret "1"
    StrCpy $2 0
    ${Do}
      ${If} $2 >= $1
        ${ExitDo}
      ${EndIf}
      StrCpy $3 $0 1 $2
      ${If} $3 != "0"
      ${AndIf} $3 != "1"
      ${AndIf} $3 != "2"
      ${AndIf} $3 != "3"
      ${AndIf} $3 != "4"
      ${AndIf} $3 != "5"
      ${AndIf} $3 != "6"
      ${AndIf} $3 != "7"
      ${AndIf} $3 != "8"
      ${AndIf} $3 != "9"
        StrCpy $DM_Ret "0"
        ${ExitDo}
      ${EndIf}
      IntOp $2 $2 + 1
    ${Loop}
  ${EndIf}

  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Parse version string into DM_PV_* globals
; Accepts optional "version_" or "v" prefix (case-insensitive), M.m.p[-pre].
; ============================================================================
!macro DM_ParseVersion _raw
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7

  StrCpy $DM_PV_Valid "0"
  StrCpy $DM_PV_Major "0"
  StrCpy $DM_PV_Minor "0"
  StrCpy $DM_PV_Patch "0"
  StrCpy $DM_PV_Pre ""

  StrCpy $0 `${_raw}`

  ; Trim leading whitespace/CR/LF
  ${Do}
    StrCpy $1 $0 1
    ${If} $1 == " "
    ${OrIf} $1 == "$\t"
    ${OrIf} $1 == "$\r"
    ${OrIf} $1 == "$\n"
      StrCpy $0 $0 "" 1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  ; Trim trailing whitespace/CR/LF
  ${Do}
    StrCpy $1 $0 1 -1
    ${If} $1 == " "
    ${OrIf} $1 == "$\t"
    ${OrIf} $1 == "$\r"
    ${OrIf} $1 == "$\n"
      StrCpy $0 $0 -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}

  ; Strip optional "version_" or "v" prefix (StrCmp is case-insensitive)
  StrCpy $1 $0 8
  ${If} $1 == "version_"
    StrCpy $0 $0 "" 8
  ${Else}
    StrCpy $1 $0 1
    ${If} $1 == "v"
      StrCpy $0 $0 "" 1
    ${EndIf}
  ${EndIf}

  ; Split core ($4) and prerelease ($5) on first '-'
  StrLen $2 $0
  StrCpy $3 0
  StrCpy $4 $0
  StrCpy $5 ""
  ${Do}
    ${If} $3 >= $2
      ${ExitDo}
    ${EndIf}
    StrCpy $1 $0 1 $3
    ${If} $1 == "-"
      StrCpy $4 $0 $3
      IntOp $3 $3 + 1
      StrCpy $5 $0 "" $3
      ${If} $5 == ""
        StrCpy $4 ""
      ${EndIf}
      ${ExitDo}
    ${EndIf}
    IntOp $3 $3 + 1
  ${Loop}

  ; Split core ($4) on '.' into major, minor, patch
  StrLen $2 $4
  ${If} $2 > 0
    StrCpy $3 0
    StrCpy $DM_PV_Major ""
    StrCpy $DM_PV_Minor ""
    StrCpy $DM_PV_Patch ""
    StrCpy $6 0
    ${Do}
      ${If} $3 >= $2
        ${ExitDo}
      ${EndIf}
      StrCpy $1 $4 1 $3
      ${If} $1 == "."
        IntOp $6 $6 + 1
        ${If} $6 > 2
          ${ExitDo}
        ${EndIf}
      ${Else}
        ${If} $6 = 0
          StrCpy $DM_PV_Major "$DM_PV_Major$1"
        ${ElseIf} $6 = 1
          StrCpy $DM_PV_Minor "$DM_PV_Minor$1"
        ${Else}
          StrCpy $DM_PV_Patch "$DM_PV_Patch$1"
        ${EndIf}
      ${EndIf}
      IntOp $3 $3 + 1
    ${Loop}
    StrCpy $7 $6

    ${If} $7 = 2
      !insertmacro DM_IsAsciiDigits "$DM_PV_Major" $1
      ${If} $1 == "1"
        !insertmacro DM_IsAsciiDigits "$DM_PV_Minor" $1
        ${If} $1 == "1"
          !insertmacro DM_IsAsciiDigits "$DM_PV_Patch" $1
          ${If} $1 == "1"
            StrCpy $DM_PV_Valid "1"
            StrCpy $DM_PV_Pre $5
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; ============================================================================
; Helper Macro: ASCII case-insensitive char rank in DEVMEMO_VER_ALPHABET
; Sets _out to 0..37 if found, else 99.
; ============================================================================
!macro DM_CharRank _ch _out
  Push $0
  Push $1
  Push $2

  StrCpy $0 `${_ch}`
  StrCpy $1 0
  StrCpy $DM_Ret 99
  ${Do}
    ${If} $1 >= 38
      ${ExitDo}
    ${EndIf}
    StrCpy $2 "${DEVMEMO_VER_ALPHABET}" 1 $1
    ${If} $2 == $0
      StrCpy $DM_Ret $1
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
  ${Loop}

  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Compare two non-empty prerelease segments (case-insensitive)
;   - numeric vs numeric -> numeric order
;   - numeric vs alpha   -> numeric < alpha
;   - alpha vs alpha     -> ASCII lowercase lexicographic
; Sets $DM_SegCmp to "lt", "eq", or "gt".
; ============================================================================
!macro DM_ComparePreSeg _a _b
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8

  StrCpy $DM_SegCmp "eq"
  StrCpy $0 `${_a}`
  StrCpy $1 `${_b}`
  !insertmacro DM_IsAsciiDigits "$0" $2
  !insertmacro DM_IsAsciiDigits "$1" $3

  ${If} $2 == "1"
  ${AndIf} $3 == "1"
    ${If} $0 < $1
      StrCpy $DM_SegCmp "lt"
    ${ElseIf} $0 > $1
      StrCpy $DM_SegCmp "gt"
    ${EndIf}
  ${ElseIf} $2 == "1"
    StrCpy $DM_SegCmp "lt"
  ${ElseIf} $3 == "1"
    StrCpy $DM_SegCmp "gt"
  ${Else}
    StrLen $4 $0
    StrLen $5 $1
    StrCpy $6 0
    ${Do}
      ${If} $6 >= $4
      ${OrIf} $6 >= $5
        ${If} $4 < $5
          StrCpy $DM_SegCmp "lt"
        ${ElseIf} $4 > $5
          StrCpy $DM_SegCmp "gt"
        ${EndIf}
        ${ExitDo}
      ${EndIf}
      StrCpy $2 $0 1 $6
      StrCpy $3 $1 1 $6
      ${If} $2 != $3
        !insertmacro DM_CharRank "$2" $7
        !insertmacro DM_CharRank "$3" $8
        ${If} $7 < $8
          StrCpy $DM_SegCmp "lt"
        ${ElseIf} $7 > $8
          StrCpy $DM_SegCmp "gt"
        ${EndIf}
        ${ExitDo}
      ${EndIf}
      IntOp $6 $6 + 1
    ${Loop}
  ${EndIf}

  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; ============================================================================
; Helper Macro: Compare target version _a against current version _b
; Sets _out to "gt" | "eq" | "lt" | "invalid"
; Rule: 1.0.0-a < 1.0.0 < 1.1.0-a < 1.1.0
; ============================================================================
!macro DM_CompareVersion _a _b _out
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6

  StrCpy $DM_Ret "invalid"

  !insertmacro DM_ParseVersion `${_a}`
  ${If} $DM_PV_Valid == "1"
    StrCpy $DM_A_Maj $DM_PV_Major
    StrCpy $DM_A_Min $DM_PV_Minor
    StrCpy $DM_A_Pat $DM_PV_Patch
    StrCpy $DM_A_Pre $DM_PV_Pre

    !insertmacro DM_ParseVersion `${_b}`
    ${If} $DM_PV_Valid == "1"
      StrCpy $DM_B_Maj $DM_PV_Major
      StrCpy $DM_B_Min $DM_PV_Minor
      StrCpy $DM_B_Pat $DM_PV_Patch
      StrCpy $DM_B_Pre $DM_PV_Pre

      ${If} $DM_A_Maj < $DM_B_Maj
        StrCpy $DM_Ret "lt"
      ${ElseIf} $DM_A_Maj > $DM_B_Maj
        StrCpy $DM_Ret "gt"
      ${ElseIf} $DM_A_Min < $DM_B_Min
        StrCpy $DM_Ret "lt"
      ${ElseIf} $DM_A_Min > $DM_B_Min
        StrCpy $DM_Ret "gt"
      ${ElseIf} $DM_A_Pat < $DM_B_Pat
        StrCpy $DM_Ret "lt"
      ${ElseIf} $DM_A_Pat > $DM_B_Pat
        StrCpy $DM_Ret "gt"
      ${ElseIf} $DM_A_Pre == ""
      ${AndIf} $DM_B_Pre == ""
        StrCpy $DM_Ret "eq"
      ${ElseIf} $DM_A_Pre == ""
        StrCpy $DM_Ret "gt"
      ${ElseIf} $DM_B_Pre == ""
        StrCpy $DM_Ret "lt"
      ${Else}
        ; Compare dot-separated prerelease segments
        StrCpy $0 $DM_A_Pre
        StrCpy $1 $DM_B_Pre
        StrCpy $DM_Ret "eq"

        ${Do}
          ${If} $0 == ""
          ${AndIf} $1 == ""
            ${ExitDo}
          ${EndIf}
          ${If} $0 == ""
            StrCpy $DM_Ret "lt"
            ${ExitDo}
          ${EndIf}
          ${If} $1 == ""
            StrCpy $DM_Ret "gt"
            ${ExitDo}
          ${EndIf}

          ; Extract next segment from $0 into $2
          StrLen $4 $0
          StrCpy $5 0
          StrCpy $2 $0
          StrCpy $0 ""
          ${Do}
            ${If} $5 >= $4
              ${ExitDo}
            ${EndIf}
            StrCpy $6 $2 1 $5
            ${If} $6 == "."
              StrCpy $0 $2 "" $5
              StrCpy $0 $0 "" 1
              StrCpy $2 $2 $5
              ${ExitDo}
            ${EndIf}
            IntOp $5 $5 + 1
          ${Loop}

          ; Extract next segment from $1 into $3
          StrLen $4 $1
          StrCpy $5 0
          StrCpy $3 $1
          StrCpy $1 ""
          ${Do}
            ${If} $5 >= $4
              ${ExitDo}
            ${EndIf}
            StrCpy $6 $3 1 $5
            ${If} $6 == "."
              StrCpy $1 $3 "" $5
              StrCpy $1 $1 "" 1
              StrCpy $3 $3 $5
              ${ExitDo}
            ${EndIf}
            IntOp $5 $5 + 1
          ${Loop}

          !insertmacro DM_ComparePreSeg "$2" "$3"
          ${If} $DM_SegCmp != "eq"
            StrCpy $DM_Ret $DM_SegCmp
            ${ExitDo}
          ${EndIf}
        ${Loop}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${_out} $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Safely terminate running DevMemo.exe
; ============================================================================
!macro DM_CloseRunningApp
  Push $0
  DetailPrint "正在检查并关闭运行中的 DevMemo.exe ..."
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM DevMemo.exe'
  Pop $0
  Sleep 500
  Pop $0
!macroend

; ============================================================================
; Tauri 2 Standard Hook: PREINSTALL
; ============================================================================
!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $2

  ; --------------------------------------------------------------------------
  ; 1. WebView2 Runtime detection (64-bit & 32-bit views, HKLM & HKCU)
  ; --------------------------------------------------------------------------
  StrCpy $DM_WebView2Ver ""

  SetRegView 64
  ClearErrors
  ReadRegStr $0 HKLM "${DEVMEMO_WEBVIEW2_KEY}" "pv"
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    StrCpy $DM_WebView2Ver $0
  ${EndIf}

  ${If} $DM_WebView2Ver == ""
    ClearErrors
    ReadRegStr $0 HKCU "${DEVMEMO_WEBVIEW2_KEY}" "pv"
    ${If} $0 != ""
    ${AndIf} $0 != "0.0.0.0"
      StrCpy $DM_WebView2Ver $0
    ${EndIf}
  ${EndIf}

  ${If} $DM_WebView2Ver == ""
    SetRegView 32
    ClearErrors
    ReadRegStr $0 HKLM "${DEVMEMO_WEBVIEW2_KEY}" "pv"
    ${If} $0 != ""
    ${AndIf} $0 != "0.0.0.0"
      StrCpy $DM_WebView2Ver $0
    ${EndIf}
  ${EndIf}

  ${If} $DM_WebView2Ver == ""
    SetRegView 32
    ClearErrors
    ReadRegStr $0 HKCU "${DEVMEMO_WEBVIEW2_KEY}" "pv"
    ${If} $0 != ""
    ${AndIf} $0 != "0.0.0.0"
      StrCpy $DM_WebView2Ver $0
    ${EndIf}
  ${EndIf}

  ; Always restore 64-bit registry view before any branch or abort
  SetRegView 64

  ${If} $DM_WebView2Ver == ""
    ${If} ${Silent}
      DetailPrint "ERROR: Microsoft Edge WebView2 Runtime is not installed."
      SetErrorLevel 4
      Pop $2
      Pop $1
      Pop $0
      Abort
    ${Else}
      MessageBox MB_YESNO|MB_ICONEXCLAMATION "检测到当前系统未安装 Microsoft Edge WebView2 Runtime，DevMemo 需要该运行库才能启动。$\r$\n$\r$\n是否立即打开微软官方下载页面？$\r$\n（点击「是」将打开下载页并中止本次安装）" IDYES dm_wv2_open IDNO dm_wv2_abort
      dm_wv2_open:
        ExecShell "open" "${DEVMEMO_WEBVIEW2_URL}"
      dm_wv2_abort:
        SetErrorLevel 4
        Pop $2
        Pop $1
        Pop $0
        Abort
    ${EndIf}
  ${EndIf}

  DetailPrint "检测到 Microsoft Edge WebView2 Runtime: $DM_WebView2Ver"

  ; --------------------------------------------------------------------------
  ; 2. Normalize $INSTDIR to end with \DevMemo (unless already an existing DevMemo dir)
  ; --------------------------------------------------------------------------
  ${Do}
    StrCpy $0 $INSTDIR 1 -1
    ${If} $0 == "\"
    ${OrIf} $0 == "/"
      StrLen $1 $INSTDIR
      ${If} $1 > 3
        StrCpy $INSTDIR $INSTDIR -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}

  !insertmacro DM_EndsWithCI "$INSTDIR" "\DevMemo" $0
  ${If} $0 == "0"
    ${If} ${FileExists} "$INSTDIR\DevMemo.exe"
    ${OrIf} ${FileExists} "$INSTDIR\devmemo-version.json"
    ${OrIf} ${FileExists} "$INSTDIR\data\devmemo.db"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app\package.json"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
      DetailPrint "目标目录已包含 DevMemo 文件，保持原目录: $INSTDIR"
    ${Else}
      StrCpy $INSTDIR "$INSTDIR\DevMemo"
      SetOutPath $INSTDIR
      DetailPrint "安装目录已规范化为: $INSTDIR"
    ${EndIf}
  ${EndIf}

  ; --------------------------------------------------------------------------
  ; 3. Four-state unidirectional version downgrade guard
  ;    Priority: $INSTDIR\devmemo-version.json -> HKCU\Software\DevMemo\Version
  ; --------------------------------------------------------------------------
  StrCpy $DM_ExistingVer ""
  StrCpy $DM_IsUpgrade "0"

  !insertmacro DM_ReadAppVersionFromJson "$INSTDIR\devmemo-version.json" $DM_ExistingVer

  ${If} $DM_ExistingVer == ""
    ClearErrors
    ReadRegStr $DM_ExistingDir HKCU "${DEVMEMO_REG_KEY}" "InstallDir"
    ${If} $DM_ExistingDir != ""
    ${AndIf} $DM_ExistingDir == $INSTDIR
      ClearErrors
      ReadRegStr $DM_ExistingVer HKCU "${DEVMEMO_REG_KEY}" "Version"
    ${EndIf}
  ${EndIf}

  ${If} $DM_ExistingVer != ""
    !insertmacro DM_CompareVersion "$DM_ExistingVer" "${DEVMEMO_CURRENT_APP_VERSION}" $DM_CmpResult
    ${If} $DM_CmpResult == "gt"
      DetailPrint "ERROR: 检测到更高版本 ($DM_ExistingVer > ${DEVMEMO_CURRENT_APP_VERSION})，禁止降级覆盖。"
      ${IfNot} ${Silent}
        MessageBox MB_OK|MB_ICONSTOP "检测到目标目录已安装更高版本（$DM_ExistingVer），当前安装包版本为 ${DEVMEMO_CURRENT_APP_VERSION}。$\r$\n$\r$\n旧版不支持降级覆盖安装，为避免数据损坏，安装已中止。"
      ${EndIf}
      SetErrorLevel 3
      Pop $2
      Pop $1
      Pop $0
      Abort
    ${ElseIf} $DM_CmpResult == "lt"
      StrCpy $DM_IsUpgrade "1"
      DetailPrint "检测到旧版本（$DM_ExistingVer），将执行无损升级至 ${DEVMEMO_CURRENT_APP_VERSION}（完整保留 data\ 数据目录）。"
    ${ElseIf} $DM_CmpResult == "eq"
      DetailPrint "检测到相同版本（$DM_ExistingVer），执行覆盖修复安装（保留 data\ 数据目录）。"
    ${EndIf}
  ${Else}
    DetailPrint "未检测到已有版本记录，按全新安装或无版本标记目录继续（保留 data\ 数据目录）。"
  ${EndIf}

  ; --------------------------------------------------------------------------
  ; 4. Safely close running DevMemo.exe
  ; --------------------------------------------------------------------------
  !insertmacro DM_CloseRunningApp

  ; --------------------------------------------------------------------------
  ; 5. Legacy v1.0.0-a (Electron) whitelist cleanup
  ;    ABSOLUTE REDLINE: NEVER RMDir /r "$INSTDIR", NEVER touch "$INSTDIR\data\"
  ; --------------------------------------------------------------------------
  StrCpy $2 "0"
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
  ${OrIf} ${FileExists} "$INSTDIR\resources\app\package.json"
  ${OrIf} ${FileExists} "$INSTDIR\chrome_100_percent.pak"
    StrCpy $2 "1"
  ${EndIf}

  ${If} $2 == "1"
    DetailPrint "检测到旧版 Electron (v1.0.0-a) 文件特征，正在执行白名单清理（绝不触碰 data\）..."
    RMDir /r "$INSTDIR\resources"
    RMDir /r "$INSTDIR\locales"
    RMDir /r "$INSTDIR\swiftshader"
    Delete "$INSTDIR\*.dll"
    Delete "$INSTDIR\*.pak"
    Delete "$INSTDIR\*.bin"
    Delete "$INSTDIR\*.dat"
    Delete "$INSTDIR\vk_swiftshader_icd.json"
    Delete "$INSTDIR\LICENSE*"
    Delete "$INSTDIR\LICENSES.chromium.html"
    Delete "$INSTDIR\version"
    Delete "$INSTDIR\Uninstall.exe"
    DetailPrint "旧版 Electron 残留文件清理完成。"
  ${EndIf}

  Pop $2
  Pop $1
  Pop $0
!macroend

; ============================================================================
; Helper Macro: Refresh Windows Shell Icon Cache immediately (no reboot)
; ============================================================================
!macro DM_RefreshShellIcons
  ; SHCNE_UPDATEITEM = 0x00002000, SHCNF_PATHW = 0x0005, SHCNF_FLUSH = 0x1000
  System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x1005, w "$INSTDIR\${MAINBINARYNAME}.exe", p 0)'
  ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x1005, w "$DESKTOP\${PRODUCTNAME}.lnk", p 0)'
  ${EndIf}
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x1005, w "$SMPROGRAMS\${PRODUCTNAME}.lnk", p 0)'
  ${EndIf}
  ; SHCNE_UPDATEDIR = 0x00001000
  System::Call 'shell32::SHChangeNotify(i 0x00001000, i 0x1005, w "$DESKTOP", p 0)'
  ; SHCNE_ASSOCCHANGED = 0x08000000, SHCNF_IDLIST = 0x0000
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
  nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  Pop $DM_Ret
!macroend

; ============================================================================
; Helper Macro: Rebuild shortcut with explicit exe icon source and refresh
; ============================================================================
!macro DM_RebuildDesktopShortcut
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro DM_RefreshShellIcons
!macroend

; ============================================================================
; Tauri 2 Standard Hook: PREFINISHPAGE
; Recreate desktop shortcut with explicit icon binding & immediate icon refresh
; ============================================================================
!macro NSIS_HOOK_PREFINISHPAGE
  !ifdef MUI_FINISHPAGE_SHOWREADME_FUNCTION
    !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION
  !endif
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION DM_CreateDesktopShortcutAndRefresh

  Function DM_CreateDesktopShortcutAndRefresh
    !insertmacro DM_RebuildDesktopShortcut
  FunctionEnd
!macroend

; ============================================================================
; Tauri 2 Standard Hook: POSTINSTALL
; ============================================================================
!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7

  ; Write pure ASCII (UTF-8 without BOM) devmemo-version.json
  ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
  ClearErrors
  FileOpen $7 "$INSTDIR\devmemo-version.json" w
  ${IfNot} ${Errors}
    FileWrite $7 '{$\r$\n'
    FileWrite $7 '  "appVersion": "${DEVMEMO_CURRENT_APP_VERSION}",$\r$\n'
    FileWrite $7 '  "schemaVersion": ${DEVMEMO_SCHEMA_VERSION},$\r$\n'
    FileWrite $7 '  "runtime": "${DEVMEMO_RUNTIME}",$\r$\n'
    FileWrite $7 '  "installedAt": "$2-$1-$0T$4:$5:$6"$\r$\n'
    FileWrite $7 '}$\r$\n'
    FileClose $7
  ${EndIf}

  ; Record metadata in HKCU\Software\DevMemo (64-bit view)
  SetRegView 64
  WriteRegStr HKCU "${DEVMEMO_REG_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${DEVMEMO_REG_KEY}" "Version" "${DEVMEMO_CURRENT_APP_VERSION}"
  WriteRegStr HKCU "${DEVMEMO_REG_KEY}" "Runtime" "${DEVMEMO_RUNTIME}"

  ; Rebuild desktop shortcut (if present, e.g., silent/passive/upgrade) and start menu shortcut icon
  ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    !insertmacro DM_RebuildDesktopShortcut
  ${Else}
    !insertmacro DM_RefreshShellIcons
  ${EndIf}
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x1005, w "$SMPROGRAMS\${PRODUCTNAME}.lnk", p 0)'
  ${EndIf}

  DetailPrint "已写入版本标记与注册表信息（upgrade=$DM_IsUpgrade / ${DEVMEMO_CURRENT_APP_VERSION}）。"

  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; ============================================================================
; Tauri 2 Standard Hook: PREUNINSTALL
; ============================================================================
!macro NSIS_HOOK_PREUNINSTALL
  Push $0

  !insertmacro DM_CloseRunningApp

  ${If} $UpdateMode <> 1
    ; Strictly whitelist-only removal of DevMemo software artifacts; never RMDir /r "$INSTDIR"
    Delete "$INSTDIR\devmemo-version.json"
    RMDir /r "$INSTDIR\.webview2"
    Delete "$INSTDIR\logs\devmemo-diagnostic-*.log"
    RMDir "$INSTDIR\logs"

    SetRegView 64
    ClearErrors
    ReadRegStr $0 HKCU "${DEVMEMO_REG_KEY}" "InstallDir"
    ${If} $0 != ""
    ${AndIf} $0 == $INSTDIR
      DeleteRegKey HKCU "${DEVMEMO_REG_KEY}"
    ${EndIf}
  ${EndIf}

  Pop $0
!macroend

; ============================================================================
; Tauri 2 Standard Hook: POSTUNINSTALL
; Default: positively ask user to keep local content backup ($INSTDIR\data & %APPDATA%\DevMemo\data).
; Strictly never RMDir /r "$INSTDIR" so unrelated user files remain 100% intact.
; ============================================================================
!macro NSIS_HOOK_POSTUNINSTALL
  Push $0
  Push $1
  Push $2

  ${If} $UpdateMode <> 1
    StrCpy $1 "0"
    StrCpy $2 "0"
    ${If} ${FileExists} "$INSTDIR\data\*.*"
      StrCpy $1 "1"
    ${EndIf}
    ${If} ${FileExists} "$APPDATA\DevMemo\data\*.*"
      StrCpy $2 "1"
    ${EndIf}

    ${If} $1 == "1"
    ${OrIf} $2 == "1"
      !insertmacro DM_StrContains "$CMDLINE" "/PURGE_DATA" $0
      ${If} $0 == "1"
        DetailPrint "检测到 /PURGE_DATA 参数，正在仅删除 DevMemo 的 data 目录 ..."
        ${If} $1 == "1"
          RMDir /r "$INSTDIR\data"
        ${EndIf}
        ${If} $2 == "1"
          RMDir /r "$APPDATA\DevMemo\data"
        ${EndIf}
      ${ElseIfNot} ${Silent}
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "是否保留 DevMemo 的本地内容备份（项目、待办、笔记与图片附件）？$\r$\n$\r$\n选「是」（默认）保留备份，且不影响安装目录中的其他无关文件；$\r$\n选「否」将经二次确认仅删除 DevMemo 的 data 目录，绝不触碰您存放的其他无关文件。" IDYES dm_postun_keep_data IDNO dm_postun_confirm2
        dm_postun_confirm2:
          MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "二次确认：永久删除 DevMemo 的 data 目录后，所有项目、待办、笔记与图片附件将无法恢复！$\r$\n（您误放入安装目录的其他无关文件仍会完整保留。）$\r$\n$\r$\n确定仅删除 DevMemo 数据目录吗？" IDYES dm_postun_purge IDNO dm_postun_keep_data
        dm_postun_purge:
          DetailPrint "用户二次确认删除 DevMemo data 目录 ..."
          ${If} $1 == "1"
            RMDir /r "$INSTDIR\data"
          ${EndIf}
          ${If} $2 == "1"
            RMDir /r "$APPDATA\DevMemo\data"
          ${EndIf}
        dm_postun_keep_data:
          DetailPrint "已保留 DevMemo 本地内容备份。"
      ${Else}
        DetailPrint "静默卸载未指定 /PURGE_DATA，已完整保留 DevMemo 本地内容备份。"
      ${EndIf}
    ${EndIf}
  ${Else}
    DetailPrint "检测到 /UPDATE 升级模式，静默保留本地数据目录: $INSTDIR\data"
  ${EndIf}

  ; Non-recursive RMDir: only removes $INSTDIR if completely empty (unrelated files stay 100% intact).
  RMDir "$INSTDIR"
  !insertmacro DM_RefreshShellIcons

  Pop $2
  Pop $1
  Pop $0
!macroend

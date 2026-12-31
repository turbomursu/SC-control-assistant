; Installer of SC Control Assistant (Inno Setup 6), built by build-app.mjs from the same files as the zip.
; For the current user; no administrator rights. Installing over an earlier version (or an unzipped release) updates it:
; the data folder is never written, and uninstalling keeps it unless asked.
#ifndef Name
  #define Name "SC Control Assistant"
  #define Id "{{8C0E4A1B-7E0D-4F6B-9A55-3D5B1C0C7E12}"
#endif
[Setup]
AppId={#Id}
AppName={#Name}
AppVersion={#Version}
AppPublisher=turbomursu
AppPublisherURL=https://github.com/turbomursu/SC-control-assistant
DefaultDirName={localappdata}\Programs\{#Name}
DisableDirPage=no
DirExistsWarning=no
DisableProgramGroupPage=yes
DefaultGroupName={#Name}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#Out}
OutputBaseFilename=SC-Control-Assistant-Setup-{#Version}
UninstallDisplayIcon={app}\runtime\node.exe
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=no

[Tasks]
Name: desktopicon; Description: "Create a &desktop shortcut for MFD Charts"; Flags: unchecked

[Files]
Source: "{#Stage}\*"; Excludes: "\data"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{group}\MFD Charts"; Filename: "{app}\MFD Charts.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"
Name: "{group}\Start Editor"; Filename: "{app}\Start Editor.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"
Name: "{group}\Hauling Planner"; Filename: "{app}\Hauling Planner.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"
Name: "{autodesktop}\MFD Charts"; Filename: "{app}\MFD Charts.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\MFD Charts.cmd"; Description: "Open MFD Charts"; Flags: postinstall nowait skipifsilent shellexec
Filename: "{app}\Start Editor.cmd"; Description: "Open the controller viewer and bindings editor"; Flags: postinstall nowait skipifsilent shellexec unchecked

[Code]
{ The app's own Node.js and MFD Charts window keep files in use: close the ones running from this folder, nothing else. }
procedure StopApp;
var
  Code: Integer;
  Dir: String;
begin
  if not FileExists(ExpandConstant('{app}\runtime\node.exe')) then Exit;
  Dir := ExpandConstant('{app}');
  StringChangeEx(Dir, '''', '''''', True);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -Command "$d = ''' + Dir + '''; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.ExecutablePath -eq ($d + ''\runtime\node.exe'') -or ($_.Name -match ''^(powershell|pwsh)\.exe$'' -and ([string]$_.CommandLine).Contains($d + ''\tools\''))) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 700"', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopApp;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo;
  if FileExists(ExpandConstant('{app}\runtime\node.exe')) then
    Result := Result + NewLine + NewLine + 'Update of the version in this folder:' + NewLine + Space + 'Your settings and projects are kept.' + NewLine + Space + 'MFD Charts, the editor and the planner are closed if they are open.';
  if MemoTasksInfo <> '' then Result := Result + NewLine + NewLine + MemoTasksInfo;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopApp;
  if (CurUninstallStep = usPostUninstall) and DirExists(ExpandConstant('{app}\data')) and not UninstallSilent then
    if MsgBox('Also delete your saved settings, projects and exported layouts?' + #13#10#13#10 + ExpandConstant('{app}\data') + #13#10#13#10 + 'Choose No to keep them.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then begin
      DelTree(ExpandConstant('{app}\data'), True, True, True);
      RemoveDir(ExpandConstant('{app}'));
    end;
end;

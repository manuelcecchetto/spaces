; The installer of Spaces for Windows, built by scripts\windows\package.ps1 from target\windows\Spaces\.
; It installs for the person who runs it, in their own Programs folder, so it asks for no administrator. Their
; spaces, conversations and settings are in %LOCALAPPDATA%\Spaces, which neither an update nor an uninstall touches.
;
; It asks how this computer uses Spaces: its own spaces, with the agent and a brain here, or a window of the Spaces
; open on another computer (a Mac, another PC), as an iPhone is. For the second it takes the link that computer's
; Settings › Devices › Connect another computer copied, and leaves it in %LOCALAPPDATA%\Spaces Client\pairing.link,
; which the program takes in at start (src/sides.rs). Only a fresh client deployment omits the personal brain.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
; Never change: Windows knows the installed app, its updates and its uninstall by it.
AppId={{6B0E3C7A-5D1F-4F6B-9C3E-2A7D5E8F1B40}
AppName=Spaces
AppVersion={#AppVersion}
AppVerName=Spaces {#AppVersion}
AppPublisher=Spaces
AppPublisherURL=https://usespaces.app
DefaultDirName={localappdata}\Programs\Spaces
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputDir={#Output}
OutputBaseFilename=Spaces-Setup-{#AppVersion}
SetupIconFile={#Source}\Spaces.ico
UninstallDisplayIcon={app}\Spaces.exe
UninstallDisplayName=Spaces
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; A running Spaces is closed before its files are replaced, and opened again after.
CloseApplications=yes
RestartApplications=no

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; What an older version had and this one does not: the brain and the original app are replaced as a whole.
Type: filesandordirs; Name: "{app}\brain"
Type: filesandordirs; Name: "{app}\seed"

[Registry]
; spaces:// links open Spaces: a pairing (spaces://pair#…) asks before it connects to the computer that made it; any
; other is handed to the app as an untrusted `link` message (src/links.rs). The link page below takes pairings only.
Root: HKCU; Subkey: "Software\Classes\spaces"; ValueType: string; ValueName: ""; ValueData: "URL:Spaces"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\spaces"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\spaces\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\Spaces.exe,0"
Root: HKCU; Subkey: "Software\Classes\spaces\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\Spaces.exe"" ""%1"""

[Icons]
; The AppUserModelID is the one the program gives itself (kernel::IDENTITY), so its notifications and taskbar
; button belong to this shortcut.
Name: "{userprograms}\Spaces"; Filename: "{app}\Spaces.exe"; AppUserModelID: "dev.pigna.spaces"
Name: "{userdesktop}\Spaces"; Filename: "{app}\Spaces.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Put Spaces on the desktop"; Flags: unchecked

[Run]
; The agent's commands run in Git Bash, as they do in a Mac's shell. A computer without Git gets it, if they agree.
Filename: "winget.exe"; Parameters: "install --id Git.Git -e --scope user --silent --accept-package-agreements --accept-source-agreements"; Description: "Install Git for Windows (the agent needs it to run commands)"; Flags: postinstall runhidden waituntilterminated; Check: NeedsGit and not IsClient
Filename: "{app}\Spaces.exe"; Description: "Open Spaces"; Flags: postinstall nowait skipifsilent

[Code]
var
  ModePage: TInputOptionWizardPage;
  LinkPage: TInputQueryWizardPage;

{ The home of a window of another computer's Spaces (`kernel::home`). }
function ClientHome(): String;
begin
  Result := ExpandConstant('{localappdata}\Spaces Client');
end;

function OwnHome(): String;
begin
  Result := ExpandConstant('{localappdata}\Spaces');
end;

function HasHome(): Boolean;
begin
  Result := DirExists(OwnHome() + '\app') or FileExists(OwnHome() + '\brain.sqlite');
end;

function IsClient(): Boolean;
begin
  Result := (ModePage.SelectedValueIndex = 1) and not HasHome();
end;

function WasClient(): Boolean;
var
  Saved: AnsiString;
  Slot: Integer;
  Name: String;
begin
  Result := False;
  if HasHome() then Exit;
  if LoadStringFromFile(OwnHome() + '\desktop-role', Saved) then begin
    Result := Trim(String(Saved)) = 'client';
    Exit;
  end;
  { A saved credential alone does not say this installation was a client. }
  if not LoadStringFromFile(OwnHome() + '\side', Saved) then Saved := '';
  for Slot := 1 to 32 do begin
    Name := 'Spaces Client';
    if Slot > 1 then Name := Name + ' ' + IntToStr(Slot);
    if (Trim(String(Saved)) = Name) or FileExists(ExpandConstant('{localappdata}\') + Name + '\pairing.link') then begin
      Result := True;
      Exit;
    end;
  end;
end;

{ For an unattended install: /CONNECT=<link> installs as a window of that computer's Spaces, /OWN as its own. }
procedure InitializeWizard();
var
  Given: String;
begin
  ModePage := CreateInputOptionPage(wpWelcome, 'How will you use Spaces here?',
    'Spaces can keep your spaces on this computer, or show the ones of Spaces open on another computer.',
    'Use a client only if you want to run the agent on the other computer.', True, False);
  ModePage.Add('New Spaces on this computer'#13#10'Your own spaces, conversations and agent, kept here.');
  ModePage.Add('Connect to Spaces on another computer'#13#10'A window of the Spaces open on your Mac or another PC, over your network or Tailscale.');
  if WasClient() then ModePage.SelectedValueIndex := 1 else ModePage.SelectedValueIndex := 0;
  Given := ExpandConstant('{param:CONNECT|}');
  if Given <> '' then ModePage.SelectedValueIndex := 1;
  if ExpandConstant('{param:OWN|0}') <> '0' then ModePage.SelectedValueIndex := 0;

  LinkPage := CreateInputQueryPage(ModePage.ID, 'Connect to your Spaces',
    'Paste the link from the other computer.',
    'On the other computer, open Spaces, then Settings › Devices, and choose Copy link under "Connect another computer". ' +
    'Paste it here. Spaces needs to be open there, and both computers on the same network or on Tailscale.');
  LinkPage.Add('Link:', False);
  LinkPage.Values[0] := Given;
end;

{ The link page only for a client; one already connected may keep its pairing by leaving the link empty. }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = ModePage.ID) and HasHome()) or ((PageID = LinkPage.ID) and not IsClient());
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Link: String;
begin
  Result := True;
  if CurPageID = LinkPage.ID then begin
    Link := Trim(LinkPage.Values[0]);
    if (Link = '') and WasClient() then Exit;
    if Pos('spaces://pair#', Link) <> 1 then begin
      MsgBox('That is not a Spaces link. It starts with spaces://pair# — copy it again on the other computer.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Link: String;
begin
  if CurStep <> ssPostInstall then Exit;
  { A silent upgrade without an explicit choice preserves the existing role and legacy evidence. }
  if WizardSilent() and (ExpandConstant('{param:CONNECT|}') = '') and (ExpandConstant('{param:OWN|0}') = '0') then Exit;
  ForceDirectories(OwnHome());
  if IsClient() then begin
    SaveStringToFile(OwnHome() + '\desktop-role', 'client', False);
    Link := Trim(LinkPage.Values[0]);
    if Link <> '' then begin
      ForceDirectories(ClientHome());
      SaveStringToFile(ClientHome() + '\pairing.link', Link, False);
    end;
  end else begin
    { Keeping a personal desktop does not revoke or erase device pairings. }
    SaveStringToFile(OwnHome() + '\desktop-role', 'personal', False);
  end;
end;

{ Whether Git for Windows' bash is missing where the agent looks for it (brain/src/system.ts, pi's shell). }
function NeedsGit(): Boolean;
begin
  Result := not (FileExists(ExpandConstant('{commonpf64}\Git\bin\bash.exe'))
    or FileExists(ExpandConstant('{commonpf32}\Git\bin\bash.exe'))
    or FileExists(ExpandConstant('{localappdata}\Programs\Git\bin\bash.exe')));
end;

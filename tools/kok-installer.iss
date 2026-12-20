; M8 per-user Windows x64 installer for kok (no admin elevation required).
; Built via tools/build-installer.ps1 from an audited release ZIP staging tree.
; User libraries in {localappdata}\kok\Library are never removed on upgrade or uninstall.

#ifndef AppVersion
  #define AppVersion "0.18.1"
#endif
#ifndef SourceDir
  #error "SourceDir must be passed via /DSourceDir=..."
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
AppId={{7C6E8F2E-6E3B-4E12-A3E0-35B0E9B84D6B}
AppName=kok
AppVersion={#AppVersion}
AppVerName=kok {#AppVersion}
AppPublisher=kok
AppPublisherURL=https://github.com/ChenShoukang/kok
AppSupportURL=https://github.com/ChenShoukang/kok/issues
DefaultDirName={localappdata}\Programs\kok
DefaultGroupName=kok
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
OutputDir={#OutputDir}
OutputBaseFilename=kok-{#AppVersion}-win-x64-setup
SetupIconFile={#SourceDir}\resources\kok\ui\kok.ico
UninstallDisplayIcon={app}\kok.exe
UninstallDisplayName=kok {#AppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=no
#ifdef SignToolCommand
SignTool=koksign
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{localappdata}\kok\Library"; Flags: uninsneveruninstall

[Icons]
Name: "{userprograms}\kok"; Filename: "{app}\kok.exe"; Parameters: "--data-dir ""{localappdata}\kok\Library"""; WorkingDir: "{app}"; IconFilename: "{app}\kok.exe"
Name: "{userdesktop}\kok"; Filename: "{app}\kok.exe"; Parameters: "--data-dir ""{localappdata}\kok\Library"""; WorkingDir: "{app}"; IconFilename: "{app}\kok.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\kok.exe"; Parameters: "--data-dir ""{localappdata}\kok\Library"""; Description: "{cm:LaunchProgram,kok}"; Flags: nowait postinstall skipifsilent unchecked

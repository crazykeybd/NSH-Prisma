' Launch NSH without a console window.
' Build and Host output is written to %USERPROFILE%\.nsh\logs\launch.log,
' while the NSH window itself still opens normally.
Option Explicit

Dim shell, fso, root, home, logs, logFile, log, quote, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

root = fso.GetParentFolderName(WScript.ScriptFullName)
home = shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\.nsh"
logs = home & "\logs"
If Not fso.FolderExists(home) Then fso.CreateFolder(home)
If Not fso.FolderExists(logs) Then fso.CreateFolder(logs)
logFile = logs & "\launch.log"

Set log = fso.OpenTextFile(logFile, 2, True)
log.WriteLine "[" & Now & "] launching NSH"
log.Close

quote = Chr(34)
command = "cmd /c " & quote & quote & root & "\run-nsh.cmd" & quote & " >> " & quote & logFile & quote & " 2>&1" & quote

shell.CurrentDirectory = root
shell.Run command, 0, False

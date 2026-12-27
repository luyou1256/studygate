' 用 Windows Script Host 启动 PowerShell，窗口完全不可见
' （计划任务直接调 powershell.exe 时，即使加了 -WindowStyle Hidden 也会闪一下）
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1 = dir & "\ui-agent.ps1"
cmd = "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """"
sh.Run cmd, 0, False

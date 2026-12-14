@echo off
cd /d D:\Workspace\gemini-bridge\hub
for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
  if not "%%A"=="" set "%%A=%%B"
)
"D:\Programs\Scoop\apps\nodejs-lts\current\node.exe" --no-warnings src\server.mjs >> data\hub.log 2>&1
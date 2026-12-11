@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo %~dp0 | findstr /i "\\Temp\\" >nul && (echo You are running this from INSIDE the zip file. Close this window, right-click the zip, choose Extract All, then open the extracted folder. & pause & exit /b)
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org , install it, then double-click this file again. & pause & exit /b)
if exist settings.bat goto run
echo ===== First time setup (asked only once) =====
set /p PW=Choose an admin password (letters and numbers only): 
set /p EM=Your email: 
> settings.bat echo set ADMIN_PASSWORD=%PW%
>> settings.bat echo set CONTACT_EMAIL=%EM%
>> settings.bat echo set SESSION_SECRET=%RANDOM%%RANDOM%%RANDOM%%RANDOM%-mors
:run
call settings.bat
echo Opening the admin panel... keep this window open. Close it to stop the server.
echo Your data is saved in the "data" folder next to this file.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000/admin"
node server.js
pause

@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo === ติดตั้งสตูดิโอทำคลิป ===

where node >nul 2>nul
if errorlevel 1 goto nonode
set NODE_MAJOR=
for /f "tokens=1 delims=." %%a in ('node -v') do set NODE_MAJOR=%%a
if "%NODE_MAJOR%"=="" goto nonode
set NODE_MAJOR=%NODE_MAJOR:v=%
if "%NODE_MAJOR%"=="" goto nonode
if %NODE_MAJOR% LSS 22 goto nonode

echo พบ Node.js เวอร์ชัน
node -v

echo.
echo [1/3] ติดตั้งแพ็กเกจ (npm install) ...
rem --ignore-scripts: skip node-gyp rebuild of better-sqlite3 (ships a win32 prebuild; no Visual Studio needed)
call npm install --ignore-scripts
if errorlevel 1 goto fail
call node node_modules\ffmpeg-static\install.js
if errorlevel 1 goto fail

echo.
echo [2/3] สร้างหน้าเว็บ (npm run build) ...
call npm run build
if errorlevel 1 goto fail

echo.
echo [3/3] ตรวจสอบ Claude Code ...
where claude >nul 2>nul
if errorlevel 1 goto noclaude
call claude --version
if errorlevel 1 goto noclaude
echo ถ้ายังไม่เคยล็อกอิน ให้เปิด Command Prompt แล้วพิมพ์ claude หนึ่งครั้งเพื่อล็อกอิน
goto done

:noclaude
echo.
echo คำเตือน: ไม่พบ Claude Code
echo ติดตั้งตามคู่มือที่ https://docs.claude.com/en/docs/claude-code/setup
echo แล้วเปิด Command Prompt พิมพ์ claude หนึ่งครั้งเพื่อล็อกอิน
echo (หรือเลือกใช้ Gemini / Claude API key / คัดลอกวางเอง ในหน้า ตั้งค่า แทนก็ได้)

:done
echo.
echo ติดตั้งเสร็จแล้ว ดับเบิลคลิก start.bat เพื่อเริ่มใช้งาน
pause
exit /b 0

:nonode
echo.
echo ไม่พบ Node.js หรือเวอร์ชันต่ำกว่า 22
echo กรุณาดาวน์โหลดและติดตั้งเวอร์ชัน LTS ที่ https://nodejs.org แล้วเปิดไฟล์นี้ใหม่
pause
exit /b 1

:fail
echo.
echo การติดตั้งไม่สำเร็จ ดูข้อความแจ้งเตือนด้านบน แล้วลองรัน setup.bat ใหม่อีกครั้ง
pause
exit /b 1

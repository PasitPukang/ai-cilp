@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "apps\web\dist\index.html" (
  echo ยังไม่ได้ติดตั้ง กรุณารัน setup.bat ก่อน
  pause
  exit /b 1
)

echo เปิดสตูดิโอทำคลิปที่ http://127.0.0.1:5170
echo ปิดหน้าต่างนี้เมื่อต้องการหยุดโปรแกรม (ถ้ากำลังเรนเดอร์ เปิดใหม่แล้วจะทำต่อเอง)
start "" /min cmd /c "timeout /t 5 /nobreak >nul && start http://127.0.0.1:5170"
call npm start
pause

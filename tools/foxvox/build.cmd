@echo off
rem Builds the three FoxVox plugins into plugins\ (needs the .NET 8 SDK). The built files are in git, so only needed after a change.
cd /d "%~dp0"
for %%p in (ShipData ShipVoice ShipAlerts) do (
  dotnet build "src\%%p" -c Release -o "%TEMP%\sc-foxvox-build" -p:PathMap="%~dp0=/" --nologo -v q || exit /b 1
)
copy /y "%TEMP%\sc-foxvox-build\ScShip*.dll" plugins >nul
rmdir /s /q "%TEMP%\sc-foxvox-build"
for %%p in (ShipData ShipVoice ShipAlerts) do rmdir /s /q "src\%%p\bin" "src\%%p\obj" 2>nul
exit /b 0

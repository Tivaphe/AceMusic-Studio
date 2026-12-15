@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title AceMusic Studio - Installation

echo.
echo ################################################################
echo #               AceMusic Studio - installation                 #
echo #   Moteur audio.cpp + modele ACE Music V1 Flash (GGUF)        #
echo ################################################################
echo.
echo  Tout sera telecharge DANS CE DOSSIER (rien n'est installe dans Windows).
echo  Prevoir environ 7 Go d'espace disque (22 Go avec toutes les qualites).
echo.
echo  Si Windows affiche une alerte de securite, autorisez l'execution :
echo  le script telecharge uniquement depuis github.com et huggingface.co.
echo.
pause

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer.ps1" %*
set RC=%ERRORLEVEL%

echo.
if not "%RC%"=="0" (
  echo [XX] L'installation s'est terminee avec des erreurs ^(code %RC%^).
  echo      Relancez ce script : les telechargements reprennent ou ils se sont arretes.
  echo      En cas de blocage, lisez la section DEPANNAGE du LISEZ-MOI.md
) else (
  echo [OK] Installation terminee.
)
echo.
pause
endlocal

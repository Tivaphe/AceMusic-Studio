#!/usr/bin/env bash
# AceMusic Studio - arret de secours (Linux / macOS)
# Normalement, fermer la fenetre de lancer.sh suffit (le modele est decharge
# et le moteur coupe automatiquement). Ce script ne sert qu'en cas de blocage.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

echo ""
echo " Arret force d'AceMusic Studio (interface + moteur audio.cpp)..."
echo ""

if [ -f acemusicstudio.pid ]; then
  PID="$(cat acemusicstudio.pid)"
  if kill "$PID" 2>/dev/null; then
    echo " [OK] Interface arretee (PID $PID)."
  else
    echo " [..] Interface deja arretee."
  fi
  rm -f acemusicstudio.pid
else
  echo " [..] Aucun fichier acemusicstudio.pid : interface probablement deja arretee."
fi

if pkill -f "audiocpp_server" 2>/dev/null; then
  echo " [OK] Moteur audio.cpp arrete : la VRAM est liberee."
else
  echo " [..] Le moteur audio.cpp ne tournait pas."
fi

echo ""
echo " Termine."
echo ""

#!/usr/bin/env bash
# AceMusic Studio - lancement (Linux / macOS)
# Demarre le moteur audio.cpp (via l'interface) et ouvre le navigateur
# sur http://127.0.0.1:8091. Fermer cette fenetre (ou Ctrl+C) arrete tout.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -x "engine/audiocpp_server" ]; then
  echo ""
  echo "[XX] Le moteur audio.cpp est absent du dossier \"engine\"."
  echo "     Lancez d'abord :  ./install.sh"
  echo ""
  exit 1
fi

PY=""
for cmd in python3 python; do
  if command -v "$cmd" >/dev/null 2>&1 && "$cmd" -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" 2>/dev/null; then
    PY="$cmd"; break
  fi
done
if [ -z "$PY" ]; then
  echo ""
  echo "[XX] Python 3.8+ est introuvable, alors que l'interface en a besoin."
  echo "     macOS :  brew install python        Debian/Ubuntu :  sudo apt install python3"
  echo ""
  exit 1
fi

if [ ! -d "models/ACE-Music-V1-Flash-GGUF" ]; then
  echo ""
  echo "[!!] Le dossier \"models/ACE-Music-V1-Flash-GGUF\" est absent : l'interface"
  echo "     demarre, mais la generation echouera tant que le modele n'est pas"
  echo "     telecharge. Lancez ./install.sh dans un autre terminal si besoin."
  echo ""
fi

echo ""
echo " Demarrage d'AceMusic Studio..."
echo " Le navigateur va s'ouvrir sur http://127.0.0.1:8091"
echo " GARDEZ CETTE FENETRE OUVERTE pendant que vous creez de la musique."
echo ""
echo " Pour tout arreter : FERMEZ SIMPLEMENT CETTE FENETRE (ou Ctrl+C)."
echo " Le modele est alors decharge (VRAM liberee) et le moteur coupe tout seul."
echo ""

exec "$PY" app/server.py --port 8091 "$@"

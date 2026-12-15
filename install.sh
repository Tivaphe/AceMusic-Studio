#!/usr/bin/env bash
# =============================================================================
#  AceMusic Studio - installeur Linux / macOS
# =============================================================================
#  Telecharge et installe tout ce qu'il faut pour creer de la musique en local
#  avec le modele ACE Music V1 Flash (version GGUF) :
#
#    1. le moteur audio.cpp  (binaires precompiles officiels de la release
#       v0.9.8-mr3-acemusic : Metal sur Mac, CUDA / Vulkan / CPU sur Linux)
#    2. le modele ACE Music  (un seul fichier GGUF autonome par qualite)
#    3. verifie Python 3     (necessaire uniquement pour la petite interface)
#
#  Rien n'est installe dans le systeme : tout reste dans ce dossier.
#  Les telechargements reprennent ou ils s'etaient arretes (curl -C -).
#
#  Utilisation :
#      ./install.sh                        # Q8 (recommande) + backend auto
#      ./install.sh --qualite q4           # plus leger (~4,9 Go, GPU 8 Go)
#      ./install.sh --qualite f16          # qualite maximale (~10,3 Go)
#      ./install.sh --toutes-qualites      # Q4 + Q8 + F16 (~22 Go)
#      ./install.sh --backend vulkan       # force Vulkan (Linux)
#      ./install.sh --backend cpu          # force CPU (tres lent, depannage)
#      ./install.sh --verifier             # diagnostic, ne telecharge rien
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENGINE_DIR="$ROOT/engine"
MODEL_DIR="$ROOT/models/ACE-Music-V1-Flash-GGUF"
TMP_DIR="$ROOT/_tmp"

VERSION="v0.9.8-mr3-acemusic"
GH_BASE="https://github.com/0xShug0/audio.cpp/releases/download/$VERSION"
HF_BASE="https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF/resolve/main"

QUALITE="q8"
TOUTES_QUALITES=0
BACKEND="auto"
VERIFIER=0

# Fichiers modele : qualite -> nom + taille exacte (octets, API Hugging Face)
modele_fichier() {
  case "$1" in
    q4)  echo "ace-music-v1-flash-q4_0.gguf" ;;
    q8)  echo "ace-music-v1-flash-q8_0.gguf" ;;
    f16) echo "ace-music-v1-flash-f16.gguf" ;;
  esac
}
modele_taille() {
  case "$1" in
    q4)  echo 4889678528 ;;
    q8)  echo 6772986560 ;;
    f16) echo 10301629120 ;;
  esac
}

while [ $# -gt 0 ]; do
  case "$1" in
    --qualite) QUALITE="${2:-}"; shift 2 ;;
    --toutes-qualites) TOUTES_QUALITES=1; shift ;;
    --backend) BACKEND="${2:-}"; shift 2 ;;
    --verifier) VERIFIER=1; shift ;;
    -h|--help) grep '^#' "$0" | head -30; exit 0 ;;
    *) echo "[XX] Option inconnue : $1" >&2; exit 2 ;;
  esac
done

case "$QUALITE" in q4|q8|f16) ;; *) echo "[XX] Qualite inconnue : $QUALITE (q4, q8 ou f16)" >&2; exit 2 ;; esac

titre() { printf '\n=== %s\n' "$*"; }
ok()    { printf '  [OK] %s\n' "$*"; }
info()  { printf '  [..] %s\n' "$*"; }
warn()  { printf '  [!!] %s\n' "$*"; }
err()   { printf '  [XX] %s\n' "$*" >&2; }

taille_humaine() {
  awk -v b="$1" 'BEGIN { if (b >= 1073741824) printf "%.2f Go", b/1073741824; else if (b >= 1048576) printf "%.1f Mo", b/1048576; else printf "%.0f Ko", b/1024 }'
}

# Telechargement robuste : reprise + nouvelles tentatives (curl -C -).
telecharger() {
  local url="$1" dest="$2" attendu="${3:-0}" label="${4:-fichier}"
  mkdir -p "$(dirname "$dest")"
  if [ -f "$dest" ] && [ "$attendu" -gt 0 ]; then
    local actuel; actuel=$(stat -c%s "$dest" 2>/dev/null || stat -f%z "$dest")
    if [ "$actuel" -ge "$attendu" ]; then
      ok "$label deja present ($(taille_humaine "$actuel")) - ignore."
      return 0
    fi
    info "$label : reprise a $(taille_humaine "$actuel")"
  fi
  info "Telechargement : $label"
  local essai=1
  while [ $essai -le 6 ]; do
    if curl -L -C - --retry 3 --retry-delay 3 -o "$dest" "$url"; then
      ok "$label termine ($(taille_humaine "$(stat -c%s "$dest" 2>/dev/null || stat -f%z "$dest")"))"
      return 0
    fi
    warn "Echec (essai $essai/6) : nouvelle tentative dans $((3 * essai)) s (reprise du fichier)..."
    sleep $((3 * essai)); essai=$((essai + 1))
  done
  err "Telechargement impossible apres 6 tentatives : $url"
  return 1
}

# ---------------------------------------------------------------------------
# Detection de la plateforme et du backend
# ---------------------------------------------------------------------------

OS="$(uname -s)"
ARCH="$(uname -m)"
ASSET=""
CUDART_ASSET=""
BACKEND_NOM=""

case "$OS" in
  Darwin)
    if [ "$ARCH" = "arm64" ]; then
      ASSET="audio-$VERSION-bin-macos-arm64-metal.tar.gz"; BACKEND_NOM="metal"
    else
      ASSET="audio-$VERSION-bin-macos-x64-cpu.tar.gz"; BACKEND_NOM="cpu"
    fi
    [ "$BACKEND" != "auto" ] && BACKEND_NOM="$BACKEND"
    ;;
  Linux)
    if [ "$ARCH" != "x86_64" ]; then
      err "Architecture $ARCH non prise en charge par les binaires precompiles (x86_64 attendu)."
      err "Alternative : compiler audio.cpp depuis les sources (github.com/0xShug0/audio.cpp)."
      exit 1
    fi
    if [ "$BACKEND" = "auto" ]; then
      if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
        BACKEND="cuda"
      else
        BACKEND="vulkan"
      fi
    fi
    case "$BACKEND" in
      cuda)
        ASSET="audio-$VERSION-bin-ubuntu-x64-cuda12.8-colab.tar.gz"
        CUDART_ASSET="audio-$VERSION-cudart-ubuntu-x64-cuda12.8.tar.gz"
        BACKEND_NOM="cuda" ;;
      vulkan)
        ASSET="audio-$VERSION-bin-ubuntu-x64-vulkan.tar.gz"
        BACKEND_NOM="vulkan" ;;
      cpu)
        ASSET="audio-$VERSION-bin-ubuntu-x64-cpu.tar.gz"
        BACKEND_NOM="cpu" ;;
      *) err "Backend Linux inconnu : $BACKEND (cuda, vulkan ou cpu)" >&2; exit 2 ;;
    esac
    ;;
  *)
    err "Systeme $OS non pris en charge par ce script. Sous Windows, utilisez 1-INSTALLER.bat."
    exit 1 ;;
esac

# ---------------------------------------------------------------------------
# Mode verification
# ---------------------------------------------------------------------------

if [ "$VERIFIER" = "1" ]; then
  echo ""
  echo "============== DIAGNOSTIC AceMusic Studio =============="
  titre "Materiel"
  info "Systeme : $OS $ARCH — backend qui serait retenu : $BACKEND_NOM"
  command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader 2>/dev/null | sed 's/^/  [OK] NVIDIA : /' || true
  titre "Fichiers"
  if [ -x "$ENGINE_DIR/audiocpp_server" ]; then ok "Moteur : $ENGINE_DIR/audiocpp_server"; else err "Moteur manquant : lancez ./install.sh"; fi
  if [ -f "$ENGINE_DIR/backend.txt" ]; then ok "Backend enregistre : $(cat "$ENGINE_DIR/backend.txt")"; fi
  for q in q4 q8 f16; do
    f="$(modele_fichier $q)"
    if [ -f "$MODEL_DIR/$f" ]; then ok "Modele [$q] : $f ($(taille_humaine "$(stat -c%s "$MODEL_DIR/$f" 2>/dev/null || stat -f%z "$MODEL_DIR/$f")"))"; fi
  done
  titre "Python"
  if command -v python3 >/dev/null 2>&1; then ok "Python : $(python3 --version 2>&1)"; else err "Python 3 absent : installez-le (gestionnaire de paquets de votre systeme)."; fi
  echo ""
  echo "============== FIN DU DIAGNOSTIC =============="
  exit 0
fi

# ---------------------------------------------------------------------------
# Installation
# ---------------------------------------------------------------------------

echo ""
echo "################################################################"
echo "#                 AceMusic Studio - installation               #"
echo "#       Creation de musique en local avec ACE Music V1 Flash   #"
echo "################################################################"
echo ""
info "Dossier d'installation : $ROOT"
info "Plateforme : $OS $ARCH"

# Les binaires Ubuntu officiels exigent glibc >= 2.38 (Ubuntu 24.04 et plus).
if [ "$OS" = "Linux" ] && command -v ldd >/dev/null 2>&1; then
  GLIBC_VER="$(ldd --version 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+' | tail -1 || true)"
  case "$GLIBC_VER" in
    2.3[8-9]|2.[4-9][0-9]|2.[0-9][0-9][0-9]) : ;;
    "") : ;;
    *) warn "glibc $GLIBC_VER detectee : les binaires precompiles exigent glibc >= 2.38 (Ubuntu 24.04+)."
       warn "Sur un systeme plus ancien, compilez audio.cpp depuis les sources (voir LISEZ-MOI.md)." ;;
  esac
fi

titre "1/4  Moteur audio.cpp ($BACKEND_NOM)"
mkdir -p "$ENGINE_DIR" "$TMP_DIR"
if [ -x "$ENGINE_DIR/audiocpp_server" ] && [ -f "$ENGINE_DIR/backend.txt" ] && [ "$(cat "$ENGINE_DIR/backend.txt")" = "$BACKEND_NOM" ]; then
  ok "Moteur deja installe (backend $BACKEND_NOM) - etape ignoree."
else
  telecharger "$GH_BASE/$ASSET" "$TMP_DIR/$ASSET" 0 "Moteur ($BACKEND_NOM)"
  info "Extraction dans engine/"
  tar -xzf "$TMP_DIR/$ASSET" -C "$ENGINE_DIR"
  rm -f "$TMP_DIR/$ASSET"
  if [ -n "$CUDART_ASSET" ]; then
    telecharger "$GH_BASE/$CUDART_ASSET" "$TMP_DIR/$CUDART_ASSET" 0 "Bibliotheques CUDA"
    tar -xzf "$TMP_DIR/$CUDART_ASSET" -C "$ENGINE_DIR"
    rm -f "$TMP_DIR/$CUDART_ASSET"
  fi
fi
[ -f "$ENGINE_DIR/audiocpp_server" ] || { err "audiocpp_server introuvable apres extraction."; exit 1; }
chmod +x "$ENGINE_DIR/audiocpp_server" "$ENGINE_DIR/audiocpp_cli" 2>/dev/null || true
printf '%s' "$BACKEND_NOM" > "$ENGINE_DIR/backend.txt"
ok "Backend enregistre : $BACKEND_NOM"
ok "Moteur pret."

titre "2/4  Modele ACE Music V1 Flash (GGUF)"
mkdir -p "$MODEL_DIR"
if [ "$TOUTES_QUALITES" = "1" ]; then QUALITES="q4 q8 f16"; else QUALITES="$QUALITE"; fi
for q in $QUALITES; do
  f="$(modele_fichier "$q")"
  telecharger "$HF_BASE/$f" "$MODEL_DIR/$f" "$(modele_taille "$q")" "$f"
  actuel=$(stat -c%s "$MODEL_DIR/$f" 2>/dev/null || stat -f%z "$MODEL_DIR/$f")
  if [ "$actuel" -ne "$(modele_taille "$q")" ]; then
    warn "$f : taille inattendue ($actuel octets, $(modele_taille "$q") attendus). Relancez l'installeur pour reprendre."
  fi
done

titre "3/4  Python (interface)"
if command -v python3 >/dev/null 2>&1; then
  ok "Python : $(python3 --version 2>&1)"
  PYTHON_OK=1
else
  PYTHON_OK=0
  warn "Python 3 est absent. Installez-le, par exemple :"
  info "  macOS :  brew install python   (ou python.org)"
  info "  Debian/Ubuntu :  sudo apt install python3"
fi

titre "4/4  Nettoyage"
rmdir "$TMP_DIR" 2>/dev/null || true

echo ""
echo "################################################################"
echo "#                     INSTALLATION TERMINEE                    #"
echo "################################################################"
echo ""
info "Moteur    : $ENGINE_DIR  (backend $BACKEND_NOM)"
info "Modele    : $MODEL_DIR"
for q in $QUALITES; do info "Qualite   : $(modele_fichier "$q")"; done
echo ""
if [ "$PYTHON_OK" = "1" ]; then
  ok "Tout est pret. Lancez :  ./lancer.sh   (puis http://127.0.0.1:8091)"
  info "Premiere generation : le modele se charge en VRAM (30 a 60 s de plus)."
else
  warn "Installez Python 3 puis lancez ./lancer.sh"
fi
echo ""

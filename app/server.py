#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AceMusic Studio - serveur local
================================

Petit serveur web sans aucune dependance externe (uniquement la bibliotheque
standard de Python) qui :

  1. demarre le moteur audio.cpp (audiocpp_server) avec le modele
     ACE Music V1 Flash (GGUF, un seul fichier autonome par qualite) ;
  2. sert l'interface web (app/index.html) sur http://127.0.0.1:8091 ;
  3. recoit les demandes de generation, les transmet au moteur, enregistre
     l'audio WAV sur le disque (dossier "Mes chansons") et tient a jour
     l'historique (historique.json).

Adapte de YueStudio (Tivaphe, MIT) pour ACE Music V1 Flash
(audio-cpp/ACE-Music-V1-Flash-GGUF, famille audio.cpp « ace_music »).

Differences majeures avec YuE2 :
  - la « description » (caption) est un texte libre envoye dans request.text ;
  - les paroles sont OPTIONNELLES : vides = morceau instrumental ;
  - la duree est explicite (duration_sec, 0,08 a 600 s, 30 s par defaut) ;
  - un seul fichier GGUF par qualite (pas de VAE ni de sidecars a part) ;
  - options propres : langue des paroles, etapes de diffusion, mode
    d'echantillonnage (ab3/euler), profondeur de boucle (loop_depth),
    partition ABC prealable (generate_score, usage interne au modele) et
    mode economie VRAM (mem_saver, option de session).
"""

from __future__ import annotations

import atexit
import base64
import json
import os
import re
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ---------------------------------------------------------------------------
# Chemins
# ---------------------------------------------------------------------------

APP_DIR = Path(__file__).parent.absolute()  # ne resout pas les liens symboliques
ROOT = APP_DIR.parent

ENGINE_DIR = ROOT / "engine"
MODELS_DIR = ROOT / "models" / "ACE-Music-V1-Flash-GGUF"
SONGS_DIR = ROOT / "Mes chansons"
HISTORY_FILE = ROOT / "historique.json"
CONFIG_FILE = ROOT / "engine" / "server.json"
ENGINE_LOG = ROOT / "engine" / "journal-moteur.log"
BACKEND_FILE = ROOT / "engine" / "backend.txt"   # ecrit par les installeurs
PID_FILE = ROOT / "acemusicstudio.pid"

HOST = "127.0.0.1"        # adresse d'ecoute de l'interface (modifiable via --host)
HOST_DEFAULT = HOST
APP_PORT_DEFAULT = 8091
ENGINE_PORT_DEFAULT = 8080

ENGINE_HOST = "127.0.0.1"
ENGINE_FAMILY = "ace_music"

# Qualites proposees : un seul fichier GGUF autonome par qualite.
# VRAM relevees sur la carte du modele (RTX 5090, morceau chante) :
# defaut / mode economie (mem_saver=true).
QUALITIES = {
    "q4": {
        "label": "Rapide (Q4_0)",
        "model_gguf": "ace-music-v1-flash-q4_0.gguf",
        "size": 4889678528,
        "vram": "~7 Go",
        "vram_eco": "~5,2 Go",
    },
    "q8": {
        "label": "Equilibre (Q8_0) - recommande",
        "model_gguf": "ace-music-v1-flash-q8_0.gguf",
        "size": 6772986560,
        "vram": "~8,6 Go",
        "vram_eco": "~6,5 Go",
    },
    "f16": {
        "label": "Maximale (F16)",
        "model_gguf": "ace-music-v1-flash-f16.gguf",
        "size": 10301629120,
        "vram": "~12 Go",
        "vram_eco": "~9 Go (estime)",
    },
}
DEFAULT_QUALITY = "q8"

SAMPLER_MODES = ("ab3", "euler")

# Le moteur concatene description + paroles dans un prompt limite a
# 4096 caracteres (voir session.cpp d'audio.cpp) : on garde une marge.
PROMPT_MAX_CHARS = 4000

# ---------------------------------------------------------------------------
# Petits utilitaires
# ---------------------------------------------------------------------------

HISTORY_LOCK = threading.Lock()
JOBS_LOCK = threading.Lock()
JOBS: dict = {}  # id -> {status, entry, error, started_at}

# --- Garde-fous des requetes POST (repris de YueStudio) ---------------------
# 1) Content-Type : un site tiers ne peut PAS envoyer application/json sans
#    preflight CORS ; en mode « no-cors » le navigateur n'autorise que
#    text/plain, application/x-www-form-urlencoded ou multipart/form-data.
# 2) Host : bloque le DNS rebinding (un domaine pirate qui resout vers
#    127.0.0.1 se presente avec son propre nom dans l'en-tete Host).
# 3) Origin / Sec-Fetch-Site : refusent explicitement l'origine croisee.
ALLOWED_POST_TYPE = "application/json"
UNLOAD_GRACE = 5.0          # secondes : un F5 (ou un retour) annule le dechargement
_LOCAL_NAMES: set = set()   # noms d'hote autorises, calcules selon --host
_LAST_ACTIVITY = 0.0        # horodatage de la derniere requete de l'interface
_UNLOAD_TIMER = None
_UNLOAD_LOCK = threading.Lock()


def log(message: str) -> None:
    try:
        print(message, flush=True)
    except Exception:
        pass


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def sanitize_title(title: str) -> str:
    """Transforme un titre en nom de fichier sans risque."""
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", title or "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    cleaned = re.sub(r"[. ]+$", "", cleaned)
    return cleaned[:60] or "Sans titre"


def load_history() -> list:
    if not HISTORY_FILE.exists():
        return []
    try:
        with HISTORY_LOCK:
            data = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
    except Exception as exc:  # fichier abime : on repart d'une liste vide
        log(f"[!] historique.json illisible ({exc})")
    return []


def save_history(entries: list) -> None:
    with HISTORY_LOCK:
        tmp = HISTORY_FILE.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        os.replace(tmp, HISTORY_FILE)


def http_json(url: str, payload=None, timeout: float = 15.0):
    """Petit client HTTP : renvoie (statut, corps JSON ou texte)."""
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            status = resp.status
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        status = exc.code
    except Exception as exc:
        return 0, {"error": {"message": str(exc)}}
    try:
        return status, json.loads(raw.decode("utf-8", "replace"))
    except Exception:
        return status, {"raw": raw.decode("utf-8", "replace")}


# ---------------------------------------------------------------------------
# Moteur audio.cpp
# ---------------------------------------------------------------------------


def engine_ready(port: int) -> bool:
    status, body = http_json(f"http://{ENGINE_HOST}:{port}/health", timeout=5)
    return status == 200 and isinstance(body, dict) and body.get("status") == "ok"


def engine_has_ace(port: int) -> bool:
    """Verifie qu'un moteur deja lance expose bien un modele ACE Music."""
    status, body = http_json(f"http://{ENGINE_HOST}:{port}/v1/models", timeout=5)
    if status != 200 or not isinstance(body, dict):
        return False
    for entry in body.get("data") or []:
        if isinstance(entry, dict) and entry.get("family") == ENGINE_FAMILY:
            return True
    return False


def port_is_free(port: int, host: str | None = None) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((host or HOST, port))
            return True
        except OSError:
            return False


def find_engine_exe() -> Path | None:
    for name in ("audiocpp_server.exe", "audiocpp_server"):
        candidate = ENGINE_DIR / name
        if candidate.exists():
            return candidate
    found = sorted(ENGINE_DIR.glob("**/audiocpp_server*")) if ENGINE_DIR.exists() else []
    return found[0] if found else None


def detect_backend() -> str:
    """Backend choisi a l'installation (engine/backend.txt), sinon deduction."""
    if BACKEND_FILE.exists():
        value = BACKEND_FILE.read_text(encoding="utf-8", errors="replace").strip().lower()
        value = value.replace("cuda12.4", "cuda").replace("cuda13.3", "cuda")
        value = value.replace("cuda12.8", "cuda")
        if value in ("cuda", "vulkan", "cpu", "metal", "hip"):
            return value

    if sys.platform == "darwin":
        return "metal"  # Apple Silicon ; le binaire x64 CPU retombera sur cpu via le moteur
    if not ENGINE_DIR.exists():
        return "cpu"
    names = {p.name.lower() for p in ENGINE_DIR.rglob("*.dll")}
    names |= {p.name.lower() for p in ENGINE_DIR.rglob("*.so")}
    names |= {p.name.lower() for p in ENGINE_DIR.rglob("*.dylib")}
    if any(n.startswith(("cudart", "cublas", "ggml-cuda")) for n in names):
        return "cuda"
    if any(n.startswith("ggml-vulkan") for n in names):
        return "vulkan"
    if (ENGINE_DIR / "audiocpp_server.exe").exists():
        return "vulkan"
    return "cpu"


def model_id_for(quality: str, mem_saver: bool) -> str:
    return f"ace-{quality}-eco" if mem_saver else f"ace-{quality}"


def write_engine_config(engine_port: int, backend: str) -> None:
    """Ecrit engine/server.json : un modele par qualite (+ variante eco VRAM)."""
    models = []
    for qid, spec in QUALITIES.items():
        for mem_saver in (False, True):
            models.append(
                {
                    "id": model_id_for(qid, mem_saver),
                    "family": ENGINE_FAMILY,
                    "path": str(MODELS_DIR / spec["model_gguf"]),
                    "task": "gen",
                    "mode": "offline",
                    "busy_timeout_ms": 3600000,
                    # Les options de session publiques sont namespacees
                    # « ace_music.<nom> » (voir model_specs/ace_music.json).
                    "session_options": (
                        {"ace_music.mem_saver": "true"} if mem_saver else {}
                    ),
                }
            )
    threads = max(1, min(8, (os.cpu_count() or 4)))
    config = {
        "host": ENGINE_HOST,
        "port": engine_port,
        "backend": backend,
        "device": 0,
        "threads": threads,
        "lazy_load": True,
        "max_loaded_models": 1,
        "idle_unload_ms": 1800000,
        "busy_timeout_ms": 3600000,
        "min_free_memory_mb": 0,
        "log_request_body": False,
        "models": models,
    }
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(
        json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8"
    )


class Engine:
    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.port: int = ENGINE_PORT_DEFAULT
        self.backend: str = "cpu"
        self.exe: Path | None = None
        self.reused: bool = False
        self.log_handle = None

    @property
    def base_url(self) -> str:
        return f"http://{ENGINE_HOST}:{self.port}"

    def start(self) -> None:
        self.exe = find_engine_exe()
        if self.exe is None:
            log("")
            log("[!] audiocpp_server introuvable dans le dossier 'engine'.")
            log("    Lancez d'abord :  1-INSTALLER.bat  (Windows)")
            log("    ou :              ./install.sh     (Linux / macOS)")
            log("    L'interface demarre quand meme en mode 'hors ligne'.")
            return

        self.backend = detect_backend()

        # Un moteur ACE Music tourne deja ? On le reutilise (sinon autre port).
        for port in (ENGINE_PORT_DEFAULT, ENGINE_PORT_DEFAULT + 10):
            if engine_ready(port) and engine_has_ace(port):
                self.port = port
                self.reused = True
                log(f"[i] Moteur audio.cpp deja actif sur le port {port} : je le reutilise.")
                return

        self.port = ENGINE_PORT_DEFAULT
        if not port_is_free(self.port):
            self.port = next(
                (p for p in range(8081, 8120) if port_is_free(p)), ENGINE_PORT_DEFAULT
            )
            log(f"[i] Le port 8080 est occupe : le moteur demarre sur le port {self.port}.")

        write_engine_config(self.port, self.backend)

        ENGINE_LOG.parent.mkdir(parents=True, exist_ok=True)
        self.log_handle = open(ENGINE_LOG, "a", encoding="utf-8", errors="replace")
        self.log_handle.write(f"\n=== Demarrage {now_iso()} backend={self.backend} port={self.port} ===\n")
        self.log_handle.flush()

        creationflags = 0
        if os.name == "nt":
            creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)

        self.proc = subprocess.Popen(
            [str(self.exe), "--config", str(CONFIG_FILE)],
            cwd=str(ENGINE_DIR),
            stdout=self.log_handle,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            creationflags=creationflags,
        )
        # Les binaires Unix telecharges peuvent perdre leur bit executable.
        if self.proc.poll() is not None and os.name != "nt":
            try:
                os.chmod(self.exe, 0o755)
                self.proc = subprocess.Popen(
                    [str(self.exe), "--config", str(CONFIG_FILE)],
                    cwd=str(ENGINE_DIR),
                    stdout=self.log_handle,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                )
            except Exception:
                pass
        log(f"[i] Moteur audio.cpp lance (backend {self.backend}, port {self.port}).")

        # Attente de la disponibilite (le chargement du modele se fait a la 1re demande)
        for _ in range(60):
            if engine_ready(self.port):
                log("[i] Moteur pret.")
                return
            if self.proc.poll() is not None:
                log("[!] Le moteur s'est arrete immediatement. Voir engine/journal-moteur.log")
                return
            time.sleep(0.5)
        log("[!] Le moteur ne repond pas encore ; l'interface reessaiera plus tard.")

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=10)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
        if self.log_handle:
            try:
                self.log_handle.close()
            except Exception:
                pass
            self.log_handle = None


ENGINE = Engine()

# ---------------------------------------------------------------------------
# Generation
# ---------------------------------------------------------------------------


def open_in_file_manager(path: Path) -> bool:
    """Ouvre un dossier dans l'explorateur (Windows) / le gestionnaire de fichiers."""
    try:
        path.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            os.startfile(str(path))  # type: ignore[attr-defined]
            return True
        if sys.platform == "darwin":
            subprocess.Popen(["open", str(path)])
            return True
        subprocess.Popen(["xdg-open", str(path)])
        return True
    except Exception as exc:
        log(f"[!] ouverture du dossier impossible : {exc}")
        return False


def quality_file_missing(quality: str) -> str | None:
    spec = QUALITIES[quality]
    if not (MODELS_DIR / spec["model_gguf"]).exists():
        return spec["model_gguf"]
    return None


def extract_score(result: dict) -> str:
    """Recupere une partition ABC si le moteur la joint au resultat.

    Avec ACE Music, la partition eventuelle (generate_score) sert de guide
    interne au modele et n'est en principe pas renvoyee : ce code reste
    tolerant si un artefact ABC apparait dans une version future.
    """
    for artifact in result.get("artifacts") or []:
        if not isinstance(artifact, dict):
            continue
        blob = " ".join(
            str(artifact.get(key, "")) for key in ("id", "kind")
        ) + " " + json.dumps(artifact.get("meta") or {}, ensure_ascii=False)
        if re.search(r"abc|score", blob, re.I):
            payload = artifact.get("payload")
            if isinstance(payload, str) and payload:
                try:
                    return base64.b64decode(payload).decode("utf-8", "replace")
                except Exception:
                    return ""
    return ""


def _as_float(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _as_int(value, default=0):
    try:
        return int(float(value)) if isinstance(value, str) and "." in value else int(value)
    except (TypeError, ValueError):
        return default


def _as_bool(value) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "oui", "yes", "on")
    return bool(value)


def normalize_generation(body: dict) -> dict:
    """Nettoie et borne les parametres (partage par validation et generation)."""
    caption = (body.get("caption") or body.get("style") or "").strip()
    lyrics = (body.get("lyrics") or "").strip()
    quality = body.get("quality") or DEFAULT_QUALITY
    if quality not in QUALITIES:
        quality = DEFAULT_QUALITY
    sampler = (body.get("sampler_mode") or "ab3").strip().lower()
    if sampler not in SAMPLER_MODES:
        sampler = "ab3"
    language = (body.get("language") or "auto").strip().lower()[:24] or "auto"
    return {
        "title": (body.get("title") or "").strip(),
        "caption": caption,
        "lyrics": lyrics,
        "quality": quality,
        "duration_sec": min(600.0, max(1.0, _as_float(body.get("duration_sec"), 30.0))),
        "language": language,
        "steps": min(100, max(1, _as_int(body.get("steps"), 15))),
        "sampler_mode": sampler,
        "loop_depth": min(3, max(1, _as_int(body.get("loop_depth"), 2))),
        "generate_score": _as_bool(body.get("generate_score")),
        "mem_saver": _as_bool(body.get("mem_saver")),
        "seed": body.get("seed"),
    }


def validate_generation(body: dict):
    """Verifications immediates : renvoie (statut, message) ou (None, None)."""
    params = normalize_generation(body)
    if not params["caption"]:
        return 400, "Le champ « Description » est obligatoire."
    if len(params["caption"]) + len(params["lyrics"]) > PROMPT_MAX_CHARS:
        return 400, (
            "Description + paroles trop longues : le moteur les concatene dans "
            f"un prompt de 4096 caracteres maximum (gardez au plus "
            f"{PROMPT_MAX_CHARS} caracteres au total)."
        )
    quality = params["quality"]
    if (body.get("quality") or DEFAULT_QUALITY) not in QUALITIES:
        return 400, f"Qualite inconnue : {body.get('quality')}"

    if ENGINE.exe is None:
        return 503, ("Le moteur audio.cpp n'est pas installe. "
                     "Lancez 1-INSTALLER.bat (Windows) ou ./install.sh (Linux/macOS).")
    if not engine_ready(ENGINE.port):
        return 503, ("Le moteur ne repond pas. Relancez le lanceur "
                     "(2-LANCER.bat ou ./lancer.sh) ou consultez "
                     "engine/journal-moteur.log.")

    missing = quality_file_missing(quality)
    if missing:
        return 400, ("Fichier modele manquant pour la qualite « " + quality + " » : "
                     + missing
                     + ". Relancez l'installeur (option toutes qualites) ou "
                       "choisissez une autre qualite.")
    return None, None


def run_generation(body: dict):
    params = normalize_generation(body)
    title = params["title"]
    caption = params["caption"]
    lyrics = params["lyrics"]
    quality = params["quality"]

    if not caption:
        return 400, {"error": {"message": "La description est obligatoire."}}
    if len(caption) + len(lyrics) > PROMPT_MAX_CHARS:
        return 400, {"error": {"message": "Description + paroles trop longues (4096 caracteres max cote moteur)."}}

    missing = quality_file_missing(quality)
    if missing:
        return 400, {
            "error": {
                "message": (
                    "Fichier modele manquant pour cette qualite : "
                    + missing
                    + ". Relancez l'installeur (option toutes qualites) "
                    "ou choisissez une autre qualite."
                )
            }
        }

    if ENGINE.exe is None:
        return 503, {
            "error": {
                "message": "Le moteur audio.cpp n'est pas installe. Lancez l'installeur."
            }
        }
    if not engine_ready(ENGINE.port):
        return 503, {
            "error": {
                "message": "Le moteur ne repond pas. Relancez le lanceur "
                "ou consultez engine/journal-moteur.log."
            }
        }

    seed = params["seed"]
    if seed in (None, "", "random"):
        seed = int(time.time() * 1000) % (2**32)
    else:
        try:
            seed = max(0, min(2**32 - 1, int(seed)))
        except Exception:
            seed = 42

    options = {
        "lyrics": lyrics,
        "duration_sec": params["duration_sec"],
        "language": params["language"],
        "num_inference_steps": params["steps"],
        "sampler_mode": params["sampler_mode"],
        "loop_depth": params["loop_depth"],
        "generate_score": params["generate_score"],
        "seed": seed,
    }

    started = time.time()
    status, result = http_json(
        f"{ENGINE.base_url}/v1/tasks/run",
        {
            "model": model_id_for(quality, params["mem_saver"]),
            "request": {"text": caption, "options": options},
        },
        timeout=3600.0,
    )
    elapsed = time.time() - started

    if status != 200 or not isinstance(result, dict) or "audio" not in result:
        message = "Generation echouee."
        if isinstance(result, dict):
            err = result.get("error")
            if isinstance(err, dict) and err.get("message"):
                message = err["message"]
            elif result.get("raw"):
                message = result["raw"][:600]
        return status or 502, {
            "error": {"message": message, "detail": result if isinstance(result, dict) else None}
        }

    try:
        wav_bytes = base64.b64decode(result["audio"])
    except Exception as exc:
        return 502, {"error": {"message": f"Audio illisible : {exc}"}}
    if not wav_bytes:
        return 502, {"error": {"message": "Le moteur n'a renvoye aucun audio."}}

    SONGS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    filename = f"{stamp}_{sanitize_title(title)}.wav"
    target = SONGS_DIR / filename
    counter = 1
    while target.exists():
        target = SONGS_DIR / f"{stamp}_{sanitize_title(title)}_{counter}.wav"
        counter += 1
    target.write_bytes(wav_bytes)

    timing = result.get("timing") or {}
    entry = {
        "id": uuid.uuid4().hex[:12],
        "created_at": now_iso(),
        "title": title or "Sans titre",
        "caption": caption,
        "lyrics": lyrics,
        "quality": quality,
        "mem_saver": params["mem_saver"],
        "seed": seed,
        "steps": params["steps"],
        "sampler_mode": params["sampler_mode"],
        "loop_depth": params["loop_depth"],
        "language": params["language"],
        "duration_sec": params["duration_sec"],
        "generate_score": params["generate_score"],
        "audio_file": target.name,
        "audio_bytes": len(wav_bytes),
        "duration_ms": timing.get("audio_duration_ms"),
        "sample_rate": result.get("sample_rate"),
        "channels": result.get("channels"),
        "gen_seconds": round(elapsed, 1),
        "rtf": timing.get("rtf"),
        "score_abc": extract_score(result) or None,
        "note": "",
        "favori": False,
    }

    entries = load_history()
    entries.insert(0, entry)
    save_history(entries)

    log(
        f"[+] Genere : {entry['title']} "
        f"({(entry['duration_ms'] or 0) / 1000:.0f} s de musique en {entry['gen_seconds']} s)"
    )
    return 200, {"entry": entry, "audio_url": f"/audio/{urllib.parse.quote(target.name)}"}


# ---------------------------------------------------------------------------
# Serveur HTTP
# ---------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "AceMusicStudio/1.0"
    protocol_version = "HTTP/1.1"

    # --- helpers -----------------------------------------------------------
    def _send(self, status: int, body: bytes, ctype: str, extra=None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _json(self, status: int, obj) -> None:
        self._send(
            status,
            json.dumps(obj, ensure_ascii=False).encode("utf-8"),
            "application/json; charset=utf-8",
        )

    def _read_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def log_message(self, fmt, *args) -> None:  # silence le journal HTTP
        pass

    # --- anti-CSRF ---------------------------------------------------------
    def _host_name(self) -> str:
        """Nom d'hote de l'en-tete Host, sans le port."""
        raw = (self.headers.get("Host") or "").strip()
        if not raw:
            return ""
        try:
            return (urllib.parse.urlsplit("//" + raw).hostname or "").lower()
        except ValueError:
            return ""

    @staticmethod
    def _origin_name(value: str) -> str:
        try:
            return (urllib.parse.urlsplit(value).hostname or "").lower()
        except ValueError:
            return ""

    def _post_allowed(self) -> tuple:
        """Un POST doit venir de l'interface locale elle-meme."""
        site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if site == "cross-site":
            return False, "Requete refusee : origine croisee (Sec-Fetch-Site)."

        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            if origin.lower() == "null":
                return False, "Requete refusee : origine opaque."
            o_name = self._origin_name(origin)
            if _LOCAL_NAMES:
                if o_name not in _LOCAL_NAMES:
                    return False, "Requete refusee : origine non locale."
            elif o_name != self._host_name():
                return False, "Requete refusee : origine differente de l'hote."

        if _LOCAL_NAMES:
            host = self._host_name()
            if host and host not in _LOCAL_NAMES:
                return False, "Requete refusee : en-tete Host inattendu."

        ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if ctype != ALLOWED_POST_TYPE:
            return False, "Requete refusee : Content-Type « application/json » attendu."
        return True, ""

    # --- routes ------------------------------------------------------------
    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        touch_activity()

        if path in ("/", "/index.html"):
            self._serve_file(APP_DIR / "index.html", "text/html; charset=utf-8")
        elif path == "/app.js":
            self._serve_file(APP_DIR / "app.js", "application/javascript; charset=utf-8")
        elif path == "/i18n.js":
            self._serve_file(APP_DIR / "i18n.js", "application/javascript; charset=utf-8")
        elif path == "/synth.js":
            self._serve_file(APP_DIR / "synth.js", "application/javascript; charset=utf-8")
        elif path == "/style.css":
            self._serve_file(APP_DIR / "style.css", "text/css; charset=utf-8")
        elif path == "/favicon.svg":
            self._serve_file(APP_DIR / "favicon.svg", "image/svg+xml")
        elif path == "/api/state":
            self._state()
        elif path == "/api/history":
            self._json(200, {"entries": load_history()})
        elif path == "/api/export":
            payload = json.dumps(
                {"export": "AceMusicStudio", "version": 1, "entries": load_history()},
                ensure_ascii=False,
                indent=2,
            ).encode("utf-8")
            self._send(
                200,
                payload,
                "application/json; charset=utf-8",
                {
                    "Content-Disposition": 'attachment; filename="historique-acemusicstudio.json"'
                },
            )
        elif path == "/api/pending":
            with JOBS_LOCK:
                jobs = [
                    {"job_id": jid, **{k: v for k, v in job.items() if k != "entry"}}
                    for jid, job in JOBS.items()
                ]
            self._json(200, {"jobs": jobs})
        elif path.startswith("/api/pending/"):
            job_id = path[len("/api/pending/"):]
            with JOBS_LOCK:
                job = dict(JOBS.get(job_id) or {})
            if not job:
                self._json(404, {"error": {"message": "Travail inconnu ou termine."}})
                return
            payload = {"job_id": job_id, "status": job.get("status")}
            if job.get("entry"):
                name = job["entry"].get("audio_file") or ""
                payload["entry"] = job["entry"]
                payload["audio_url"] = f"/audio/{urllib.parse.quote(name)}"
            if job.get("error"):
                payload["error"] = job["error"]
            self._json(200, payload)
        elif path.startswith("/audio/"):
            self._audio(path[len("/audio/"):])
        else:
            self._json(404, {"error": {"message": f"Route inconnue : {path}"}})

    def do_POST(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path != "/api/bye":
            touch_activity()          # le beacon de fermeture ne repousse pas le timer
        allowed, reason = self._post_allowed()
        if not allowed:
            log(f"[!] {reason} (POST {path})")
            self._json(403, {"error": {"message": reason}})
            return
        body = self._read_body()

        if path == "/api/generate":
            err_status, err_message = validate_generation(body)
            if err_status:
                log(f"[!] Demande refusee : {err_message}")
                self._json(err_status, {"error": {"message": err_message}})
                return

            job_id = uuid.uuid4().hex[:10]
            with JOBS_LOCK:
                JOBS[job_id] = {"status": "running", "started_at": now_iso()}
                # on ne garde que les 8 derniers travaux
                for old in sorted(
                    JOBS.items(), key=lambda kv: kv[1].get("started_at") or ""
                )[:-8]:
                    JOBS.pop(old[0], None)

            def worker(jid: str, payload: dict) -> None:
                try:
                    status, result = run_generation(payload)
                except Exception as exc:
                    status, result = 500, {"error": {"message": f"Erreur interne : {exc}"}}
                with JOBS_LOCK:
                    job = JOBS.setdefault(jid, {})
                    job["status"] = "done" if status == 200 else "error"
                    job["http_status"] = status
                    if status == 200:
                        job["entry"] = result.get("entry")
                        job["audio_url"] = result.get("audio_url")
                    else:
                        job["error"] = (result or {}).get("error") or {"message": "Erreur"}
                if status != 200:
                    log(f"[!] Echec : {job.get('error', {}).get('message')}")

            threading.Thread(target=worker, args=(job_id, body), daemon=True).start()
            self._json(202, {"job_id": job_id, "status": "running"})
        elif path == "/api/update":
            self._update(body)
        elif path == "/api/import":
            self._import(body)
        elif path == "/api/open-songs":
            ok = open_in_file_manager(SONGS_DIR)
            self._json(200, {"ok": ok, "path": str(SONGS_DIR)})
        elif path == "/api/open-root":
            ok = open_in_file_manager(ROOT)
            self._json(200, {"ok": ok, "path": str(ROOT)})
        elif path == "/api/unload":
            if has_running_job():
                self._json(
                    409,
                    {
                        "ok": False,
                        "message": "Une generation est en cours : attendez la fin "
                        "avant de decharger le modele.",
                    },
                )
                return
            ok = unload_engine_model(timeout=60)
            self._json(
                200,
                {
                    "ok": ok,
                    "message": "Modele decharge : la VRAM est liberee."
                    if ok
                    else "Le moteur n'a pas repondu.",
                },
            )
        elif path == "/api/bye":
            # Beacon envoye quand l'onglet du navigateur est ferme : on libere la
            # VRAM sans couper le moteur (il rechargera le modele a la demande).
            started, skipped = unload_after_leave()
            self._json(200, {"ok": started, "deferred": started, "skipped": skipped})
        else:
            self._json(404, {"error": {"message": f"Route inconnue : {path}"}})

    def do_DELETE(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path.startswith("/api/history/"):
            entry_id = path[len("/api/history/"):]
            entries = load_history()
            kept, removed = [], None
            for entry in entries:
                if entry.get("id") == entry_id:
                    removed = entry
                else:
                    kept.append(entry)
            if removed is None:
                self._json(404, {"error": {"message": "Entree introuvable."}})
                return
            save_history(kept)
            name = removed.get("audio_file")
            if name:
                try:
                    (SONGS_DIR / Path(name).name).unlink(missing_ok=True)
                except Exception:
                    pass
            self._json(200, {"ok": True, "id": entry_id})
        else:
            self._json(404, {"error": {"message": f"Route inconnue : {path}"}})

    # --- implementations ---------------------------------------------------
    def _serve_file(self, file_path: Path, ctype: str) -> None:
        if not file_path.exists():
            self._json(404, {"error": {"message": f"Fichier absent : {file_path.name}"}})
            return
        self._send(200, file_path.read_bytes(), ctype)

    def _audio(self, name: str) -> None:
        name = urllib.parse.unquote(name)
        safe = Path(name).name  # empeche toute sortie du dossier
        file_path = SONGS_DIR / safe
        if not safe or not file_path.exists() or not file_path.is_file():
            self._json(404, {"error": {"message": "Fichier audio introuvable."}})
            return
        size = file_path.stat().st_size
        extra = {
            "Accept-Ranges": "bytes",
            "Content-Disposition": f'inline; filename="{safe.encode("ascii", "ignore").decode() or "song.wav"}"',
        }
        rng = self.headers.get("Range")
        if rng:
            match = re.match(r"bytes=(\d*)-(\d*)", rng)
            if match and (match.group(1) or match.group(2)) and size > 0:
                if match.group(1):
                    start = int(match.group(1))
                    end = int(match.group(2)) if match.group(2) else size - 1
                else:
                    start = max(0, size - int(match.group(2)))
                    end = size - 1
                if start >= size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, size - 1)
                length = end - start + 1
                with file_path.open("rb") as handle:
                    handle.seek(start)
                    chunk = handle.read(length)
                self.send_response(206)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(len(chunk)))
                self.end_headers()
                try:
                    self.wfile.write(chunk)
                except Exception:
                    pass
                return
        self._send(200, file_path.read_bytes(), "audio/wav", extra)

    def _state(self) -> None:
        ready = ENGINE.exe is not None and engine_ready(ENGINE.port)
        health = {}
        if ready:
            _, health = http_json(f"{ENGINE.base_url}/health", timeout=5)

        installed = {
            qid: (MODELS_DIR / spec["model_gguf"]).exists()
            for qid, spec in QUALITIES.items()
        }

        self._json(
            200,
            {
                "engine": {
                    "installed": ENGINE.exe is not None,
                    "ready": ready,
                    "backend": health.get("backend") or ENGINE.backend,
                    "port": ENGINE.port,
                    "reused": ENGINE.reused,
                },
                "models": {
                    "dir": str(MODELS_DIR),
                    "qualities": {
                        qid: {**spec, "installed": installed[qid]}
                        for qid, spec in QUALITIES.items()
                    },
                    "default_quality": DEFAULT_QUALITY,
                },
                "songs_dir": str(SONGS_DIR),
                "counts": {"history": len(load_history())},
            },
        )

    def _update(self, body: dict) -> None:
        entry_id = body.get("id")
        changes = body.get("changes") or {}
        allowed = {"title", "note", "favori"}
        entries = load_history()
        found = False
        for entry in entries:
            if entry.get("id") == entry_id:
                for key, value in changes.items():
                    if key in allowed:
                        entry[key] = value
                found = True
                break
        if not found:
            self._json(404, {"error": {"message": "Entree introuvable."}})
            return
        save_history(entries)
        self._json(200, {"ok": True})

    def _import(self, body: dict) -> None:
        incoming = body.get("entries")
        if not isinstance(incoming, list):
            self._json(400, {"error": {"message": "Format d'import invalide."}})
            return
        entries = load_history()
        known = {e.get("id") for e in entries}
        added = 0
        for item in incoming:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            if item["id"] in known:
                continue
            entries.append(item)
            known.add(item["id"])
            added += 1
        entries.sort(key=lambda e: e.get("created_at") or "", reverse=True)
        save_history(entries)
        self._json(200, {"ok": True, "added": added})


# ---------------------------------------------------------------------------
# Arret propre : decharger le modele, couper le moteur, tout nettoyer
# ---------------------------------------------------------------------------

_SHUTDOWN_DONE = threading.Event()


def unload_engine_model(timeout: float = 8.0) -> bool:
    """Demande au moteur de liberer la VRAM. Renvoie True si c'est confirme."""
    try:
        status, _ = http_json(
            f"{ENGINE.base_url}/v1/tasks/unload_all_models", {}, timeout=timeout
        )
        return status == 200
    except Exception:
        return False


def local_host_names(host: str) -> set:
    """Noms d'hote acceptes dans l'en-tete Host et dans Origin."""
    host = (host or "").strip().lower()
    if host in ("", "0.0.0.0", "::", "[::]"):
        return set()
    if host in ("localhost", "127.0.0.1", "::1", "[::1]") or host.startswith("127."):
        return {"localhost", "127.0.0.1", "::1"}
    return {host}


def touch_activity() -> None:
    """Note qu'une page de l'interface vient de parler au serveur."""
    global _LAST_ACTIVITY
    _LAST_ACTIVITY = time.monotonic()


def has_running_job() -> bool:
    """Vrai si une generation est en cours (elle serait tuee par un dechargement)."""
    with JOBS_LOCK:
        return any(job.get("status") == "running" for job in JOBS.values())


def unload_after_leave() -> tuple:
    """Fermeture de l'onglet : decharge le modele apres un delai de grace."""
    global _UNLOAD_TIMER
    if has_running_job():
        return False, "job_en_cours"
    with _UNLOAD_LOCK:
        if _UNLOAD_TIMER is not None:
            _UNLOAD_TIMER.cancel()
        left_at = _LAST_ACTIVITY   # instant ou l'onglet a signale sa fermeture

        def later() -> None:
            global _UNLOAD_TIMER
            with _UNLOAD_LOCK:
                _UNLOAD_TIMER = None
            if _LAST_ACTIVITY > left_at:
                log("[i] Onglet recharge : modele conserve en memoire.")
                return
            if unload_engine_model(timeout=5):
                log("[i] Onglet ferme : modele decharge, VRAM liberee.")

        timer = threading.Timer(UNLOAD_GRACE, later)
        timer.daemon = True
        _UNLOAD_TIMER = timer
        timer.start()
    return True, ""


def cleanup() -> None:
    """Arret complet, idempotent : utilisable depuis plusieurs gestionnaires."""
    if _SHUTDOWN_DONE.is_set():
        return
    _SHUTDOWN_DONE.set()
    try:
        log("[i] Dechargement du modele (liberation de la VRAM)...")
        if unload_engine_model():
            log("[OK] Modele decharge : la VRAM est liberee.")
        else:
            log("[i] Le moteur n'a pas repondu : la VRAM sera liberee a sa fermeture.")
    except Exception:
        pass
    try:
        ENGINE.stop()
    except Exception:
        pass
    try:
        PID_FILE.unlink(missing_ok=True)
    except Exception:
        pass


HTTPD = None            # serveur HTTP actif (pose dans main())
_SHUTDOWN_STARTED = threading.Event()


def request_shutdown(reason: str, hard_exit: bool = False) -> None:
    """Declenche l'arret complet depuis n'importe quel fil ou gestionnaire."""
    if _SHUTDOWN_STARTED.is_set():
        return
    _SHUTDOWN_STARTED.set()

    def _run() -> None:
        try:
            log("")
            log(f"[i] {reason}")
            cleanup()
            try:
                if HTTPD is not None:
                    HTTPD.shutdown()
            except Exception:
                pass
            if hard_exit:
                try:
                    sys.stdout.flush()
                except Exception:
                    pass
                os._exit(0)
        except Exception:
            pass

    threading.Thread(target=_run, name="arret", daemon=True).start()


def _install_shutdown_handlers() -> None:
    """Branche Ctrl+C, fermeture de fenetre, fin de session et SIGTERM."""
    atexit.register(cleanup)

    def _on_signal(signum, _frame):  # noqa: ANN001
        noms = {1: "terminal ferme", 2: "Ctrl+C", 3: "Ctrl+Pause", 15: "signal d'arret"}
        nom = noms.get(signum, f"signal {signum}")
        request_shutdown(f"{nom} recu : arret d'AceMusic Studio...")

    signaux = [signal.SIGINT, signal.SIGTERM]
    for nom in ("SIGBREAK", "SIGHUP"):        # Ctrl+Pause (Windows), terminal ferme
        sig = getattr(signal, nom, None)
        if sig is not None:
            signaux.append(sig)
    for sig in signaux:
        if sig is not None:
            try:
                signal.signal(sig, _on_signal)
            except Exception:
                pass

    if os.name != "nt":
        return

    # Windows envoie CTRL_CLOSE_EVENT a tous les processus de la console quand
    # l'utilisateur clique sur la croix, puis laisse ~5 secondes avant de tuer.
    try:
        import ctypes
        from ctypes import wintypes

        HANDLER_ROUTINE = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.DWORD)
        CTRL_C_EVENT = 0
        CTRL_BREAK_EVENT = 1
        CTRL_CLOSE_EVENT = 2
        CTRL_LOGOFF_EVENT = 5
        CTRL_SHUTDOWN_EVENT = 6

        def _console_handler(event):  # noqa: ANN001
            if event in (CTRL_CLOSE_EVENT, CTRL_LOGOFF_EVENT, CTRL_SHUTDOWN_EVENT):
                request_shutdown("Fenetre fermee : arret d'AceMusic Studio...", hard_exit=True)
                return True     # on a traite l'evenement
            if event in (CTRL_C_EVENT, CTRL_BREAK_EVENT):
                return False    # laisse Python lever KeyboardInterrupt
            return False

        # Reference conservee : sinon le rappel est libere par le ramasse-miettes.
        _install_shutdown_handlers._keepalive = HANDLER_ROUTINE(_console_handler)
        ctypes.windll.kernel32.SetConsoleCtrlHandler(
            _install_shutdown_handlers._keepalive, True
        )
    except Exception as exc:  # jamais bloquant
        log(f"[i] Gestion de la fermeture de fenetre indisponible : {exc}")


# ---------------------------------------------------------------------------
# Demarrage
# ---------------------------------------------------------------------------


def main() -> int:
    import argparse

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    parser = argparse.ArgumentParser(description="AceMusic Studio - serveur local")
    parser.add_argument("--port", type=int, default=APP_PORT_DEFAULT)
    parser.add_argument("--host", default=HOST_DEFAULT,
                        help="adresse d'ecoute de l'interface (127.0.0.1 par defaut)")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--no-engine", action="store_true")
    args = parser.parse_args()

    SONGS_DIR.mkdir(parents=True, exist_ok=True)
    if not HISTORY_FILE.exists():
        save_history([])
    try:
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    except Exception:
        pass

    log("=" * 62)
    log("  AceMusic Studio - musique locale avec ACE Music V1 Flash")
    log("=" * 62)

    _install_shutdown_handlers()

    if not args.no_engine:
        ENGINE.start()
    else:
        log("[i] Mode --no-engine : moteur non demarre.")

    global HOST, _LOCAL_NAMES
    HOST = args.host
    _LOCAL_NAMES = local_host_names(HOST)   # noms d'hote autorises pour les POST
    port = args.port
    if not port_is_free(port):
        port = next((p for p in range(port + 1, port + 40) if port_is_free(p)), port)

    url = f"http://{HOST}:{port}/"
    global HTTPD
    try:
        httpd = ThreadingHTTPServer((HOST, port), Handler)
        HTTPD = httpd
    except OSError as exc:
        log(f"[!] Impossible d'ecouter sur le port {port} : {exc}")
        return 1

    log("")
    log(f"  Interface : {url}")
    log(f"  Chansons  : {SONGS_DIR}")
    log(f"  Historique: {HISTORY_FILE}")
    log("")
    log("  Laissez cette fenetre ouverte pendant que vous creez.")
    log("  Pour tout arreter : FERMEZ CETTE FENETRE (ou Ctrl+C).")
    log("  Le modele est alors decharge et le moteur coupe automatiquement.")
    log("")

    if not args.no_browser:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        log("\n[i] Ctrl+C : arret demande...")
    finally:
        try:
            httpd.shutdown()
        except Exception:
            pass
        cleanup()
        log("[i] Au revoir.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

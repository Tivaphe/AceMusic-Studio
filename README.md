# 🎵 AceMusic Studio

**Créez des chansons complètes — voix et instruments — sur votre ordinateur, sans abonnement, sans cloud, sans compte.**

Vous écrivez un **titre**, une **description** et, si vous voulez du chant, des **paroles**.
AceMusic Studio génère le morceau en local avec
[ACE Music V1 Flash](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF)
(via [audio.cpp](https://github.com/0xShug0/audio.cpp)), l'enregistre en WAV 48 kHz stéréo
et le classe dans un historique rejouable.

> _English: AceMusic Studio is a self-contained app (Windows, Linux, macOS) that turns a
> description + optional lyrics into a full song (vocals + instruments) entirely on your own
> machine, using the open ACE Music V1 Flash model through audio.cpp prebuilt binaries.
> No account, no subscription, no cloud, no Python dependency beyond the standard library.
> The UI is in French and English. Short English readme: [README.en.md](README.en.md)._

AceMusic Studio est une adaptation de [YueStudio](https://github.com/Tivaphe/YuEStudio)
(Tivaphe, licence MIT — voir `LICENSE.yuestudio-mit.txt`) au modèle ACE Music V1 Flash.

---

## ✨ Pourquoi AceMusic Studio

|  |  |
| --- | --- |
| 🖱️ **2 champs, 1 bouton** | Titre + description → 🎵 Générer. Paroles **optionnelles** : vides = instrumental. |
| ⏱️ **Durée explicite** | De 10 à 600 secondes, réglable — plus besoin de deviner la longueur des paroles. |
| 📦 **Aucune dépendance** | Serveur en Python **standard uniquement** (pas de pip, pas de conda), interface HTML/CSS/JS **sans librairie externe ni CDN**. |
| 🧩 **Un seul fichier modèle** | Chaque qualité est un GGUF autonome (moteur, encodeurs, diffusion, décodeur intégrés) : pas de VAE ni de fichiers annexes. |
| 🚀 **Installation en 1 clic** | Windows : `1-INSTALLER.bat`. Linux/macOS : `./install.sh`. Téléchargements avec reprise et vérification des tailles. |
| 🧠 **VRAM maîtrisée** | 3 qualités (Q4 / Q8 / F16) + mode **éco VRAM** (`mem_saver`), chargement paresseux, déchargement automatique après 30 min d'inactivité. |
| 🌗 **Thème sombre / clair / système** | Un bouton, trois états, mémorisé. |
| 🌐 **Interface français / anglais** | Bascule instantanée, sans rechargement ni perte d'état. |
| 🕘 **Historique complet** | Lecture, téléchargement, description et paroles copiables, réutilisation, régénération, notes, favoris, export/import JSON. |
| 📋 **File d'attente** | Empilez plusieurs chansons, elles sont générées l'une après l'autre. |
| 🤖 **Aide à l'écriture** | Un prompt prêt à coller dans ChatGPT / Claude / Gemini / Mistral écrit description + paroles au bon format. |
| 🔌 **Tout reste local** | Aucune donnée ne quitte votre machine. L'interface n'écoute que sur `127.0.0.1`. |
| 🪟 **Arrêt propre** | Fermer la fenêtre **décharge le modèle** et coupe le moteur automatiquement. |

---

## 🎧 Le modèle : ACE Music V1 Flash

- **Description + paroles optionnelles** → chanson chantée (30 langues) ou instrumental.
- Sortie **48 kHz stéréo**, générations **nettement plus rapides que le temps réel** sur GPU
  (RTF ≈ 0,15 à 0,27 mesuré par audio.cpp sur RTX 5090 ; premier son en ≈ 4 s en streaming).
- Trois packages GGUF autonomes (détails : carte du modèle) :

| Qualité | Fichier | Taille | VRAM (défaut / éco) | Pour qui |
| --- | --- | ---: | --- | --- |
| **Q4_0** — Rapide | `ace-music-v1-flash-q4_0.gguf` | 4,89 Go | ~7 Go / ~5,2 Go | GPU 8 Go, tests rapides |
| **Q8_0** — Équilibré ⭐ | `ace-music-v1-flash-q8_0.gguf` | 6,77 Go | ~8,6 Go / ~6,5 Go | **recommandé**, meilleur respect des paroles |
| **F16** — Maximale | `ace-music-v1-flash-f16.gguf` | 10,30 Go | ~12 Go / — | GPU 16 Go+, qualité maximale |

> Sur l'échantillon officiel chanté, Q8_0 récupère les 8 lignes de paroles sur 8,
> Q4_0 en récupère 6 : pour les chansons à texte, **Q8_0 est le meilleur choix**.

Réglages avancés exposés : durée, langue des paroles, graine, **étapes de diffusion** (15 par
défaut), **échantillonneur** (AB3 / Euler), **profondeur de boucle** du modèle de langage
(1–3, défaut 2), **partition ABC préalable** (le modèle compose mélodie et accords avant de
générer — interne, non affichée) et **mode éco VRAM**.

---

## 🖥️ Prérequis

| Élément | Minimum | Recommandé |
| --- | --- | --- |
| Système | Windows 10/11 x64 · Linux x86_64 (glibc ≥ 2.38, Ubuntu 24.04+) · macOS | Windows 11 ou macOS Apple Silicon |
| Python | 3.8+ (interface uniquement) | 3.12 |
| Carte graphique | NVIDIA 8 Go (CUDA), GPU Vulkan, ou Apple Silicon | NVIDIA 12 Go+ / Apple Silicon 16 Go |
| Mémoire vive | 16 Go | 32 Go |
| Disque | ~7 Go libres | ~23 Go (toutes les qualités) |
| Connexion | nécessaire **une seule fois** (téléchargements) | — |

Sans carte NVIDIA, l'installeur bascule sur **Vulkan** (Linux/Windows), **Metal**
(macOS Apple Silicon), puis sur le **CPU** (fonctionnel mais lent).

---

## 🚀 Installation

### Windows

```bat
:: 0. Python, une seule fois (ignorez si déjà installé)
winget install -e --id Python.Python.3.12

:: 1. Décompressez l'archive où vous voulez, puis :
1-INSTALLER.bat        :: moteur + modèle Q8 (~7 Go, reprend si coupé)
2-LANCER.bat           :: démarre tout et ouvre http://127.0.0.1:8091
```

Options : `.\installer.ps1 -Qualite q4`, `-ToutesQualites`, `-Backend vulkan`, `-Verifier`.

### Linux / macOS

```sh
chmod +x install.sh lancer.sh arreter.sh
./install.sh           # Q8 + backend auto (CUDA si NVIDIA, sinon Vulkan / Metal / CPU)
./lancer.sh            # ouvre http://127.0.0.1:8091
```

Options : `./install.sh --qualite q4`, `--toutes-qualites`, `--backend cpu`, `--verifier`.

C'est tout. Rien n'est installé dans le système : **tout tient dans le dossier
`AceMusicStudio`**, que vous pouvez déplacer ou copier sur une clé.

---

## 🎤 Utilisation

1. **Titre** — sert à nommer le fichier et l'entrée d'historique (proposé automatiquement sinon).
2. **Description** — une phrase complète, de préférence en anglais : genre, voix, instruments,
   ambiance, structure. Ex. : *« An English indie pop song with a clear warm lead vocal,
   acoustic guitar, piano, bass and steady drums. Sing the supplied lyrics in order with
   verse, chorus and bridge sections. »* Les puces de préréglage remplissent le champ.
3. **Paroles** (optionnel) — avec les balises `[Verse]`, `[Chorus]`, `[Bridge]`…
   **Vide = instrumental.**
4. **Durée** (réglages avancés) — 90 s pour une chanson complète, 30 s pour un test.
   Prévoyez ≈ 10 s chantées par ligne de paroles.
5. 🎵 **Générer** — la première génération charge le modèle (30 à 60 s de plus).

Description + paroles sont concaténées par le moteur dans un prompt de **4096 caractères
maximum** : le compteur de l'interface vous prévient avant l'envoi.

Le guide complet (description, paroles, durées, exemples) : [`GUIDE-ECRITURE.md`](GUIDE-ECRITURE.md).
La documentation complète : [`LISEZ-MOI.md`](LISEZ-MOI.md).

---

## ⏻ Arrêt : fermez la fenêtre, c'est tout

```
fermeture de la fenêtre AceMusic Studio  (ou Ctrl+C)
        ↓
1. le modèle est déchargé  → la VRAM est libérée proprement
2. le moteur audio.cpp est coupé (c'est un sous-processus caché)
3. acemusicstudio.pid est supprimé
```

Deux filets supplémentaires : onglet du navigateur fermé → déchargement de la VRAM après
5 s (annulé si vous revenez — un simple F5 ne coûte pas de rechargement) ; 30 minutes
d'inactivité → le moteur décharge le modèle de lui-même. `3-ARRETER.bat` / `./arreter.sh`
restent fournis comme scripts de secours. Le bouton **🧹 Libérer la VRAM** fait la même
chose à la demande.

---

## 📁 Structure du projet

```
AceMusicStudio/
├─ 1-INSTALLER.bat        Windows : télécharge moteur + modèle (reprise)
├─ installer.ps1          logique d'installation Windows (PowerShell 5.1+)
├─ install.sh             équivalent Linux / macOS (bash + curl)
├─ 2-LANCER.bat           Windows : démarre moteur + interface, ouvre le navigateur
├─ lancer.sh              équivalent Linux / macOS
├─ 3-ARRETER.bat          arrêt forcé de secours (normalement inutile)
├─ arreter.sh             équivalent Linux / macOS
├─ app/
│  ├─ server.py           serveur HTTP : interface, proxy moteur, historique, WAV
│  ├─ index.html          interface (2 onglets, aucune dépendance externe)
│  ├─ app.js              logique front (génération, file, historique)
│  ├─ i18n.js             traductions (fr/en) et thèmes (sombre/clair/système)
│  ├─ style.css           feuille de style thémable
│  ├─ synth.js            lecteur de partition ABC (si le moteur en renvoie une)
│  └─ favicon.svg
├─ README.md              ← ce fichier (français)
├─ README.en.md           short English readme
├─ LISEZ-MOI.md           documentation complète (installation, API, dépannage)
├─ GUIDE-ECRITURE.md      écrire description et paroles efficaces pour ACE Music
├─ PROMPT-LLM.md          le prompt à donner à un LLM pour écrire vos chansons
├─ LICENSE                licence MIT du code d'AceMusic Studio
├─ LICENSE.yuestudio-mit.txt  licence MIT du projet d'origine (YueStudio)
│
├─ engine/                créé à l'installation : binaires audio.cpp + journaux
├─ models/ACE-Music-V1-Flash-GGUF/   créé à l'installation : poids GGUF
├─ Mes chansons/          créé au premier lancement : les WAV générés
└─ historique.json        créé au premier lancement : métadonnées des générations
```

---

## 🔌 API locale

`server.py` expose une petite API JSON sur `127.0.0.1:8091`, utile pour scripter :

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/state` | état du moteur, backend, qualités installées |
| GET | `/api/history` | historique complet |
| POST | `/api/generate` | lance une génération (`title`, `caption`, `lyrics`, `quality`, `duration_sec`, `seed`, …) |
| GET | `/api/pending`, `/api/pending/<id>` | travaux en cours |
| POST | `/api/update` | notes / titre / favori d'une entrée |
| POST | `/api/import`, GET `/api/export` | import / export JSON de l'historique |
| POST | `/api/unload` | décharge le modèle (libère la VRAM ; `409` pendant une génération) |
| POST | `/api/bye` | beacon de fermeture d'onglet (déchargement différé) |
| DELETE | `/api/history/<id>` | supprime une entrée et son WAV |
| GET | `/audio/<fichier>` | lecture / téléchargement (gère `Range`) |

```bash
curl -X POST http://127.0.0.1:8091/api/generate \
     -H "Content-Type: application/json" \
     -d '{"title":"Test","caption":"An instrumental piano trio, relaxed jazz, studio recording.","lyrics":"","duration_sec":30}'
```

Les POST exigent `Content-Type: application/json`, un en-tête `Host` local et pas
d'origine croisée : c'est ce qui empêche une page web ouverte dans le même navigateur
de piloter l'application à votre insu. Le moteur audio.cpp est piloté via son API
officielle : `POST /v1/tasks/run`, `POST /v1/tasks/unload_all_models`, `GET /health`,
`GET /v1/models` (modèles `ace-q4` / `ace-q8` / `ace-f16`, suffixe `-eco` en mode VRAM éco).

---

## ⚖️ Licence

| Composant | Licence | Portée |
| --- | --- | --- |
| **Code d'AceMusic Studio** (`app/`, installeurs, docs) | **MIT** | libre, y compris commercial |
| **Code d'origine YueStudio** (dont dérive l'interface) | **MIT** (Tivaphe) | voir `LICENSE.yuestudio-mit.txt` |
| **Poids ACE Music V1 Flash** | **ACE Music V1 Flash Community License** | ⚠️ attribution ACE Music visible requise ; conditions d'usage commercial et de service de génération : **lisez la licence du modèle** avant tout déploiement ou redistribution |
| **audio.cpp** | MIT | — |

Concrètement : le code est libre, mais les morceaux générés relèvent de la licence
communautaire d'ACE Music. Vérifiez-la avant tout usage commercial.

---

## 🙏 Crédits

- **[ACE Music](https://acemusic.ai/) / TimeDomain** — modèle ACE Music V1 Flash.
- **[audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF)** — poids convertis en GGUF autonomes.
- **[audio.cpp](https://github.com/0xShug0/audio.cpp)** — inférence locale performante (ggml), binaires précompilés Windows / Linux / macOS (release `v0.9.8-mr3-acemusic`).
- **[YueStudio](https://github.com/Tivaphe/YuEStudio)** (Tivaphe, MIT) — l'application dont AceMusic Studio est adapté.

AceMusic Studio n'est affilié à aucun de ces projets : c'est une interface d'assemblage
qui les rend utilisables en un clic sur un PC grand public.

---

## 🗺️ Idées d'évolution

- Génération **en streaming** (le moteur sait émettre l'audio pendant la génération :
  `mode: streaming`, premier son en quelques secondes) avec lecture progressive.
- Batch natif audio.cpp (`POST /v1/tasks/batch`, jusqu'à 4 chansons en parallèle sur GPU).
- Affichage de la partition ABC si le moteur la renvoie un jour dans ses artefacts.
- Import d'un audio de référence / reprise (*cover*) quand audio.cpp l'exposera pour ACE Music.

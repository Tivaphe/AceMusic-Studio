# 📖 AceMusic Studio — documentation complète

Interface locale pour **ACE Music V1 Flash** (GGUF) via le moteur **audio.cpp** :
description + paroles optionnelles → chanson complète (voix + instruments) ou
instrumental, en WAV 48 kHz stéréo, sans cloud ni compte.

Adaptation de [YueStudio](https://github.com/Tivaphe/YuEStudio) (Tivaphe, MIT) au
modèle [audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF).

---

## 1. Installation

### Windows

1. Python 3.12 (une seule fois) : `winget install -e --id Python.Python.3.12`
2. `1-INSTALLER.bat` — télécharge le moteur audio.cpp (release
   `v0.9.8-mr3-acemusic`, backend CUDA 12.4/13.3, Vulkan ou CPU selon votre
   machine) et le modèle Q8 par défaut. Reprise automatique si coupure,
   vérification des tailles.
3. `2-LANCER.bat` — démarre le moteur (caché) + l'interface, ouvre
   <http://127.0.0.1:8091>.

Options PowerShell : `.\installer.ps1 -Qualite q4`, `-Qualite f16`,
`-ToutesQualites` (~22 Go), `-Backend vulkan`, `-Backend cpu`, `-Verifier`.

### Linux / macOS

```sh
./install.sh            # backend auto, qualité Q8
./lancer.sh             # http://127.0.0.1:8091
./install.sh --verifier # diagnostic sans rien télécharger
```

`--qualite q4|f16`, `--toutes-qualites`, `--backend cuda|vulkan|cpu`
(Linux x86_64) ; macOS Apple Silicon = Metal, Mac Intel = CPU.
⚠️ Les binaires Ubuntu officiels exigent **glibc ≥ 2.38** (Ubuntu 24.04+) ;
sur un système plus ancien, compilez audio.cpp depuis les sources
(<https://github.com/0xShug0/audio.cpp>) et copiez `audiocpp_server` dans
`engine/` (avec un fichier `engine/backend.txt` contenant `cpu`, `vulkan`…).

### Ce qui est téléchargé

| Quoi | Où | Taille |
| --- | --- | ---: |
| Moteur audio.cpp | `engine/` | ~50–450 Mo selon backend |
| Modèle Q4_0 / Q8_0 / F16 | `models/ACE-Music-V1-Flash-GGUF/` | 4,89 / 6,77 / 10,30 Go |

Un seul fichier par qualité : le GGUF est **autonome** (modèle de langage,
encodeurs de texte, transformeur de diffusion, décodeur et tokenizers intégrés).
Aucun sidecar, aucun VAE séparé, aucun Python côté moteur.

---

## 2. Utilisation

| Champ | Rôle |
| --- | --- |
| **Titre** | Nom du fichier et de l'entrée d'historique (proposé automatiquement si vide). |
| **Description** ⭐ | Phrase complète (anglais recommandé) : genre, voix, instruments, ambiance, structure. Obligatoire. Les puces ajoutent un préréglage au texte. |
| **Paroles** | Optionnelles. Balises `[Verse]`, `[Chorus]`… **Vide = instrumental.** |
| **Durée demandée** | 10 à 600 s (avancé). Le modèle peut finir un peu plus tôt. |
| **Langue des paroles** | `auto` (détection intégrée) ou code forcé. |
| **Qualité** | Q4 (rapide, ~7 Go VRAM), Q8 ⭐ (~8,6 Go, meilleur texte chanté), F16 (~12 Go). |
| **Économie VRAM** | `mem_saver` : encodeurs sur CPU + décodeur tuilé → ~1,5–2 Go de moins, un peu plus lent. Recharge le modèle. |
| **Étapes de diffusion** | 15 par défaut ; 20–30 = rendu plus fin, plus lent. |
| **Échantillonneur** | AB3 (défaut) ou Euler. |
| **Profondeur de boucle** | Passages dans le cœur du modèle de langage : 1 rapide, 2 défaut, 3 profond. |
| **Partition ABC préalable** | Le modèle compose mélodie/accords avant de générer (meilleure structure, partition interne non affichée). |
| **Graine** | Vide = aléatoire ; fixée = reproductible. |

Description + paroles ≤ **4000 caractères** au total dans l'interface (le moteur
concatène le tout dans un prompt de 4096 caractères). Le compteur sous le champ
Paroles surveille la limite.

**File d'attente** : « ➕ Ajouter à la file » empile des demandes (formulaire
courant), générées l'une après l'autre. **Historique** : écoute, téléchargement,
copie de la description/paroles, ♻️ réutiliser, 🎲 régénérer (nouvelle graine),
renommer, note, favori, recherche, export/import JSON.

**Ctrl+Entrée** lance la génération, **Ctrl+H** bascule vers l'historique.

---

## 3. Arrêt et VRAM

- Fermer la fenêtre de lancement (ou Ctrl+C) décharge le modèle, coupe le moteur
  et supprime `acemusicstudio.pid` — propre également en fin de session Windows.
- Fermer l'**onglet** envoie un beacon : la VRAM est libérée après 5 s, sauf si la
  page revient (F5 ne coûte donc pas de rechargement).
- Après **30 min d'inactivité**, le moteur décharge le modèle tout seul
  (`idle_unload_ms` dans `engine/server.json`).
- Le bouton **🧹 Libérer la VRAM** décharge à la demande (refusé pendant une
  génération). `3-ARRETER.bat` / `./arreter.sh` = secours en cas de blocage.
- Le modèle **n'est chargé qu'à la première génération** (chargement paresseux) :
  le démarrage de l'app est instantané.

---

## 4. API locale (127.0.0.1:8091)

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/state` | moteur (installé/prêt/backend/port), qualités installées, compteurs |
| GET | `/api/history` | historique complet |
| POST | `/api/generate` | lance une génération, renvoie `202 {job_id}` |
| GET | `/api/pending` · `/api/pending/<id>` | état des travaux (`running`/`done`/`error`, entrée créée) |
| POST | `/api/update` | `{id, changes:{title, note, favori}}` |
| POST | `/api/import` · GET `/api/export` | JSON `{export:"AceMusicStudio", version:1, entries:[…]}` |
| POST | `/api/open-songs` | ouvre le dossier `Mes chansons` |
| POST | `/api/unload` | décharge le modèle (`409` si génération en cours) |
| POST | `/api/bye` | beacon de fermeture d'onglet |
| DELETE | `/api/history/<id>` | supprime l'entrée **et son WAV** |
| GET | `/audio/<fichier>` | WAV, en-tête `Range` supporté (lecture à position) |

Exemple de corps pour `/api/generate` :

```json
{
  "title": "Piano trio",
  "caption": "An instrumental piano trio with warm upright bass, brushed drums and a clear flowing piano melody, relaxed jazz, studio recording.",
  "lyrics": "",
  "quality": "q8",
  "duration_sec": 30,
  "language": "auto",
  "steps": 15,
  "sampler_mode": "ab3",
  "loop_depth": 2,
  "generate_score": false,
  "mem_saver": false,
  "seed": 42
}
```

Sécurité des POST : `Content-Type: application/json` obligatoire, en-tête `Host`
local, refus de `Sec-Fetch-Site: cross-site` et des origines non locales — une
page web quelconque ouverte dans le même navigateur ne peut pas piloter l'app.

Côté moteur (port 8080 par défaut, interne), AceMusic Studio écrit
`engine/server.json` (un modèle par qualité, doublé en variante `-eco` quand
`mem_saver` est actif) et appelle `POST /v1/tasks/run` :

```json
{
  "model": "ace-q8",
  "request": {
    "text": "<description>",
    "options": {
      "lyrics": "<paroles>", "duration_sec": 90.0, "language": "auto",
      "num_inference_steps": 15, "sampler_mode": "ab3", "loop_depth": 2,
      "generate_score": false, "seed": 42
    }
  }
}
```

---

## 5. Dépannage

| Symptôme | Solution |
| --- | --- |
| `Python est introuvable` | Windows : `winget install -e --id Python.Python.3.12`, rouvrez la fenêtre. Linux/macOS : installez python3 (≥ 3.8). |
| SmartScreen bloque (Windows) | Informations complémentaires → Exécuter quand même. |
| Téléchargement coupé | Relancez l'installeur : il **reprend** où il s'était arrêté. |
| Erreur CUDA au démarrage | Pilote NVIDIA trop ancien, ou forcez Vulkan (`-Backend vulkan` / `--backend vulkan`). |
| `GLIBC_2.38 not found` (Linux) | Binaires prévus pour Ubuntu 24.04+ : mettez à jour ou compilez audio.cpp. |
| `insufficient memory` / panne VRAM | Qualité **Q4** + cochez **Économie VRAM**, fermez les applis GPU, puis 🧹 Libérer la VRAM. |
| Le moteur semble muet | La vraie erreur est dans `engine/journal-moteur.log`. |
| Paroles chantées incomplètes | Qualité Q8/F16, durée plus longue (≈ 10 s/ligne), activez la partition ABC préalable. |
| Génération refusée « 4000 caractères » | Raccourcissez description + paroles (limite moteur : prompt de 4096). |
| Antivirus supprime `audiocpp_server.exe` | Faux positif classique sur binaires ggml non signés : excluez le dossier. |
| Port 8091 ou 8080 déjà pris | L'interface prend le port libre suivant (8092…) ; le moteur réutilise un moteur ACE déjà actif ou prend un port libre (journal au démarrage). |
| `2-LANCER.bat` dit « moteur absent » alors qu'il est là | Sous Linux/macOS utilisez `./lancer.sh` ; sous Windows vérifiez `engine\audiocpp_server.exe`. |

---

## 6. Performances (rappels)

- Mesurées par audio.cpp sur RTX 5090 (décembre 2026, carte du modèle) :
  RTF ≈ **0,13–0,20** selon qualité et préréglage `cuda_perf` — une chanson de
  90 s se génère en **15 à 30 s** une fois le modèle chaud, ~4 s de premier son
  en mode streaming (non utilisé par cette interface, qui travaille en offline).
- Le **premier** appel charge le modèle : comptez 30 à 60 s de plus.
- CPU seul : fonctionnel mais lent (comptez un multiple du temps réel) — pour
  tester, préférez 30 s en Q4.
- `max_loaded_models: 1` : changer de qualité ou de mode éco décharge l'ancien
  modèle avant de charger le nouveau.

---

## 7. Fichiers créés à l'usage

```
engine/server.json          configuration du moteur (régénérée à chaque lancement)
engine/journal-moteur.log   journal du moteur audio.cpp
engine/backend.txt          backend choisi à l'installation
models/ACE-Music-V1-Flash-GGUF/*.gguf   poids téléchargés
Mes chansons/*.wav          vos morceaux (48 kHz stéréo)
historique.json             métadonnées (titre, description, paroles, réglages, graine…)
acemusicstudio.pid          PID de l'interface (arrêt de secours)
```

Tout est **dans le dossier** : déplacez-le, tout suit. Pour désinstaller :
supprimez le dossier.

---

## 8. Licences

- Code AceMusic Studio : **MIT** (`LICENSE`). Interface adaptée de YueStudio
  (Tivaphe, MIT, `LICENSE.yuestudio-mit.txt`).
- Moteur audio.cpp : MIT.
- Poids ACE Music V1 Flash : **ACE Music V1 Flash Community License Agreement**
  (fichier `LICENSE` du dépôt du modèle) — attribution « ACE Music » visible
  requise et conditions particulières pour l'usage commercial et les services
  de génération musicale. **Lisez-la avant de publier ou de vendre quoi que ce
  soit.** Le classifieur de langue embarqué (py3langid) est BSD-3-Clause.

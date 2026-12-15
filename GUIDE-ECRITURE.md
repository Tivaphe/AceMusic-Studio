# ✍️ Bien écrire pour ACE Music — description, paroles, durée

Comment obtenir de bonnes chansons d'ACE Music V1 Flash, d'après la carte officielle
du modèle, ses exemples de démonstration et le code du moteur audio.cpp.

---

## 1. La description (le champ le plus important)

ACE Music ne prend **pas** une liste de tags façon YuE2 : il attend une **phrase
complète** (une ou deux), de préférence **en anglais** — c'est la langue de tous les
exemples officiels. La phrase de la démo officielle de 90 secondes :

> *An English indie pop song with a clear warm lead vocal, acoustic guitar, piano, bass
> and steady drums. Sing the supplied lyrics in order with verse, chorus and bridge
> sections. A flowing melody, a consistent mid-tempo groove and a complete musical ending.*

Recette, dans l'ordre :

1. **Langue chantée + genre** — « A French pop song », « An English indie folk ballad ».
2. **Voix** — claire/chaude, féminine/masculine, duo, rauque… Nommez-la toujours
   pour une chanson chantée.
3. **2 à 4 instruments** — ceux qu'on doit vraiment entendre.
4. **Tempo / énergie / ambiance** — mid-tempo, entraînant, nostalgique, relax…
5. **Structure + fin** — « Sing the supplied lyrics in order with verse, chorus and
   bridge sections », « a complete musical ending » : ces demandes explicites
   améliorent nettement la tenue de la chanson.

Pour un **instrumental** : « An instrumental piano trio with warm upright bass,
brushed drums and a clear flowing piano melody, relaxed jazz, studio recording. »
(l'exemple officiel) — et laissez les paroles vides.

Évitez : les listes de tags sans phrase, les références à des artistes existants,
les BPM chiffrés, les guillemets.

---

## 2. Les paroles (optionnelles)

- **Vides = instrumental.** Le moteur remplace en interne un champ vide par
  `[Instrumental]` : aucun texte n'est chanté.
- **Balises de structure en anglais**, une par ligne : `[Verse]`, `[Chorus]`,
  `[Pre-Chorus]`, `[Bridge]`, `[Intro]`, `[Interlude]`, `[Outro]`.
  `[Intro]` et `[Interlude]` **vides** (balise puis ligne vide) donnent des
  passages instrumentaux.
- **Refrain répété mot pour mot** à chaque occurrence : c'est ce qui crée l'effet
  « refrain » que l'on retient.
- **Lignes régulières** : 6 à 10 syllabes, longueur homogène dans une section,
  rimes AABB ou ABAB. Mots courants, voyelles ouvertes : le modèle articule mieux.
- **Tout ce qui est production va dans la description**, jamais dans les paroles :
  pas d'indications d'instruments, de mixage ou de didascalies entre parenthèses.
- La **langue** des paroles est détectée automatiquement (classifieur intégré au
  GGUF) ; le réglage avancé « Langue des paroles » ne sert qu'à forcer un cas
  ambigu (paroles très courtes, mélange de langues).

Exemple prêt à coller (avec la description « Pop française » des préréglages) :

```
[Verse]
Les néons s'allument au bout du boulevard
La ville respire encore, il n'est pas trop tard
Je garde tes mots pliés dans ma poche
Comme un ticket de train pour une autre époque

[Chorus]
On ira voir la mer au petit matin
On dira que c'est nous, on dira que c'est bien
Et si la nuit nous rattrape en chemin
On allumera nos propres matins

[Verse]
Le périphérique déroule ses lumières
On compte les sorties comme des prières
Tu chantes faux et ça me fait du bien
Je retiens l'instant, je ne retiens rien

[Chorus]
On ira voir la mer au petit matin
On dira que c'est nous, on dira que c'est bien
Et si la nuit nous rattrape en chemin
On allumera nos propres matins

[Bridge]
Et quand le jour se lèvera sur l'eau
On n'aura plus besoin de dire un mot

[Outro]
On ira voir la mer, on ira voir la mer
```

Pour cette grille (22 lignes chantées), demandez **120 à 150 secondes**.

---

## 3. La durée : c'est VOUS qui la choisissez

Contrairement à YuE2, la longueur ne découle pas des paroles : le réglage
**Durée demandée** (10 à 600 s dans l'interface ; 0,08 à 600 côté moteur) fixe la
cible, et le modèle peut terminer un peu avant s'il émet sa fin naturelle.

Repères :

| Usage | Durée conseillée |
| --- | --- |
| Tester une description / une graine | 30 s |
| Instrumental d'ambiance, boucle courte | 30 – 60 s |
| Chanson complète (couplet/refrain/couplet/refrain) | 90 – 120 s |
| Grande forme avec pont et double refrain final | 180 – 300 s |
| Maximum du modèle | 600 s (10 min) |

Si les paroles sont trop longues pour la durée demandée, la fin sera tronquée ou
chantée très vite : comptez **≈ 10 secondes par ligne chantée** et ajustez.

---

## 4. Les limites à connaître

- **Prompt total ≤ 4096 caractères** : le moteur concatène description + paroles
  (avec ses balises internes). L'interface affiche un compteur `…/4000` et bloque
  l'envoi au-delà. Des paroles de roman ne passeront pas : visez une chanson,
  pas un opéra.
- **Qualité des paroles chantées** : sur l'échantillon officiel, Q8_0 chante les
  8 lignes sur 8, Q4_0 en perd 2. Pour du texte important, Q8_0 ou F16.
- **Partition ABC préalable** (réglage avancé) : le modèle écrit d'abord mélodie et
  accords en ABC et s'en sert de guide — la carte officielle montre un meilleur
  respect phonétique des paroles avec partition, au prix d'un peu de temps.
  La partition reste **interne** : elle n'est pas affichée (contrairement à YuE2).
- **Même graine + mêmes textes + mêmes réglages = même chanson** : notez la graine
  des prises que vous aimez (elle est dans l'historique), changez-la pour varier.
- **Profondeur de boucle** : 2 par défaut ; 1 accélère, 3 approfondit le modèle de
  langage (planification et codes) mais ralentit.
- **Étapes de diffusion** : 15 par défaut ; monter à 20–30 affine le rendu sonore,
  sans changer la composition.

---

## 5. Pas d'inspiration ? Faites écrire par un LLM

La carte **🤖 Préparer avec une IA** de l'interface copie un prompt complet
(voir `PROMPT-LLM.md`) : collez-le dans ChatGPT, Claude, Gemini ou Mistral avec
votre style et votre sujet, puis recopiez les blocs **DESCRIPTION** et **PAROLES**
renvoyés dans le formulaire. Le prompt connaît déjà toutes les règles ci-dessus.

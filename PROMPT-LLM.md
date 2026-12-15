# 📋 Le prompt « parolier » pour un LLM externe

AceMusic Studio n'embarque **pas** de LLM local : à la place, la carte
**🤖 Préparer avec une IA** de l'interface copie dans le presse-papiers un prompt
complet, au format exact attendu par ACE Music. Collez-le dans ChatGPT, Claude,
Gemini ou Mistral, puis recopiez les trois blocs renvoyés :

- **TITRE** → champ Titre
- **DESCRIPTION** → champ Description
- **PAROLES** → champ Paroles (ou `[instrumental]` seul pour un instrumental)
- réglez ensuite la **Durée demandée** sur la valeur annoncée.

Le texte intégral du prompt (français et anglais) vit dans `app/index.html`,
balises `<script type="text/plain" id="ai-prompt-template">` et
`id="ai-prompt-template-en"` : c'est la source unique, utilisée à la fois par le
bouton « Copier le prompt » et par l'aperçu dépliable de la carte. Les variables
`{{STYLE}}`, `{{SUJET}}` et `{{DUREE}}` sont remplacées par vos champs avant copie.

## Ce que le prompt impose au LLM

- **Description** : une ou deux phrases complètes en anglais (langue + genre, voix,
  instruments, ambiance, structure), dans le style de l'exemple officiel du modèle —
  jamais une liste de tags.
- **Paroles** : balises `[Verse]`/`[Chorus]`/… toujours en anglais, `[Intro]` et
  `[Interlude]` vides, refrain répété mot pour mot, 6 à 10 syllabes par ligne,
  rimes AABB/ABAB, aucun nom d'instrument ni didascalie.
- **Longueur** calibrée sur la durée visée (≈ 10 secondes chantées par ligne,
  600 s maximum), avec des grilles prêtes pour ~30 s, ~90 s, ~3 min et ~5 min.
- **Langue des paroles** = celle de votre sujet ; les balises restent en anglais.

## Astuce

Si le LLM répond avec du markdown ou des commentaires malgré la consigne,
copiez quand même : seuls les trois blocs comptent. Et si vous demandez un
instrumental dans le sujet, le prompt bascule tout seul (description
« An instrumental… » + `[instrumental]`).

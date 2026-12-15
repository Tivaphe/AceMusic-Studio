/* AceMusic Studio — logique de l'interface (JavaScript vanilla, sans dépendance) */
'use strict';

// ---------------------------------------------------------------------------
// Petits utilitaires
// ---------------------------------------------------------------------------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const STATE = {
  state: null,          // /api/state
  history: [],          // entrées d'historique
  view: 'create',
  search: '',
  favOnly: false,
  job: null,            // { id, timer, startedAt }
  polling: null,
  lastResult: null,
  status: null,         // { kind, text } : état du moteur, rafraîchi au changement de langue
};

function toast(message, kind = '', ms = 4200) {
  message = t(message);   // traduction centralisée : tous les messages passent ici
  const host = $('#toast-host');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(12px)';
    setTimeout(() => el.remove(), 320);
  }, ms);
}

async function api(path, options = {}) {
  const resp = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data = null;
  try { data = await resp.json(); } catch { /* réponse non JSON */ }
  if (!resp.ok) {
    const message = (data && data.error && data.error.message) || `Erreur HTTP ${resp.status}`;
    const err = new Error(message);
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function copyText(text, label = 'Texte') {
  if (!text) { toast('Rien à copier.', 'warn'); return; }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) throw new Error('execCommand refusé');
    }
    toast(tf('{label} copié dans le presse-papiers.', { label }), 'ok', 2200);
  } catch (e) {
    // Repli ultime : on affiche le texte dans une boîte de dialogue, déjà sélectionné.
    try {
      window.prompt(t('Copie automatique indisponible — copiez avec Ctrl+C :'), text);
      toast('Sélectionnez le texte puis Ctrl+C.', 'warn', 6000);
    } catch {
      toast(tf('Copie impossible ({err}). Sélectionnez le texte manuellement.', { err: e.message }), 'err', 6000);
    }
  }
}

function fmtDuration(ms) {
  if (!ms || ms <= 0) return '—';
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtBytes(n) {
  if (!n) return '—';
  const en = typeof I18N !== 'undefined' && I18N.lang === 'en';
  const ko = en ? 'KB' : 'Ko';
  const mo = en ? 'MB' : 'Mo';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} ${ko}`;
  return `${(n / (1024 * 1024)).toFixed(1)} ${mo}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function fmtSeconds(s) {
  if (!s && s !== 0) return '—';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${String(Math.round(s % 60)).padStart(2, '0')}`;
}

function audioUrl(name) {
  return `/audio/${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------
// État du moteur
// ---------------------------------------------------------------------------

const QUALITY_ORDER = ['q8', 'q4', 'f16'];

async function loadState() {
  try {
    STATE.state = await api('/api/state');
  } catch (e) {
    STATE.state = null;
    setEngineStatus('err', 'serveur inaccessible');
    return;
  }
  const eng = STATE.state.engine || {};
  const models = STATE.state.models || {};
  const quals = models.qualities || {};

  if (!eng.installed) {
    setEngineStatus('err', 'moteur non installé');
  } else if (!eng.ready) {
    setEngineStatus('err', 'moteur arrêté');
  } else {
    const backend = (eng.backend || '?').toUpperCase();
    setEngineStatus('ok', 'prêt · {backend}', { backend });
  }

  renderQualityOptions();

  const anyInstalled = Object.values(quals).some((q) => q.installed);
  if (eng.installed && !anyInstalled) {
    toast('Aucun fichier modèle ACE Music téléchargé : relancez l’installeur (1-INSTALLER.bat ou ./install.sh).', 'warn', 9000);
  }
}

/** (Re)construit le sélecteur de qualité — rappelé lors d'un changement de langue. */
function renderQualityOptions() {
  const models = (STATE.state && STATE.state.models) || {};
  const quals = models.qualities || {};
  const sel = $('#f-quality');
  if (!sel) return;
  const previous = sel.value;
  sel.innerHTML = '';
  const ids = QUALITY_ORDER.filter((id) => quals[id]).concat(
    Object.keys(quals).filter((id) => !QUALITY_ORDER.includes(id))
  );
  ids.forEach((id) => {
    const q = quals[id];
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = q.installed ? t(q.label) : tf('{label} — non téléchargé', { label: t(q.label) });
    opt.disabled = !q.installed;
    sel.appendChild(opt);
  });
  const stored = (() => { try { return localStorage.getItem('acemusicstudio.quality'); } catch { return null; } })();
  const wanted = (previous && quals[previous] && quals[previous].installed)
    ? previous
    : (stored && quals[stored] && quals[stored].installed)
      ? stored
      : (models.default_quality && quals[models.default_quality] && quals[models.default_quality].installed
        ? models.default_quality
        : ids.find((id) => quals[id].installed));
  if (wanted) sel.value = wanted;
  updateQualityHint();
}

function setEngineStatus(kind, text, vars) {
  // On stocke le texte NON traduit (+ ses variables) : c'est ce qui permet de le
  // re-traduire correctement quand l'utilisateur change de langue.
  STATE.status = { kind, text, vars: vars || null };
  const el = $('#engine-status');
  if (!el) return;
  el.className = `status status-${kind}`;
  $('.status-text', el).textContent = vars ? tf(text, vars) : t(text);
}

/** Rafraîchit les textes construits dynamiquement (appelé au changement de langue). */
function refreshDynamicStrings() {
  if (STATE.status) {
    const el = $('#engine-status');
    if (el) {
      $('.status-text', el).textContent = STATE.status.vars
        ? tf(STATE.status.text, STATE.status.vars)
        : t(STATE.status.text);
    }
  }
  if (typeof updateQualityHint === 'function') updateQualityHint();
  if (typeof renderHistorySummary === 'function') renderHistorySummary();
  if (typeof renderCaptionChips === 'function') renderCaptionChips();
  if (typeof renderRanges === 'function') renderRanges();
  if (typeof renderQueue === 'function') renderQueue();
  const hint = document.getElementById('ai-hint');
  if (hint) {
    hint.textContent = t('Le prompt sera complété avec votre style et votre sujet.');
  }
}

/**
 * Plages réelles de chaque réglage : valeur par défaut, bornes acceptées par le
 * serveur (ou par le modèle) et plage conseillée. Les bornes affichées ici sont
 * celles vraiment appliquées côté serveur — pas des indications approximatives.
 */
const PARAM_RANGES = {
  seed: {
    def: 'aucune (aléatoire à chaque génération)',
    minMax: '0 – 4 294 967 295',
    ideal: 'toute valeur ; 🎲 pour la figer',
  },
  steps: {
    def: '15 (défaut du modèle)',
    minMax: '1 – 100',
    ideal: '15 par défaut ; 20 – 30 plus fin, plus lent',
  },
  duration: {
    def: '30 s côté moteur (90 s dans le formulaire)',
    minMax: '10 – 600 s dans le formulaire (0,08 – 600 côté moteur)',
    ideal: '30 s pour tester, 90 s pour une chanson, 180 s et plus pour une grande forme',
  },
};

/** Fabrique le bloc « défaut · min–max · conseillé » d'un réglage. */
function makeRangeEl(nom) {
  const cfg = PARAM_RANGES[nom];
  const el = document.createElement('span');
  if (!cfg) return el;
  el.className = 'range';
  el.textContent = `${t('Par défaut')} ${t(cfg.def)}  ·  ${t('min–max')} ${t(cfg.minMax)}`
    + `  ·  ${t('conseillé')} ${t(cfg.ideal)}`;
  return el;
}

/** (Re)pose toutes les plages — rappelé au changement de langue. */
function renderRanges() {
  for (const nom of Object.keys(PARAM_RANGES)) {
    const cible = document.querySelector(`.range[data-range="${nom}"]`);
    if (!cible || !cible.parentElement) continue;
    const neuf = makeRangeEl(nom);
    neuf.dataset.range = nom;       // indispensable : sinon la plage est introuvable au prochain rendu
    cible.parentElement.replaceChild(neuf, cible);
  }
}

function updateQualityHint() {
  const quals = (STATE.state && STATE.state.models && STATE.state.models.qualities) || {};
  const chosen = $('#f-quality').value;
  try { if (chosen) localStorage.setItem('acemusicstudio.quality', chosen); } catch { /* navigation privée */ }
  const q = quals[chosen];
  const hint = $('#quality-hint');
  hint.textContent = q
    ? tf('Fichier unique : {model} · VRAM {vram} (éco {eco}). Changer de qualité recharge le modèle (≈ 30 s).',
        { model: q.model_gguf, vram: q.vram, eco: q.vram_eco })
    : '';
}

// ---------------------------------------------------------------------------
// Formulaire de création
// ---------------------------------------------------------------------------

const CAPTION_PRESETS = [
  'An English indie pop song with a clear warm lead vocal, acoustic guitar, piano, bass and steady drums. Sing the supplied lyrics in order with verse, chorus and bridge sections, a flowing melody and a complete musical ending.',
  'A French pop song with a warm breathy female vocal, analog synths, round bass and soft drums, nostalgic night-drive mood, verse and chorus sections.',
  'An instrumental piano trio with warm upright bass, brushed drums and a clear flowing piano melody, relaxed jazz, studio recording.',
  'A synthwave instrumental with analog bass, wide synth pads and a driving beat, 80s night atmosphere, no vocals.',
  'An acoustic folk song with a soft male vocal, fingerpicked guitar, harmonica and light percussion, warm intimate feeling, verse, chorus and bridge sections.',
  'An energetic electro house instrumental with bright synths, punchy drums and an uplifting drop, club-ready production, no vocals.',
  'A melodic metal song with powerful lead vocals, heavy guitars, double bass drums and an epic chorus, verse, chorus and bridge sections.',
  'A cinematic ambient instrumental with wide pads, deep percussion and a slow emotional build, film score feeling, no vocals.',
];

const EXAMPLE_LYRICS = `[Verse]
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
`;

/** Ajoute une phrase de description à la suite du texte existant (jamais d'effacement). */
function appendCaption(preset) {
  const champ = $('#f-caption');
  const actuel = champ.value.trim();
  if (!actuel) {
    champ.value = preset;
    champ.dispatchEvent(new Event('input', { bubbles: true }));
    return { ajoutes: [preset], ignores: [] };
  }
  if (actuel.toLowerCase().includes(preset.toLowerCase())) {
    return { ajoutes: [], ignores: [preset] };
  }
  const sep = /[.!?]$/.test(actuel) ? ' ' : '. ';
  champ.value = actuel + sep + preset;
  champ.dispatchEvent(new Event('input', { bubbles: true }));
  return { ajoutes: [preset], ignores: [] };
}

/** (Re)construit les puces de description — rappelé lors d'un changement de langue. */
function renderCaptionChips() {
  const host = $('#caption-chips');
  if (!host) return;
  host.innerHTML = '';
  const LABELS = [
    'Indie pop anglaise, voix chaude', 'Pop française, voix féminine douce',
    'Trio de jazz instrumental', 'Synthwave instrumentale années 80',
    'Folk acoustique intimiste', 'Electro house instrumentale',
    'Metal mélodique puissant', 'Ambient cinématique instrumental',
  ];
  CAPTION_PRESETS.forEach((preset, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    const label = LABELS[idx] || preset.split(',')[0];
    b.textContent = t(label);
    b.title = tf('Utiliser cette description : {caption}', { caption: preset });
    b.dataset.preset = preset;      // la valeur envoyée au modèle reste celle d'origine
    host.appendChild(b);
    b.addEventListener('click', () => {
      const { ajoutes } = appendCaption(preset);
      if (ajoutes.length) {
        toast(t('Préréglage ajouté à la description.'), 'ok', 2600);
      } else {
        toast(t('Description inchangée : ce préréglage est déjà présent.'), 'warn', 3200);
      }
      $('#f-caption').focus();
      updateCounters();
    });
  });
}

/** Remet les réglages avancés à leurs valeurs par défaut (sans toucher aux textes). */
function resetAdvancedSettings() {
  $('#f-duration').value = 90;
  $('#f-language').value = 'auto';
  $('#f-steps').value = 15;
  $('#f-sampler').value = 'ab3';
  $('#f-loop-depth').value = '2';
  $('#f-generate-score').checked = false;
  $('#f-mem-saver').checked = false;
  const q8 = $('#f-quality').querySelector('option[value="q8"]');
  if (q8 && !q8.disabled) $('#f-quality').value = 'q8';
  // La graine redevient aléatoire : on vide le champ.
  $('#f-seed').value = '';
  updateQualityHint();
  updateCounters();
  toast(t('Réglages remis aux valeurs par défaut.'), 'ok', 2600);
}

/* Le même exemple de chanson, en anglais : inséré par ✨ Example quand
   l'interface est en anglais (le texte français reste la référence). */
const EXAMPLE_LYRICS_EN = `[Verse]
The neons light up at the end of the boulevard
The city still breathes, it isn't too late
I keep your words folded in my pocket
Like a train ticket for another time

[Chorus]
We'll go see the sea at first light
We'll say it's us, we'll say it's good
And if the night catches up on the way
We'll light up our own mornings

[Verse]
The ring road unrolls all of its lights
We count the exits like prayers
You sing off-key and I don't mind at all
I hold on to the moment, I hold on to nothing

[Chorus]
We'll go see the sea at first light
We'll say it's us, we'll say it's good
And if the night catches up on the way
We'll light up our own mornings

[Bridge]
And when the day rises over the water
We won't need to say a single word

[Outro]
We'll go see the sea, we'll go see the sea
`;

function initForm() {
  renderCaptionChips();
  renderRanges();

  const resetBtn = $('#btn-reset-advanced');
  if (resetBtn) {
    // Un clic sur le bouton ne doit pas ouvrir/fermer le <details>.
    resetBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      resetAdvancedSettings();
    });
  }

  // Tags de structure
  $$('#tagbar .chip[data-tag]').forEach((btn) => {
    btn.addEventListener('click', () => insertTag(btn.dataset.tag));
  });

  $('#btn-example').addEventListener('click', () => {
    const en = typeof I18N !== 'undefined' && I18N.lang === 'en';
    $('#f-lyrics').value = en ? EXAMPLE_LYRICS_EN : EXAMPLE_LYRICS;
    if (!$('#f-caption').value.trim()) {
      // Description d'exemple, dans la langue des paroles chargées.
      $('#f-caption').value = en ? CAPTION_PRESETS[0] : CAPTION_PRESETS[1];
    }
    updateCounters();
    toast('Exemple chargé. Modifiez-le librement !', 'ok', 2600);
  });

  $('#btn-clear-lyrics').addEventListener('click', () => {
    $('#f-lyrics').value = '';
    updateCounters();
    $('#f-lyrics').focus();
  });

  $('#f-seed-lock').addEventListener('click', () => {
    $('#f-seed').value = Math.floor(Math.random() * 100000000);
    toast('Graine fixée : la même demande donnera la même chanson.', '', 3000);
  });

  $('#f-quality').addEventListener('change', updateQualityHint);
  $('#f-lyrics').addEventListener('input', updateCounters);
  $('#f-caption').addEventListener('input', updateCounters);
  $('#btn-cancel').addEventListener('click', cancelJob);
  $('#form-generate').addEventListener('submit', onSubmitGenerate);
  updateCounters();
}

function insertTag(tag) {
  const ta = $('#f-lyrics');
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const before = ta.value.slice(0, start);
  const after = ta.value.slice(end);
  const needBreak = before.length && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  ta.value = before + needBreak + tag + '\n' + after;
  const pos = start + needBreak.length + tag.length + 1;
  ta.focus();
  ta.setSelectionRange(pos, pos);
  updateCounters();
}

function updateCounters() {
  const lyrics = $('#f-lyrics').value;
  const words = lyrics.trim() ? lyrics.trim().split(/\s+/).length : 0;
  const lines = lyrics.trim() ? lyrics.trim().split('\n').length : 0;
  $('#lyrics-words').textContent = words;
  $('#lyrics-lines').textContent = lines;
  const total = ($('#f-caption').value || '').length + lyrics.length;
  const el = $('#prompt-chars');
  if (el) {
    el.textContent = total;
    el.parentElement.style.color = total > 4000 ? 'var(--danger, #e5534b)' : '';
    el.parentElement.title = total > 4000
      ? t('Trop long : le moteur refuse au-delà de 4096 caractères (description + paroles).')
      : '';
  }
}

// ---------------------------------------------------------------------------
// Génération
// ---------------------------------------------------------------------------

const STEP_TIMES = [
  { step: 'send', at: 0 },
  { step: 'load', at: 4 },
  { step: 'plan', at: 20 },
  { step: 'render', at: 45 },
  { step: 'save', at: 120 },
];

function setGenerating(on) {
  $('#btn-generate').disabled = on;
  $('.btn-label', $('#btn-generate')).textContent = on ? '⏳ Génération en cours…' : '🎵 Générer la musique';
  $('#progress').classList.toggle('hidden', !on);
  if (on) {
    $$('#progress-steps li').forEach((li) => li.classList.remove('done', 'active'));
  }
}

function startProgressTicker() {
  const startedAt = Date.now();
  clearInterval(STATE.polling);
  const tick = () => {
    const elapsed = (Date.now() - startedAt) / 1000;
    $('#progress-time').textContent = fmtSeconds(elapsed);
    let activeIndex = 0;
    STEP_TIMES.forEach((s, i) => { if (elapsed >= s.at) activeIndex = i; });
    $$('#progress-steps li').forEach((li, i) => {
      li.classList.toggle('done', i < activeIndex);
      li.classList.toggle('active', i === activeIndex);
    });
    const dureeDemandee = parseFloat(($('#f-duration') || {}).value || '90') || 90;
    const horizon = Math.max(45, dureeDemandee * 0.6);
    const pct = Math.min(95, 4 + (elapsed / horizon) * 91);
    $('#progress-fill').style.width = `${pct}%`;
  };
  tick();
  STATE.polling = setInterval(tick, 1000);
}

function stopProgressTicker() {
  clearInterval(STATE.polling);
  STATE.polling = null;
  $('#progress-fill').style.width = '100%';
}

function readForm() {
  return {
    title: $('#f-title').value.trim(),
    caption: $('#f-caption').value.trim(),
    lyrics: $('#f-lyrics').value.trim(),
    quality: $('#f-quality').value,
    duration_sec: parseFloat($('#f-duration').value || '90'),
    language: $('#f-language').value,
    steps: parseInt($('#f-steps').value || '15', 10),
    sampler_mode: $('#f-sampler').value,
    loop_depth: parseInt($('#f-loop-depth').value || '2', 10),
    generate_score: $('#f-generate-score').checked,
    mem_saver: $('#f-mem-saver').checked,
    seed: $('#f-seed').value.trim() === '' ? null : $('#f-seed').value.trim(),
  };
}

async function onSubmitGenerate(event) {
  event.preventDefault();
  if (QUEUE.running) {
    toast(t('Une file est en cours d\u2019exécution : attendez la fin, ou ajoutez à la file.'), 'warn', 6000);
    return;
  }
  const payload = readForm();

  const msg = $('#form-message');
  msg.className = 'form-message';
  msg.textContent = '';

  if (!payload.caption) { toast('Le champ « Description » est obligatoire.', 'err'); $('#f-caption').focus(); return; }
  if (payload.caption.length + payload.lyrics.length > 4000) {
    toast('Description + paroles trop longues : 4000 caractères maximum au total (limite du moteur : 4096).', 'err', 8000);
    return;
  }
  if (!payload.title) {
    const ligne = payload.lyrics.split('\n').find((l) => l.trim() && !l.trim().startsWith('['))?.trim();
    payload.title = (ligne || payload.caption).slice(0, 40) || 'Sans titre';
    $('#f-title').value = payload.title;
  }

  if (STATE.state && !STATE.state.engine.ready) {
    toast('Le moteur audio.cpp ne répond pas. Relancez le lanceur (2-LANCER.bat ou ./lancer.sh).', 'err', 7000);
  }

  setGenerating(true);
  startProgressTicker();

  try {
    const res = await api('/api/generate', { method: 'POST', body: JSON.stringify(payload) });
    STATE.job = { id: res.job_id, startedAt: Date.now() };
    pollJob(res.job_id);
  } catch (e) {
    stopProgressTicker();
    setGenerating(false);
    msg.className = 'form-message err';
    msg.textContent = e.message;
    toast(e.message, 'err', 8000);
  }
}

async function pollJob(jobId) {
  const check = async () => {
    let data;
    try {
      data = await api(`/api/pending/${jobId}`);
    } catch (e) {
      if (e.status === 404) {
        // travail terminé puis oublié : on recharge l'historique
        stopProgressTicker();
        setGenerating(false);
        await refreshHistory();
        return;
      }
      setTimeout(check, 3000);
      return;
    }
    if (data.status === 'running') {
      setTimeout(check, 2500);
      return;
    }
    stopProgressTicker();
    setGenerating(false);
    STATE.job = null;
    if (data.status === 'done' && data.entry) {
      await refreshHistory();
      showResult(data.entry, data.audio_url);
      setView('history');
      toast(tf('« {titre} » est prête !', { titre: data.entry.title }), 'ok', 5000);
    } else {
      const message = (data.error && data.error.message) || 'La génération a échoué.';
      const msg = $('#form-message');
      msg.className = 'form-message err';
      msg.textContent = message;
      toast(message, 'err', 12000);
    }
  };
  setTimeout(check, 1200);
}

function cancelJob() {
  stopProgressTicker();
  setGenerating(false);
  STATE.job = null;
  const msg = $('#form-message');
  msg.className = 'form-message';
  msg.textContent = 'Attente annulée côté interface — le moteur termine tout de même la chanson, elle apparaîtra dans l’historique.';
  toast('Suivi annulé. La génération continue en arrière-plan.', 'warn', 7000);
}

// ---------------------------------------------------------------------------
// File d'attente (côté interface) : plusieurs morceaux d'affilée
// ---------------------------------------------------------------------------

const QUEUE = { items: [], running: false, seq: 0 };

const QUEUE_ICONS = { pending: '⏳', running: '🎬', done: '✅', error: '❌' };

function queueAutoTitle(payload) {
  if (payload.title) return payload.title;
  const ligne = (payload.lyrics || '').split('\n').find((l) => l.trim() && !l.trim().startsWith('['))?.trim();
  return (ligne || payload.caption || '').slice(0, 40) || t('Sans titre');
}

/** Ajoute un payload (formulaire ou resynthèse) à la file et lance le traitement. */
function addToQueuePayload(payload) {
  payload.title = queueAutoTitle(payload);
  QUEUE.items.push({ id: 'q' + (++QUEUE.seq), payload, status: 'pending', message: '' });
  renderQueue();
  toast(tf('« {titre} » ajoutée à la file.', { titre: payload.title }), 'ok');
  processQueue();
}

function addToQueueFromForm() {
  const payload = readForm();
  if (!payload.caption) { toast(t('Le champ « Description » est obligatoire.'), 'err'); $('#f-caption').focus(); return; }
  addToQueuePayload(payload);
}

function renderQueue() {
  const list = $('#queue-list');
  if (!list) return;
  list.classList.toggle('hidden', QUEUE.items.length === 0);
  $('#btn-queue-clear').classList.toggle('hidden', QUEUE.items.length === 0);
  list.innerHTML = '';
  QUEUE.items.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = 'queue-item ' + item.status;
    const st = document.createElement('span');
    st.className = 'q-status';
    st.textContent = QUEUE_ICONS[item.status] || '⏳';
    st.title = t({ pending: 'en attente', running: 'en cours…', done: 'terminée', error: 'échec' }[item.status]);
    const body = document.createElement('div');
    body.className = 'q-body';
    const ti = document.createElement('div');
    ti.className = 'q-title';
    ti.textContent = `${idx + 1}. ${item.payload.title || t('Sans titre')}`;
    const sty = document.createElement('div');
    sty.className = 'q-style';
    sty.textContent = item.payload.caption || '';
    body.append(ti, sty);
    if (item.message) {
      const msg = document.createElement('div');
      msg.className = 'q-msg';
      msg.textContent = item.message;
      body.append(msg);
    }
    li.append(st, body);
    if (item.status === 'pending') {
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn btn-mini q-remove';
      rm.textContent = '✖';
      rm.title = t('Retirer de la file');
      rm.addEventListener('click', () => {
        QUEUE.items = QUEUE.items.filter((i) => i.id !== item.id);
        renderQueue();
      });
      li.append(rm);
    }
    list.appendChild(li);
  });
  const pending = QUEUE.items.filter((i) => i.status === 'pending').length;
  const done = QUEUE.items.filter((i) => i.status === 'done').length;
  const errs = QUEUE.items.filter((i) => i.status === 'error').length;
  $('#queue-summary').textContent = QUEUE.items.length
    ? tf('{p} en attente · {d} terminée(s) · {e} échec(s)', { p: pending, d: done, e: errs })
    : '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Traite la file séquentiellement : un seul moteur, un morceau à la fois. */
async function processQueue() {
  if (QUEUE.running) return;
  if (!QUEUE.items.some((i) => i.status === 'pending')) return;
  QUEUE.running = true;
  let current = QUEUE.items.find((i) => i.status === 'pending');
  while (current) {
    // une génération « solo » lancée avant la file ? on attend qu'elle rende la main
    while (STATE.job) await sleep(2000);
    current.status = 'running';
    current.message = '';
    renderQueue();
    setGenerating(true);
    startProgressTicker();
    try {
      const res = await api('/api/generate', { method: 'POST', body: JSON.stringify(current.payload) });
      const data = await waitJob(res.job_id);
      if (data.status === 'done' && data.entry) {
        current.status = 'done';
        await refreshHistory();
        toast(tf('File : « {titre} » est prête.', { titre: data.entry.title }), 'ok', 5000);
      } else if (data.status === 'gone') {
        current.status = 'done';
        await refreshHistory();
      } else {
        current.status = 'error';
        current.message = (data.error && data.error.message) || t('La génération a échoué.');
        toast(current.message, 'err', 9000);
      }
    } catch (e) {
      current.status = 'error';
      current.message = e.message;
      toast(e.message, 'err', 9000);
    }
    stopProgressTicker();
    setGenerating(false);
    renderQueue();
    current = QUEUE.items.find((i) => i.status === 'pending');
  }
  QUEUE.running = false;
  const done = QUEUE.items.filter((i) => i.status === 'done').length;
  if (done) toast(tf('File terminée : {n} chanson(s) générée(s).', { n: done }), 'ok', 6000);
  renderQueue();
}

function clearQueue() {
  QUEUE.items = QUEUE.items.filter((i) => i.status === 'running');
  renderQueue();
}

/** Attente passive d'un travail serveur (partagée par la file et la resynthèse). */
function waitJob(jobId) {
  return new Promise((resolve) => {
    const check = async () => {
      let data;
      try {
        data = await api(`/api/pending/${jobId}`);
      } catch (e) {
        if (e.status === 404) { resolve({ status: 'gone' }); return; }
        setTimeout(check, 3000);
        return;
      }
      if (data.status === 'running') { setTimeout(check, 2500); return; }
      resolve(data);
    };
    setTimeout(check, 1200);
  });
}

// ---------------------------------------------------------------------------
// Contrôleur de lecteur Piano Roll & Synthétiseur ABC
// ---------------------------------------------------------------------------

function setupAbcViewer(container, getAbc, setAbc) {
  if (!window.AceSynth) return;
  const playBtn = container.querySelector('.btn-score-play');
  const stopBtn = container.querySelector('.btn-score-stop');
  const timeEl = container.querySelector('.score-play-time');
  const wrap = container.querySelector('.pianoroll-wrap');
  if (!playBtn || !wrap) return;

  let player = null;

  const updateRoll = () => {
    const abc = getAbc();
    if (!abc) {
      wrap.innerHTML = '';
      return;
    }
    const parsed = window.AceSynth.parseAbcScore(abc);
    wrap.innerHTML = window.AceSynth.renderPianoRollSvg(parsed);
    if (parsed) {
      timeEl.textContent = `0:00 / ${fmtDuration(parsed.totalDuration * 1000)}`;
    }
  };

  const stopPlayback = () => {
    if (player) {
      player.stop();
      player = null;
    }
    playBtn.textContent = '▶️ ' + t('Écouter au synthé');
    stopBtn.disabled = true;
    const cur = wrap.querySelector('.pr-cursor');
    if (cur) cur.style.display = 'none';
  };

  playBtn.addEventListener('click', () => {
    const abc = getAbc();
    if (!abc) return;

    if (player && player.isPlaying) {
      player.pause();
      playBtn.textContent = '▶️ ' + t('Reprendre');
      return;
    }

    if (!player) {
      const parsed = window.AceSynth.parseAbcScore(abc);
      const totalDur = (parsed && parsed.totalDuration) || 0;

      player = new window.AceSynth.AbcPlayer(
        abc,
        (current, total) => {
          timeEl.textContent = `${fmtDuration(current * 1000)} / ${fmtDuration(total * 1000)}`;
          const cur = wrap.querySelector('.pr-cursor');
          if (cur && total > 0) {
            const plotW = 720 - 36 - 10;
            const x = 36 + (current / total) * plotW;
            cur.setAttribute('x1', x);
            cur.setAttribute('x2', x);
            cur.style.display = 'block';
          }
        },
        () => {
          stopPlayback();
        }
      );
    }

    player.play();
    playBtn.textContent = '⏸ ' + t('Pause');
    stopBtn.disabled = false;
  });

  stopBtn.addEventListener('click', stopPlayback);

  updateRoll();

  return {
    refresh: updateRoll,
    stop: stopPlayback,
  };
}

function showResult(entry, url) {
  STATE.lastResult = entry;
  $('#result-empty').classList.add('hidden');
  $('#result-body').classList.remove('hidden');
  $('#result-title').textContent = entry.title || 'Sans titre';
  const audio = $('#result-audio');
  audio.src = url || audioUrl(entry.audio_file);
  audio.load();

  const meta = $('#result-meta');
  meta.innerHTML = '';
  const rows = [
    ['Durée', fmtDuration(entry.duration_ms)],
    ['Description', entry.caption || entry.style || ''],
    ['Qualité', `${t(entry.quality || '')} · ${entry.steps} ${t('étapes')} · seed ${entry.seed}` +
      (entry.duration_sec ? ` · ${entry.duration_sec} s ${t('demandées')}` : '')],
    ['Généré en', `${fmtSeconds(entry.gen_seconds)} (RTF ${entry.rtf ? entry.rtf.toFixed(2) : '—'})`],
    ['Fichier', `${entry.audio_file} · ${fmtBytes(entry.audio_bytes)}`],   // fmtBytes suit la langue
    ['Date', fmtDate(entry.created_at)],
  ];
  rows.forEach(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = t(k);
    const dd = document.createElement('dd'); dd.textContent = v;
    meta.append(dt, dd);
  });

  const dl = $('#result-download');
  dl.href = url || audioUrl(entry.audio_file);
  dl.setAttribute('download', entry.audio_file || 'chanson.wav');

  const scoreWrap = $('#result-score-wrap');
  if (entry.score_abc) {
    $('#result-score').textContent = entry.score_abc;
    scoreWrap.classList.remove('hidden');
    setupAbcViewer($('#result-player-panel'), () => entry.score_abc);
  } else {
    scoreWrap.classList.add('hidden');
  }

  $('#result-copy-caption').onclick = () => copyText(entry.caption || entry.style, t('Description'));
  $('#result-copy-lyrics').onclick = () => copyText(entry.lyrics, t('Paroles'));
  $('#result-copy-score').onclick = () => copyText(entry.score_abc, t('Partition ABC'));

  applyI18n(document.getElementById('result-card'));   // libellés dynamiques
}

// ---------------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------------

async function refreshHistory() {
  try {
    const data = await api('/api/history');
    STATE.history = data.entries || [];
  } catch (e) {
    STATE.history = [];
    toast(tf('Historique illisible : {err}', { err: e.message }), 'err');
  }
  renderHistory();
}

function filteredHistory() {
  const q = STATE.search.trim().toLowerCase();
  return STATE.history.filter((e) => {
    if (STATE.favOnly && !e.favori) return false;
    if (!q) return true;
    return [e.title, e.caption || e.style, e.lyrics, e.note, e.quality]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });
}

/** Ligne de synthèse de l'historique — rappelée au changement de langue. */
function renderHistorySummary(entries) {
  const shown = entries || filteredHistory();
  const totalDur = STATE.history.reduce((acc, e) => acc + (e.duration_ms || 0), 0);
  const totalBytes = STATE.history.reduce((acc, e) => acc + (e.audio_bytes || 0), 0);
  const el = $('#history-summary');
  if (!el) return;
  el.textContent = STATE.history.length
    ? tf(STATE.history.length > 1
        ? '{n} chansons · {musique} de musique · {taille} sur le disque'
        : '{n} chanson · {musique} de musique · {taille} sur le disque',
      { n: STATE.history.length, musique: fmtDuration(totalDur), taille: fmtBytes(totalBytes) })
      + (shown.length !== STATE.history.length ? tf(' · {n} affichée(s)', { n: shown.length }) : '')
    : '';
}

function renderHistory() {
  const list = $('#history-list');

  // Si un élément audio était en cours de lecture, on mémorise son fichier et son temps de lecture
  let playingFile = null;
  let playingTime = 0;
  const currentAudios = list.querySelectorAll('audio.h-audio');
  for (const a of currentAudios) {
    if (!a.paused && a.src) {
      const match = a.src.match(/\/audio\/([^?#]+)/);
      if (match) {
        playingFile = decodeURIComponent(match[1]);
        playingTime = a.currentTime;
      }
      break;
    }
  }

  // Mémorise aussi les cartes dont les paroles ou la partition étaient dépliées
  const openCards = new Set();
  list.querySelectorAll('.hcard[data-id]').forEach((card) => {
    const isUnclipped = !$('.h-lyrics', card)?.classList.contains('clipped');
    if (isUnclipped) openCards.add(card.dataset.id);
  });

  list.innerHTML = '';
  const entries = filteredHistory();

  $('#history-count').textContent = STATE.history.length;
  renderHistorySummary(entries);

  $('#history-empty').classList.toggle('hidden', entries.length > 0);

  const tpl = $('#tpl-history-card');
  entries.forEach((entry) => {
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = entry.id;
    fillCard(node, entry);
    if (openCards.has(String(entry.id))) {
      const lyricsEl = $('.h-lyrics', node);
      const toggleBtn = $('.toggle-lyrics', node);
      if (lyricsEl && toggleBtn) {
        lyricsEl.classList.remove('clipped');
        toggleBtn.textContent = t('👁 Replier');
      }
    }
    const audioEl = $('.h-audio', node);
    if (playingFile && entry.audio_file === playingFile && audioEl) {
      audioEl.currentTime = playingTime;
      audioEl.play().catch(() => {});
    }
    list.appendChild(node);
  });

  applyI18n(document);   // les cartes viennent d'être créées : on les traduit
}

function fillCard(card, entry) {
  $('.h-title', card).textContent = entry.title || t('Sans titre');

  const fav = $('.fav', card);
  fav.textContent = entry.favori ? '★' : '☆';
  fav.classList.toggle('on', !!entry.favori);
  fav.addEventListener('click', async () => {
    entry.favori = !entry.favori;
    fav.textContent = entry.favori ? '★' : '☆';
    fav.classList.toggle('on', entry.favori);
    try {
      await api('/api/update', {
        method: 'POST',
        body: JSON.stringify({ id: entry.id, changes: { favori: entry.favori } }),
      });
    } catch (e) { toast(e.message, 'err'); }
    if (STATE.favOnly) renderHistory();
  });

  $('.h-date', card).textContent = fmtDate(entry.created_at);
  $('.h-duration', card).textContent = `⏱ ${fmtDuration(entry.duration_ms)}`;
  $('.h-quality', card).textContent = `${entry.quality || '?'} · seed ${entry.seed ?? '?'}`;
  $('.h-gentime', card).textContent = tf('généré en {dur}', { dur: fmtSeconds(entry.gen_seconds) });

  const audio = $('.h-audio', card);
  audio.src = audioUrl(entry.audio_file);

  $('.h-caption', card).textContent = entry.caption || entry.style || '';
  const lyricsEl = $('.h-lyrics', card);
  lyricsEl.textContent = entry.lyrics || '';

  $('.copy-caption', card).addEventListener('click', () => copyText(entry.caption || entry.style, 'Description'));
  $('.copy-lyrics', card).addEventListener('click', () => copyText(entry.lyrics, 'Paroles'));
  $('.toggle-lyrics', card).addEventListener('click', (ev) => {
    const clipped = lyricsEl.classList.toggle('clipped');
    ev.currentTarget.textContent = clipped ? t('👁 Déplier') : t('👁 Replier');
  });

  const scoreBlock = $('.h-score', card);
  if (entry.score_abc) {
    scoreBlock.classList.remove('hidden');
    $('.h-score-text', card).textContent = entry.score_abc;
    $('.copy-score', card).addEventListener('click', () => copyText(entry.score_abc, 'Partition ABC'));
    setupAbcViewer(scoreBlock, () => entry.score_abc);
  }

  const meta = $('.h-meta', card);
  meta.innerHTML = '';
  [
    ['Fichier', `${entry.audio_file} · ${fmtBytes(entry.audio_bytes)}`],
    ['Qualité', entry.quality],
    ['Durée demandée', entry.duration_sec ? `${entry.duration_sec} s` : '—'],
    ['Étapes de diffusion', entry.steps],
    ['Échantillonneur', entry.sampler_mode],
    ['Profondeur de boucle', entry.loop_depth],
    ['Langue des paroles', entry.language],
    ['Partition ABC préalable', entry.generate_score ? 'oui' : 'non'],
    ['Économie VRAM', entry.mem_saver ? 'oui (mem_saver)' : 'non'],
    ['Graine', entry.seed],
    ['Durée audio', fmtDuration(entry.duration_ms)],
    ['Temps de calcul', fmtSeconds(entry.gen_seconds)],
    ['RTF', entry.rtf ? Number(entry.rtf).toFixed(3) : '—'],
    ['Fréquence', entry.sample_rate ? `${entry.sample_rate} Hz · ${entry.channels || 2} ${t('canaux')}` : '—'],
    ['Identifiant', entry.id],
  ].forEach(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = t(k);
    const dd = document.createElement('dd'); dd.textContent = v == null ? '—' : t(String(v));
    meta.append(dt, dd);
  });

  const dl = $('.h-download', card);
  dl.href = audioUrl(entry.audio_file);
  dl.setAttribute('download', entry.audio_file || 'chanson.wav');

  $('.h-reuse', card).addEventListener('click', () => reuseEntry(entry, false));
  $('.h-regen', card).addEventListener('click', () => reuseEntry(entry, true));
  $('.h-rename', card).addEventListener('click', () => renameEntry(entry));
  $('.h-note', card).addEventListener('click', () => noteEntry(entry, card));
  $('.h-delete', card).addEventListener('click', () => deleteEntry(entry, card));

  const noteEl = $('.h-note-text', card);
  if (entry.note) {
    noteEl.textContent = `📝 ${entry.note}`;
    noteEl.classList.remove('hidden');
  }
}

function reuseEntry(entry, autoGenerate) {
  $('#f-title').value = entry.title || '';
  $('#f-caption').value = entry.caption || entry.style || '';
  $('#f-lyrics').value = entry.lyrics || '';
  if (entry.quality) {
    const sel = $('#f-quality');
    const opt = Array.from(sel.options).find((o) => o.value === entry.quality && !o.disabled);
    if (opt) { sel.value = entry.quality; updateQualityHint(); }
  }
  $('#f-duration').value = entry.duration_sec || 90;
  if (entry.language) $('#f-language').value = entry.language;
  if (entry.steps) $('#f-steps').value = entry.steps;
  if (entry.sampler_mode) $('#f-sampler').value = entry.sampler_mode;
  if (entry.loop_depth) $('#f-loop-depth').value = String(entry.loop_depth);
  $('#f-generate-score').checked = !!entry.generate_score;
  $('#f-mem-saver').checked = !!entry.mem_saver;
  $('#f-seed').value = autoGenerate ? '' : (entry.seed ?? '');
  updateCounters();
  setView('create');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast(autoGenerate
    ? 'Paramètres rechargés avec une nouvelle graine : génération lancée.'
    : 'Paramètres rechargés dans le formulaire.', 'ok', 3500);
  if (autoGenerate) {
    $('#form-generate').requestSubmit
      ? $('#form-generate').requestSubmit()
      : $('#form-generate').dispatchEvent(new Event('submit', { cancelable: true }));
  }
}

async function renameEntry(entry) {
  const value = window.prompt(t('Nouveau titre :'), entry.title || '');
  if (value === null) return;
  const title = value.trim();
  if (!title) { toast('Titre vide ignoré.', 'warn'); return; }
  try {
    await api('/api/update', { method: 'POST', body: JSON.stringify({ id: entry.id, changes: { title } }) });
    entry.title = title;
    renderHistory();
    toast('Titre mis à jour.', 'ok', 2200);
  } catch (e) { toast(e.message, 'err'); }
}

async function noteEntry(entry, card) {
  const value = window.prompt(t('Note personnelle (vide pour effacer) :'), entry.note || '');
  if (value === null) return;
  const note = value.trim();
  try {
    await api('/api/update', { method: 'POST', body: JSON.stringify({ id: entry.id, changes: { note } }) });
    entry.note = note;
    const noteEl = $('.h-note-text', card);
    noteEl.textContent = note ? `📝 ${note}` : '';
    noteEl.classList.toggle('hidden', !note);
    toast(note ? 'Note enregistrée.' : 'Note effacée.', 'ok', 2200);
  } catch (e) { toast(e.message, 'err'); }
}

async function deleteEntry(entry, card) {
  const ok = window.confirm(tf('Supprimer « {titre} » ?\nLe fichier audio sera aussi effacé du disque.',
      { titre: entry.title || t('Sans titre') }));
  if (!ok) return;
  try {
    await api(`/api/history/${entry.id}`, { method: 'DELETE' });
    STATE.history = STATE.history.filter((e) => e.id !== entry.id);
    card.remove();
    renderHistory();
    toast('Génération supprimée.', 'ok', 2500);
  } catch (e) { toast(e.message, 'err'); }
}

async function clearHistory() {
  if (!STATE.history.length) { toast('L’historique est déjà vide.', 'warn'); return; }
  const ok = window.confirm(
    tf("Effacer les {n} entrées de l'historique ?\n\nLes fichiers audio restent dans « Mes chansons ».", { n: STATE.history.length })
  );
  if (!ok) return;
  try {
    for (const entry of STATE.history) {
      await api(`/api/history/${entry.id}`, { method: 'DELETE' });
    }
  } catch (e) {
    toast(tf('Effacement partiel : {err}', { err: e.message }), 'warn');
  }
  await refreshHistory();
  toast('Historique effacé (les fichiers WAV ont été supprimés du dossier).', 'ok', 5000);
}

// ---------------------------------------------------------------------------
// Fermeture de l'onglet : on libere la VRAM (le moteur reste disponible)
// ---------------------------------------------------------------------------

function initUnloadOnClose() {
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;            // simple mise en cache, on reste
    try {
      if (navigator.sendBeacon) {
        // application/json et non text/plain : le serveur n'accepte plus que ce
        // type (un site tiers ne peut pas l'envoyer sans preflight CORS).
        navigator.sendBeacon('/api/bye', new Blob(['{}'], { type: 'application/json' }));
      }
    } catch (e) { /* jamais bloquant */ }
  });
}

// ---------------------------------------------------------------------------
// Preparation du prompt pour un LLM externe
// ---------------------------------------------------------------------------

function buildAiPrompt() {
  const id = (typeof I18N !== 'undefined' && I18N.lang === 'en')
    ? '#ai-prompt-template-en'
    : '#ai-prompt-template';
  const tpl = $(id) || $('#ai-prompt-template');
  if (!tpl) return '';
  const style = $('#ai-style').value.trim() || '(a preciser : genre, ambiance, instruments, type de voix)';
  const subject = $('#ai-subject').value.trim() || '(a preciser : situation, personnage, emotion, lieu)';
  const duration = $('#ai-duration').value;
  return tpl.textContent
    .replace(/^\n+/, '')
    .replace(/\{\{STYLE\}\}/g, style)
    .replace(/\{\{SUJET\}\}/g, subject)
    .replace(/\{\{DUREE\}\}/g, duration);
}

function initAiCard() {
  const preview = $('#ai-preview');
  const refresh = () => { if (preview) preview.textContent = buildAiPrompt(); };

  $('#btn-ai-copy').addEventListener('click', async () => {
    const prompt = buildAiPrompt();
    if (!$('#ai-style').value.trim() && !$('#ai-subject').value.trim()) {
      toast('Indiquez au moins un style ou un sujet : le prompt sera bien plus utile.', 'warn', 6000);
    }
    await copyText(prompt, 'Prompt pour le LLM');
    $('#ai-hint').textContent = tf(
      'Prompt copié ({n} caractères). Collez-le dans ChatGPT / Claude / Gemini / Mistral, puis recopiez ici les blocs DESCRIPTION et PAROLES.',
      { n: prompt.length.toLocaleString(I18N.lang === 'en' ? 'en-US' : 'fr-FR') });
  });

  ['input', 'change'].forEach((evt) => {
    $('#ai-style').addEventListener(evt, refresh);
    $('#ai-subject').addEventListener(evt, refresh);
    $('#ai-duration').addEventListener(evt, refresh);
  });

  const details = $('.ai-details');
  if (details) details.addEventListener('toggle', () => { if (details.open) refresh(); });
  refresh();
}

// ---------------------------------------------------------------------------
// Navigation / divers
// ---------------------------------------------------------------------------

function setView(view) {
  STATE.view = view;
  $$('.tab').forEach((t) => {
    const on = t.dataset.view === view;
    t.classList.toggle('tab-active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#view-create').classList.toggle('view-active', view === 'create');
  $('#view-history').classList.toggle('view-active', view === 'history');
}

async function checkPendingOnLoad() {
  try {
    const data = await api('/api/pending');
    const running = (data.jobs || []).filter((j) => j.status === 'running');
    if (running.length) {
      setGenerating(true);
      startProgressTicker();
      STATE.job = { id: running[0].job_id, startedAt: Date.now() };
      toast('Une génération est déjà en cours : reprise du suivi.', '', 5000);
      pollJob(running[0].job_id);
      return;
    }
    const done = (data.jobs || []).filter((j) => j.status === 'done' && j.entry);
    if (done.length) {
      const last = done[done.length - 1];
      showResult(last.entry, last.audio_url);
    }
  } catch { /* rien en cours */ }
}

function initUi() {
  $$('.tab').forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));

  $('#btn-open-folder').addEventListener('click', async () => {
    try { await api('/api/open-songs', { method: 'POST', body: '{}' }); }
    catch (e) { toast(e.message, 'err'); }
  });

  $('#btn-unload').addEventListener('click', async () => {
    try {
      const res = await api('/api/unload', { method: 'POST', body: '{}' });
      toast(res.message || 'VRAM libérée.', res.ok ? 'ok' : 'warn');
    } catch (e) { toast(e.message, 'err'); }
  });

  $('#btn-refresh').addEventListener('click', async () => {
    await loadState();
    await refreshHistory();
    toast('Actualisé.', 'ok', 1600);
  });

  $('#btn-clear-history').addEventListener('click', clearHistory);

  $('#btn-queue-add').addEventListener('click', addToQueueFromForm);
  $('#btn-queue-clear').addEventListener('click', clearQueue);

  let searchTimer = null;
  $('#h-search').addEventListener('input', (ev) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      STATE.search = ev.target.value;
      renderHistory();
    }, 160);
  });

  $('#h-fav-only').addEventListener('change', (ev) => {
    STATE.favOnly = ev.target.checked;
    renderHistory();
  });

  $('#btn-import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const entries = Array.isArray(data) ? data : data.entries;
      if (!Array.isArray(entries)) throw new Error('format non reconnu');
      const res = await api('/api/import', { method: 'POST', body: JSON.stringify({ entries }) });
      toast(tf('{n} entrée(s) importée(s). Les fichiers audio doivent être copiés dans « Mes chansons ».', { n: res.added }), 'ok', 7000);
      await refreshHistory();
    } catch (e) {
      toast(tf('Import impossible : {err}', { err: e.message }), 'err', 7000);
    } finally {
      ev.target.value = '';
    }
  });

  // Raccourcis clavier
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      if (STATE.view === 'create') $('#form-generate').requestSubmit();
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'h') {
      ev.preventDefault();
      setView(STATE.view === 'history' ? 'create' : 'history');
    }
  });

  window.addEventListener('beforeunload', (ev) => {
    // On avertit aussi quand la file d'attente n'est pas vide : elle vit en
    // memoire du navigateur, un rechargement la perdrait.
    const busy = STATE.job
      || QUEUE.running
      || QUEUE.items.some((item) => item.status === 'pending');
    if (busy) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
}

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------

(async function main() {
  initI18n();          // thème + langue, avant tout rendu
  initUi();
  initForm();
  initAiCard();
  initUnloadOnClose();
  setView('create');
  await loadState();
  await refreshHistory();
  await checkPendingOnLoad();

  // Vérification périodique de l'état du moteur (toutes les 30 s)
  setInterval(() => { if (!STATE.job) loadState(); }, 30000);

  // Premier rendu terminé : on autorise les transitions de thème.
  requestAnimationFrame(() => document.documentElement.classList.add('theme-ready'));
})();

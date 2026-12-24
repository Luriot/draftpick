/* DraftPick — command deck de champ select. Zéro dépendance. */

const $ = (selector) => document.querySelector(selector);
const ROLE_ORDER = ['top', 'jungle', 'middle', 'bottom', 'support'];
const ROLE_LABELS = { top: 'TOP', jungle: 'JGL', middle: 'MID', bottom: 'BOT', support: 'SUP' };
const ROLE_NAMES = { top: 'Top', jungle: 'Jungle', middle: 'Mid', bottom: 'Bot', support: 'Support' };
const ROLE_OPTIONS = [['', 'Auto'], ...ROLE_ORDER.map((role) => [role, ROLE_NAMES[role]])];

function readEnemyOverrides() {
  try {
    const raw = JSON.parse(localStorage.getItem('drafter.enemyRoles') || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

const TOKEN_KEY = 'draftpick.token';

function readDesktopToken() {
  const match = location.hash.match(/(?:^#|&)token=([A-Za-z0-9_-]{16,})/);
  if (match) {
    try { sessionStorage.setItem(TOKEN_KEY, match[1]); } catch { /* stockage indisponible */ }
    history.replaceState(null, '', location.pathname + location.search);
    return match[1];
  }
  try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; }
}

const ui = {
  token: readDesktopToken(),
  demo: localStorage.getItem('drafter.demo') === '1',
  offMeta: localStorage.getItem('drafter.offMeta') === '1',
  demoStart: Date.now(),
  raw: null,
  activeTab: 'picks',
  selected: { picks: null, bans: null },
  turnKey: null,
  phaseId: null,
  clockKey: null,
  viewKey: null,
  deadline: 0,
  totalMs: 1,
  inFlight: false,
  toast: null,
  offline: false,
  started: false,
  rendered: false,
  roleOverride: localStorage.getItem('drafter.role') || '',
  enemyRoles: readEnemyOverrides(),
  refreshStatus: null,
  refreshBusy: false,
  updateBusy: false,
  lockedId: null,
  localPickId: 0,
};

const els = {};

document.addEventListener('DOMContentLoaded', init);
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img instanceof HTMLImageElement) img.classList.add('img-broken');
}, true);

function init() {
  const params = new URLSearchParams(location.search);
  const demoParam = params.get('demo');
  if (demoParam === '1') {
    ui.demo = true;
    localStorage.setItem('drafter.demo', '1');
  } else if (demoParam === '0') {
    ui.demo = false;
    localStorage.setItem('drafter.demo', '0');
  }
  if (ui.demo) ui.demoStart = Date.now();

  Object.assign(els, {
    appVersion: $('#appVersion'),
    railStateDot: $('#railStateDot'),
    railRefresh: $('#railRefresh'),
    railDataState: $('#railDataState'),
    appUpdateBtn: $('#appUpdateBtn'),
    appUpdateVersion: $('#appUpdateVersion'),
    releasesBtn: $('#releasesBtn'),
    demoBtn: $('#demoToggle'),
    demoLabel: $('#demoLabel'),
    demoReplay: $('#demoReplay'),
    demoExit: $('#demoExit'),
    demoProgress: $('#demoProgress'),
    waitDemo: $('#waitDemo'),
    waiting: $('#waiting'),
    draft: $('#draft'),
    connDot: $('#connDot'),
    connText: $('#connText'),
    gfText: $('#gfText'),
    statusHint: $('#statusHint'),
    patchText: $('#patchText'),
    patchChip: $('#patchChip'),
    account: $('#account'),
    accountAvatar: $('#accountAvatar'),
    accountName: $('#accountName'),
    accountLevel: $('#accountLevel'),
    turnbar: $('#turnbar'),
    turnTitle: $('#turnTitle'),
    phaseLabel: $('#phaseLabel'),
    turnHint: $('#turnHint'),
    timerBig: $('#timerBig'),
    turnProgress: $('#turnProgress'),
    rolePicker: $('#rolePicker'),
    roleSelect: $('#roleSelect'),
    allyTeam: $('#allyTeam'),
    enemyTeam: $('#enemyTeam'),
    winCard: $('#winCard'),
    radarCard: $('#radarCard'),
    pickDetail: $('#pickDetail'),
    compCard: $('#compCard'),
    recoTitle: $('#recoTitle'),
    prepickLine: $('#prepickLine'),
    allPicksHead: $('#allPicksHead'),
    tabPicks: $('#tabPicks'),
    tabBans: $('#tabBans'),
    pickCount: $('#pickCount'),
    banCount: $('#banCount'),
    recoBody: $('#recoBody'),
    sourceLine: $('#sourceLine'),
    picker: $('#picker'),
    pickerTitle: $('#pickerTitle'),
    pickerList: $('#pickerList'),
    pickerSearch: $('#pickerSearch'),
    pickerClose: $('#pickerClose'),
    pickerFoot: $('#pickerFoot'),
    toast: $('#toast'),
    shelf: $('#shelf'),
    metaToggle: $('#metaToggle'),
    offMetaToggle: $('#offMetaToggle'),
  });

  els.demoBtn.addEventListener('click', () => setDemo(!ui.demo));
  els.demoReplay.addEventListener('click', resetDemo);
  els.demoExit.addEventListener('click', () => setDemo(false));
  els.waitDemo.addEventListener('click', () => setDemo(true));
  els.releasesBtn.addEventListener('click', openReleasePage);
  els.appUpdateBtn.addEventListener('click', installUpdate);
  els.railRefresh.addEventListener('click', triggerDataRefresh);
  els.offMetaToggle.checked = ui.offMeta;
  els.offMetaToggle.addEventListener('change', () => {
    ui.offMeta = els.offMetaToggle.checked;
    localStorage.setItem('drafter.offMeta', ui.offMeta ? '1' : '0');
    ui.selected.picks = null;
    poll();
  });
  els.tabPicks.addEventListener('click', () => selectTab('picks'));
  els.tabBans.addEventListener('click', () => selectTab('bans'));
  els.allPicksHead.addEventListener('click', openPicker);
  els.roleSelect.addEventListener('change', () => {
    ui.roleOverride = els.roleSelect.value;
    if (ui.roleOverride) localStorage.setItem('drafter.role', ui.roleOverride);
    else localStorage.removeItem('drafter.role');
    ui.selected = { picks: null, bans: null };
    closePicker();
    poll();
  });

  els.enemyTeam.addEventListener('change', (event) => {
    const select = event.target.closest('.enemy-role-control select');
    if (!select) return;
    const cellId = String(select.dataset.cellId || '');
    if (!cellId) return;
    if (select.value) ui.enemyRoles[cellId] = select.value;
    else delete ui.enemyRoles[cellId];
    localStorage.setItem('drafter.enemyRoles', JSON.stringify(ui.enemyRoles));
    poll();
  });

  els.recoBody.addEventListener('click', (event) => {
    const intent = event.target.closest('[data-intent]');
    if (intent) {
      const id = Number(intent.dataset.intent);
      if (id) selectItem(id);
      return;
    }
    const row = event.target.closest('[data-pick]');
    if (!row) return;
    selectItem(Number(row.dataset.pick));
  });
  els.prepickLine.addEventListener('click', () => {
    if (els.prepickLine.dataset.locked) {
      ui.selected.picks = null;
      renderShelf(ui.raw);
      renderDetail(ui.raw);
      return;
    }
    const id = Number(els.prepickLine.dataset.intent || 0);
    if (id) selectItem(id);
  });

  els.pickerClose.addEventListener('click', closePicker);
  els.picker.querySelector('[data-close-picker]').addEventListener('click', closePicker);
  els.pickerSearch.addEventListener('input', () => renderPickerList(els.pickerSearch.value));
  els.pickerList.addEventListener('click', (event) => {
    const row = event.target.closest('[data-pick]');
    if (!row) return;
    selectItem(Number(row.dataset.pick));
    closePicker();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.picker.hidden) closePicker();
  });

  syncDemoButton();
  updateClock();
  setTimeout(poll, 30);
  setInterval(() => {
    if (!ui.inFlight) poll();
  }, 1000);
  setInterval(updateClock, 100);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      updateClock();
      poll();
    }
  });
}

function setDemo(on) {
  closePicker();
  ui.demo = on;
  ui.demoStart = Date.now();
  localStorage.setItem('drafter.demo', on ? '1' : '0');
  ui.selected = { picks: null, bans: null };
  ui.activeTab = 'picks';
  ui.turnKey = null;
  ui.phaseId = null;
  ui.clockKey = null;
  ui.viewKey = null;
  ui.raw = null;
  syncDemoButton();
  const url = new URL(location.href);
  if (on) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  url.searchParams.delete('t');
  history.replaceState(null, '', url);
  poll();
}

function resetDemo() {
  if (!ui.demo) return;
  closePicker();
  ui.demoStart = Date.now();
  ui.selected = { picks: null, bans: null };
  ui.activeTab = 'picks';
  ui.turnKey = null;
  ui.phaseId = null;
  ui.clockKey = null;
  ui.viewKey = null;
  ui.rendered = false;
  const url = new URL(location.href);
  url.searchParams.delete('t');
  history.replaceState(null, '', url);
  poll();
}

function syncDemoButton() {
  els.demoLabel.textContent = ui.demo ? 'Quitter la démo' : 'Démo';
  els.demoBtn.classList.toggle('is-on', ui.demo);
  els.demoBtn.setAttribute('aria-pressed', String(ui.demo));
  els.demoReplay.hidden = !ui.demo;
  els.demoExit.hidden = !ui.demo;
}

async function poll() {
  if (ui.inFlight) return;
  ui.inFlight = true;
  try {
    const params = new URLSearchParams();
    if (ui.demo) {
      params.set('demo', '1');
      params.set('t', String(Math.max(0, Math.round(Date.now() - ui.demoStart))));
    }
    if (ui.roleOverride) params.set('role', ui.roleOverride);
    if (ui.offMeta) params.set('offmeta', '1');
    const enemyOverrides = Object.entries(ui.enemyRoles)
      .filter(([cellId, role]) => Number.isInteger(Number(cellId)) && ROLE_ORDER.includes(role))
      .map(([cellId, role]) => `${cellId}:${role}`);
    if (enemyOverrides.length) params.set('enemyRoles', enemyOverrides.join(','));
    const query = params.toString();
    const response = await fetch('/api/state' + (query ? '?' + query : ''), {
      cache: 'no-store',
      headers: authHeaders(),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || 'Réponse invalide');
    if (ui.offline) hideToast();
    ui.offline = false;
    applyState(data);
  } catch (error) {
    console.error('[DraftPick]', error);
    if (!ui.offline) showToast('Serveur ou client injoignable : ' + error.message);
    ui.offline = true;
    if (!ui.started) {
      els.connDot.className = 'dot off';
      els.connText.textContent = 'Serveur injoignable';
      els.gfText.textContent = 'Vérifiez que le serveur tourne';
      els.railStateDot.className = 'rail-state-dot is-offline';
    }
  } finally {
    ui.inFlight = false;
    ui.started = true;
  }
}

// ------------------------------------------------------------------ état

function applyState(data) {
  ui.raw = data;
  if (data.inDraft
    && data.phase?.id === 'PLANNING'
    && (data.draft.enemies || []).every((fighter) => !fighter.championId)
    && Object.keys(ui.enemyRoles).length) {
    ui.enemyRoles = {};
    localStorage.removeItem('drafter.enemyRoles');
  }
  pruneEnemyOverrides(data);
  applyChrome(data);
  updateAccount(data.summoner, data.rank);
  updateRailData(data);
  updateAppUpdate(data);
  updateRolePicker(data);
  updateDemoProgress(data);
  updateTurnbar(data);

  const turnKey = data.inDraft ? `${data.phase.id}|${data.phase.myTurn}|${data.phase.myActionType}` : 'waiting';
  const newTurn = turnKey !== ui.turnKey;
  ui.turnKey = turnKey;
  const phaseId = data.inDraft ? data.phase.id : null;
  const phaseChanged = phaseId !== ui.phaseId;
  ui.phaseId = phaseId;
  const clockKey = data.inDraft && data.phase ? `${data.phase.id}|${data.phase.actionKey || ''}` : null;
  const clockChanged = clockKey !== ui.clockKey;
  ui.clockKey = clockKey;
  if (data.inDraft && data.phase) setDeadline(data.phase.remainingMs ?? 0, data.phase.totalMs ?? 0, clockChanged);
  else {
    ui.deadline = 0;
    updateClock();
  }

  if (data.inDraft) {
    // Le changement de phase doit toujours ramener l'onglet par défaut, même
    // quand il coïncide avec un nouveau tour (fin des bans, début des picks).
    if (phaseChanged) {
      ui.selected.picks = null;
      ui.selected.bans = null;
      if (phaseId === 'BAN_PHASE') ui.activeTab = 'bans';
      else if (phaseId === 'PICK_PHASE' || phaseId === 'FINALIZATION') ui.activeTab = 'picks';
    }
    if (newTurn) {
      ui.selected.picks = null;
      if (data.phase.myTurn) {
        ui.activeTab = data.phase.myActionType === 'ban' ? 'bans' : 'picks';
        ui.selected[ui.activeTab] = null;
      }
    }
    if (phaseChanged || (newTurn && data.phase.myTurn)) closePicker();
  }

  const phaseWithoutClock = data.phase ? { ...data.phase, remainingMs: 0, serverNow: 0 } : null;
  const demoInfoForView = data.demoInfo ? { ...data.demoInfo, elapsedMs: 0 } : null;
  const viewKey = JSON.stringify({ ...data, phase: phaseWithoutClock, demoInfo: demoInfoForView });
  const structural = viewKey !== ui.viewKey || newTurn || phaseChanged;
  ui.viewKey = viewKey;

  if (!data.inDraft) {
    showWaiting(data);
    return;
  }

  showDraft();
  ensureSelection(data);
  renderTabs(data);
  if (structural || !ui.rendered) {
    renderAll(data);
    ui.rendered = true;
  }
  if (!els.picker.hidden) {
    if (data.draft?.myChampionId) closePicker();
    else renderPickerList(els.pickerSearch.value);
  }
}

function pruneEnemyOverrides(data) {
  if (!data.inDraft) return;
  const cells = new Set((data.draft.enemies || []).map((fighter) => String(fighter.cellId)));
  let changed = false;
  for (const cellId of Object.keys(ui.enemyRoles)) {
    if (!cells.has(String(cellId))) {
      delete ui.enemyRoles[cellId];
      changed = true;
    }
  }
  if (changed) localStorage.setItem('drafter.enemyRoles', JSON.stringify(ui.enemyRoles));
}

function applyChrome(data) {
  const meta = data.data || {};
  const bracket = meta.bracketLabel ? `Méta ${meta.bracketLabel}` : 'Méta';
  const matchupLabel = meta.matchupBracketLabel ? `matchups ${meta.matchupBracketLabel}` : '';
  const matchupTier = meta.matchupStatus === 'building' && meta.bracketLabel
    ? `matchups ${meta.bracketLabel} en préparation${meta.matchupBracketLabel ? ` (${meta.matchupBracketLabel} actif)` : ''}`
    : matchupLabel;
  els.patchChip.textContent = meta.patch ? `Patch ${meta.patch}` : 'Patch —';
  if (meta.generatedAt) {
    els.patchChip.title = `${bracket}${matchupTier ? ' · ' + matchupTier : ''} · données du ${formatDate(meta.generatedAt)} · ${meta.source || ''}`;
  }
  els.patchText.textContent = meta.patch
    ? `Patch ${meta.patch}${meta.bracketLabel ? ' · ' + meta.bracketLabel : ''}`
    : '—';
  els.sourceLine.textContent = meta.patch
    ? `${bracket}${matchupTier ? ' · ' + matchupTier : ''} · ${shortSource(meta.source)} · ${formatDate(meta.generatedAt)}`
    : 'Données indisponibles';
  els.railStateDot.className = 'rail-state-dot '
    + (data.demo ? 'is-demo' : data.connected ? 'is-online' : 'is-offline');
}

function updateAccount(summoner, rank) {
  if (!summoner) {
    els.account.hidden = true;
    return;
  }
  els.account.hidden = false;
  els.accountName.textContent = summoner.gameName + (summoner.tagLine ? '#' + summoner.tagLine : '');
  const level = summoner.level ? `Niveau ${summoner.level}` : '';
  const rankText = rank?.short || 'Non classé';
  els.accountLevel.textContent = [level, rankText].filter(Boolean).join(' · ');
  els.accountLevel.title = rank?.full || 'Rang indisponible';
  if (summoner.profileIconId) {
    els.accountAvatar.textContent = '';
    els.accountAvatar.style.backgroundImage = `url('/api/profile-icon/${summoner.profileIconId}')`;
  } else {
    els.accountAvatar.style.backgroundImage = '';
    els.accountAvatar.textContent = (summoner.gameName || '?').slice(0, 1).toUpperCase();
  }
}

function updateRailData(data) {
  const check = data.patchCheck || {};
  const refresh = data.refresh || {};
  const previous = ui.refreshStatus;
  ui.refreshStatus = refresh.status || null;
  if (previous === 'running' && refresh.status === 'done') showToast('Statistiques mises à jour');

  els.railRefresh.disabled = refresh.status === 'running';
  els.railRefresh.classList.toggle('is-warning', refresh.status === 'failed' || Boolean(check.outdated));
  if (refresh.status === 'running') {
    els.railDataState.textContent = 'maj…';
    els.railRefresh.title = 'Mise à jour des statistiques en cours';
    return;
  }
  if (refresh.status === 'failed') {
    els.railDataState.textContent = 'échec';
    els.railRefresh.title = refresh.error || 'La mise à jour a échoué';
    return;
  }
  if (check.outdated) {
    els.railDataState.textContent = 'patch diff.';
    els.railRefresh.title = `${check.message || 'Stats et client ne sont pas sur le même patch'} — cliquer pour reconstruire`;
    return;
  }
  els.railDataState.textContent = data.data?.bracketLabel || 'à jour';
  els.railRefresh.title = data.data?.generatedAt
    ? `Données du ${formatDate(data.data.generatedAt)} · ${data.data.source || ''}`
    : 'Données de draft';
}

function updateAppUpdate(data) {
  const update = data.appUpdate || {};
  if (update.current) els.appVersion.textContent = update.current;
  if (update.available && update.latest) {
    els.appUpdateBtn.hidden = false;
    els.appUpdateVersion.textContent = 'v' + update.latest;
    els.appUpdateBtn.title = `DraftPick ${update.latest} est disponible`;
  } else {
    els.appUpdateBtn.hidden = true;
    els.appUpdateVersion.textContent = '';
  }
}

function updateRolePicker(data) {
  const draft = data?.draft;
  const detected = draft ? (draft.detectedRole !== undefined ? draft.detectedRole : draft.myRole) : null;
  const visible = Boolean(data?.inDraft && !detected);
  els.rolePicker.hidden = !visible;
  if (!visible) return;
  const value = draft.myRole || ui.roleOverride || '';
  if (els.roleSelect.value !== value) els.roleSelect.value = value;
}

function updateDemoProgress(data) {
  if (!ui.demo || !data.demoInfo) {
    els.demoProgress.hidden = true;
    return;
  }
  els.demoProgress.hidden = false;
  const elapsed = Math.floor((data.demoInfo.elapsedMs || 0) / 1000);
  const duration = Math.floor((data.demoInfo.durationMs || 0) / 1000);
  els.demoProgress.textContent = `Démo ${clock(elapsed)} / ${clock(duration)}`;
}

function showWaiting(data) {
  closePicker();
  document.body.classList.remove('in-draft');
  document.body.classList.remove('pick-locked');
  els.waiting.hidden = false;
  els.draft.hidden = true;
  els.account.hidden = !data.summoner;
  document.title = 'DraftPick — en attente de draft';
  els.connDot.className = 'dot ' + (data.connected ? 'on' : 'off');
  els.connText.textContent = data.connected
    ? 'League of Legends connecté'
    : (data.demo ? 'Mode démo' : 'Client non détecté');
  els.gfText.textContent = data.connected
    ? (data.gameflow?.label || 'En attente du draft')
    : 'Hors ligne';
  const hint = data.message || data.hint;
  els.statusHint.hidden = !hint;
  els.statusHint.textContent = hint || '';
  els.waitDemo.hidden = false;
  syncDemoButton();
}

function showDraft() {
  document.body.classList.add('in-draft');
  els.waiting.hidden = true;
  els.draft.hidden = false;
  document.title = ui.raw?.demo ? 'DraftPick — démo' : 'DraftPick — draft en cours';
  syncDemoButton();
}

// ------------------------------------------------------------------ horloge

function setDeadline(remainingMs, totalMs, forceReset = false) {
  if (!remainingMs) {
    ui.deadline = 0;
    updateClock();
    return;
  }
  const left = Math.max(0, remainingMs);
  const localLeft = ui.deadline ? Math.max(0, ui.deadline - Date.now()) : null;
  // Le LCU peut faire varier adjustedTimeLeftInPhase de ~1 s. On ne resynchronise
  // que sur une nouvelle action (forceReset / clockKey) ou un vrai saut d'horloge,
  // jamais sur le jitter 29↔30 : le compte à rebours local reste monotone.
  const jumped = localLeft == null || forceReset || left > localLeft + 1500 || left < localLeft - 1500;
  if (jumped) {
    ui.deadline = Date.now() + left;
    ui.totalMs = Math.max(totalMs || 0, left, 1);
  }
  updateClock();
}

function updateClock() {
  if (!ui.deadline) {
    els.timerBig.textContent = ui.raw?.demoInfo?.completed ? '0' : '--';
    els.turnProgress.style.width = '0%';
    return;
  }
  const left = Math.max(0, ui.deadline - Date.now());
  const seconds = Math.ceil(left / 1000);
  els.timerBig.textContent = String(seconds);
  els.timerBig.classList.toggle('urgent', seconds <= 10 && Boolean(ui.raw?.phase?.myTurn));
  const progress = Math.max(0, Math.min(100, (left / ui.totalMs) * 100));
  els.turnProgress.style.width = progress + '%';
}

function updateTurnbar(data) {
  const phase = data.phase;
  if (!data.inDraft || !phase) {
    els.turnbar.classList.remove('is-me', 'is-ban');
    return;
  }
  if (data.demo && data.demoInfo?.completed) {
    els.turnbar.classList.remove('is-me', 'is-ban');
    els.phaseLabel.textContent = 'Démo terminée';
    els.turnTitle.textContent = 'Fin de la draft';
    els.turnHint.textContent = 'La simulation est terminée — rejouez pour revoir la draft';
    return;
  }
  const ban = phase.id === 'BAN_PHASE' || phase.myActionType === 'ban';
  const myTurn = Boolean(phase.myTurn);
  els.turnbar.classList.toggle('is-me', myTurn);
  els.turnbar.classList.toggle('is-ban', ban);
  els.phaseLabel.textContent = String(phase.label || phase.id || '—');
  if (phase.id === 'PLANNING') {
    els.turnTitle.textContent = 'Déclarez vos intentions';
    els.turnHint.textContent = 'Les 10 joueurs préparent leurs bans';
  } else if (ban) {
    els.turnTitle.textContent = myTurn ? 'À vous de ban' : 'Bans en cours';
    els.turnHint.textContent = myTurn
      ? 'Choisissez une cible ; les autres joueurs bannissent en parallèle'
      : 'Les 10 joueurs bannissent en même temps';
  } else if (phase.id === 'FINALIZATION') {
    els.turnTitle.textContent = 'Derniers réglages';
    els.turnHint.textContent = 'Votre équipe est complète';
  } else if (myTurn) {
    els.turnTitle.textContent = 'À vous de pick';
    els.turnHint.textContent = data.draft.myRole
      ? 'Classement recalculé avec les deux compos et la méta de votre palier'
      : 'Rôle non détecté : les picks sont classés toutes lanes';
  } else {
    els.turnTitle.textContent = 'La draft continue';
    els.turnHint.textContent = 'Les rôles adverses et les scores se recalculent à chaque pick';
  }
}

// ------------------------------------------------------------------ équipes

function renderAll(data) {
  // Une fois le pick verrouillé, la décision est prise : on masque la shelf
  // pour laisser le pick du client au centre.
  const locked = Boolean(myLockedChampion(data));
  document.body.classList.toggle('pick-locked', locked);
  els.shelf.hidden = locked;
  els.allyTeam.innerHTML = teamBoardHTML('ally', data);
  els.enemyTeam.innerHTML = teamBoardHTML('enemy', data);
  els.winCard.innerHTML = winCardHTML(data);
  els.radarCard.innerHTML = radarHTML(data.analysis);
  els.compCard.innerHTML = compHTML(data.analysis);
  renderShelf(data);
  renderDetail(data);
}

function teamBoardHTML(side, data) {
  const isAlly = side === 'ally';
  const team = [...(isAlly ? data.draft.allies : data.draft.enemies)];
  const bans = isAlly ? data.draft.bans.allies : data.draft.bans.enemies;
  const locked = team.filter((fighter) => fighter.championId).length;
  if (isAlly) {
    team.sort((a, b) => {
      const ra = a.role ? ROLE_ORDER.indexOf(a.role) : 99;
      const rb = b.role ? ROLE_ORDER.indexOf(b.role) : 99;
      return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb) || a.cellId - b.cellId;
    });
  }
  return `
    <div class="board-head">
      <span class="board-title">${isAlly ? 'Votre équipe' : 'Adversaire'}</span>
      <span class="board-count">${locked}/5</span>
      <div class="board-bans" aria-label="${isAlly ? 'Vos bans' : 'Bans adverses'}">
        <span class="board-bans-label">Bans</span>
        ${bans.map((ban) => `<span class="ban-icon" title="Ban ${esc(ban.name)}">
          <img src="/api/icon/${Number(ban.id)}" alt="" loading="lazy">
        </span>`).join('')}
      </div>
    </div>
    <div class="board-cards">
      ${team.map((fighter) => fighterCardHTML(fighter, isAlly)).join('')}
    </div>`;
}

function fighterCardHTML(fighter, isAlly) {
  const championId = championIdOf(fighter);
  const hasChampion = championId > 0;
  const isMe = Boolean(fighter.isMe);
  const state = fighter.state || 'empty';
  const role = fighter.role || null;
  const roleLabel = role ? (ROLE_LABELS[role] || role.toUpperCase()) : (isAlly ? '—' : '?');
  const source = fighter.roleSource || (isAlly ? 'assigned' : 'unknown');
  const classes = [
    'fighter-card',
    isAlly ? 'ally-fighter' : 'enemy-fighter',
    hasChampion ? 'has-champion' : 'is-empty',
    isMe ? 'is-me' : '',
    state === 'picking' ? 'is-picking' : '',
    !isAlly && hasChampion ? 'has-role-select' : '',
  ].filter(Boolean).join(' ');
  const roleClass = source === 'manual' ? 'is-manual' : source === 'inferred' ? 'is-inferred' : '';
  const roleTitle = source === 'manual'
    ? 'Rôle fixé manuellement'
    : source === 'inferred'
      ? `Rôle estimé${fighter.roleConfidence ? ' · confiance ' + Math.round(fighter.roleConfidence * 100) + ' %' : ''}`
      : isAlly ? 'Rôle assigné' : 'Rôle inconnu';
  const meta = fighter.meta;
  let sub = 'En attente';
  if (hasChampion) {
    if (state === 'locked') {
      sub = meta?.tierLabel
        ? `${meta.tierLabel}${meta.wr != null ? ' · ' + formatPercent(meta.wr) + ' % WR' : ''}`
        : 'Verrouillé';
    } else if (state === 'picking') sub = 'Choisit…';
    else if (state === 'hover') sub = 'Hésitation';
  }
  const roleSelect = !isAlly && hasChampion
    ? `<label class="enemy-role-control" title="${esc(roleTitle)} — ajuster si l’estimation est fausse">
        <select data-cell-id="${Number(fighter.cellId) || 0}" aria-label="Rôle estimé de ${esc(fighter.displayName || 'ce champion')}">
          ${ROLE_OPTIONS.map(([value, label]) => `<option value="${value}" ${role && value === role ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>`
    : '';
  return `<article class="${classes}">
    ${hasChampion
      ? `<div class="fighter-art" style="background-image:url('/api/portrait/${championId}'),url('/api/loading/${championId}'),url('/api/icon/${championId}')"></div>`
      : '<span class="fighter-empty-mark" aria-hidden="true"></span>'}
    <span class="fighter-role-badge ${roleClass}" title="${esc(roleTitle)}">${esc(roleLabel)}${isMe ? ' · vous' : ''}</span>
    ${meta?.tierLabel && hasChampion ? `<span class="fighter-tier">${esc(meta.tierLabel)}</span>` : ''}
    <div class="fighter-info">
      <span class="fighter-name">${hasChampion ? esc(fighter.displayName || `Champion ${championId}`) : (isMe ? 'Votre pick' : 'En attente')}</span>
      <span class="fighter-sub">${esc(sub)}</span>
    </div>
    ${roleSelect}
  </article>`;
}

function winCardHTML(data) {
  const estimate = data.winEstimate;
  if (!estimate) {
    return `<span class="win-title">Estimation de compo</span>
      <div class="win-values"><span class="win-value blue">—</span><span class="win-value red">—</span></div>
      <div class="win-bar"><span class="blue" style="width:50%"></span><span class="red" style="width:50%"></span></div>
      <p class="win-note">Pas encore assez de picks</p>`;
  }
  const blue = Math.max(0, Math.min(100, Number(estimate.blue) || 50));
  const red = 100 - blue;
  return `<span class="win-title">Estimation de compo</span>
    <div class="win-values">
      <span class="win-value blue">${blue}%</span>
      <span class="win-value red">${red}%</span>
    </div>
    <div class="win-bar" title="${estimate.reliable ? 'Heuristique basée sur les WR de lane et le profil des compos' : 'Échantillon encore incomplet'}">
      <span class="blue" style="width:${blue}%"></span>
      <span class="red" style="width:${red}%"></span>
    </div>
    <p class="win-note">${estimate.reliable ? 'Heuristique de compo' : 'Échantillon incomplet'}</p>`;
}

function radarHTML(analysis) {
  const axes = [
    ['frontline', 'Front'],
    ['engage', 'Engage'],
    ['damage', 'Dégâts'],
    ['utility', 'Util'],
    ['mobility', 'Mob'],
  ];
  const center = { x: 100, y: 75 };
  const radius = 49;
  const point = (value, index) => {
    const angle = (-Math.PI / 2) + (index * Math.PI * 2) / axes.length;
    const r = radius * Math.max(0, Math.min(100, Number(value) || 0)) / 100;
    return `${center.x + Math.cos(angle) * r},${center.y + Math.sin(angle) * r}`;
  };
  const polygon = (profile) => axes.map(([key], index) => point(profile?.metrics?.[key], index)).join(' ');
  const rings = [0.25, 0.5, 0.75, 1].map((ratio) => {
    const points = axes.map((_, index) => {
      const angle = (-Math.PI / 2) + (index * Math.PI * 2) / axes.length;
      return `${center.x + Math.cos(angle) * radius * ratio},${center.y + Math.sin(angle) * radius * ratio}`;
    }).join(' ');
    return `<polygon points="${points}" class="radar-grid"></polygon>`;
  }).join('');
  const spokes = axes.map((_, index) => {
    const angle = (-Math.PI / 2) + (index * Math.PI * 2) / axes.length;
    return `<line x1="${center.x}" y1="${center.y}" x2="${center.x + Math.cos(angle) * radius}" y2="${center.y + Math.sin(angle) * radius}" class="radar-spoke"></line>`;
  }).join('');
  const labels = axes.map(([, label], index) => {
    const angle = (-Math.PI / 2) + (index * Math.PI * 2) / axes.length;
    const x = center.x + Math.cos(angle) * (radius + 13);
    const y = center.y + Math.sin(angle) * (radius + 13);
    const anchor = Math.abs(x - center.x) < 8 ? 'middle' : x > center.x ? 'start' : 'end';
    return `<text x="${x}" y="${y + 2}" text-anchor="${anchor}" class="radar-axis">${label}</text>`;
  }).join('');
  return `<h3 class="panel-title">Composition</h3>
    <svg class="radar-svg" viewBox="0 0 200 154" role="img" aria-label="Radar des compositions alliée et adverse">
      <title>Radar de composition</title>
      ${rings}${spokes}
      <polygon points="${polygon(analysis?.enemies)}" class="radar-team red"></polygon>
      <polygon points="${polygon(analysis?.allies)}" class="radar-team blue"></polygon>
      ${labels}
    </svg>
    <div class="radar-legend">
      <span class="legend-item"><span class="legend-dot blue"></span>Vous</span>
      <span class="legend-item"><span class="legend-dot red"></span>Adversaire</span>
    </div>`;
}

function compHTML(analysis) {
  const allies = analysis?.allies;
  const enemies = analysis?.enemies;
  const needs = analysis?.needs || [];
  const threats = analysis?.threats || [];
  const damage = (profile, className) => {
    if (!profile?.damage) return '';
    return `<div class="damage-team">
      <div class="damage-team-head"><span>${className}</span><span>AP / AD</span></div>
      <div class="damage-bar"><span class="ap" style="width:${profile.damage.magic}%"></span><span class="ad" style="width:${profile.damage.physical}%"></span></div>
      <div class="damage-values"><span class="ap">${profile.damage.magic}%</span><span class="ad">${profile.damage.physical}%</span></div>
    </div>`;
  };
  return `<h3 class="panel-title">Lecture des compos</h3>
    <div class="comp-row">
      <span class="comp-label">Besoins alliés</span>
      <div class="comp-items">${needs.length
        ? needs.map((label) => `<span class="comp-item">${esc(label)}</span>`).join('')
        : '<span class="comp-none">Équilibrée</span>'}</div>
    </div>
    <div class="comp-row">
      <span class="comp-label">Menaces adverses</span>
      <div class="comp-items">${threats.length
        ? threats.map((label) => `<span class="comp-item threat">${esc(label)}</span>`).join('')
        : '<span class="comp-none">Aucune menace marquée</span>'}</div>
    </div>
    <div class="damage-split">${damage(allies, 'Vous')}${damage(enemies, 'Adversaire')}</div>`;
}

// ------------------------------------------------------------------ détail

function ensureSelection(data) {
  if (!data?.inDraft) return;
  const local = myFighter(data);
  const localPickId = championIdOf(local);
  if (localPickId !== ui.localPickId) {
    ui.localPickId = localPickId;
    if (ui.activeTab === 'picks') ui.selected.picks = null;
  }
  const locked = myLockedChampion(data);
  if (locked && ui.activeTab === 'picks') {
    if (ui.lockedId !== locked.championId) {
      ui.selected.picks = null;
      ui.lockedId = locked.championId;
    }
    return;
  }
  ui.lockedId = null;
  const list = currentList();
  const selected = ui.selected[ui.activeTab];
  if (!list.some((item) => item.id === selected)) {
    // Le panneau central montre le pick du client par défaut ; une carte de
    // recommandation ne prend sa place qu'après un clic explicite.
    ui.selected[ui.activeTab] = (ui.activeTab === 'picks' && localPickId)
      ? null
      : (list[0]?.id ?? null);
  }
}

function currentList() {
  const data = ui.raw;
  if (!data?.inDraft) return [];
  return ui.activeTab === 'picks' ? data.picks || [] : data.banSuggestions || [];
}

function selectedItem() {
  const list = currentList();
  const id = ui.selected[ui.activeTab];
  return id ? (list.find((item) => item.id === id) || null) : null;
}

function myLockedChampion(data = ui.raw) {
  return (data?.draft?.allies || []).find((fighter) => fighter.isMe && fighter.championId) || null;
}

function myFighter(data = ui.raw) {
  return (data?.draft?.allies || []).find((fighter) => fighter.isMe) || null;
}

function championIdOf(fighter) {
  return Number(fighter?.displayId || fighter?.championId || fighter?.pickIntent || 0);
}

function detailSplashHTML(id) {
  const championId = Number(id);
  return championId > 0
    ? `<div class="detail-splash" style="background-image:url('/api/splash/${championId}')"></div>`
    : '';
}

function renderDetail(data) {
  const local = myFighter(data);
  const localPickId = championIdOf(local);
  const localLocked = Boolean(local?.championId);
  // Une fois le pick verrouillé, le centre reste sur ce pick même si un onglet
  // ou une sélection précédente traîne.
  if (localPickId && (localLocked || (ui.activeTab === 'picks' && !ui.selected.picks))) {
    const tier = local.meta?.tierLabel;
    const wr = local.meta?.wr != null ? `${formatPercent(local.meta.wr)} % WR` : '';
    const locked = localLocked;
    els.pickDetail.innerHTML = `${detailSplashHTML(localPickId)}
      <div class="detail-head">
        <span class="detail-portrait" style="background-image:url('/api/icon/${localPickId}')"></span>
        <div>
          <h3 class="detail-name">${esc(local.displayName || `Champion ${localPickId}`)}</h3>
          <div class="detail-meta">${esc(local.roleLabel || '—')}${tier ? ' · ' + esc(tier) : ''}${wr ? ' · ' + wr : ''}</div>
        </div>
        <div class="detail-score"><b class="is-local">${locked ? 'Votre pick' : 'Pré-sélection'}</b><small>${locked ? 'verrouillé' : 'en cours'}</small></div>
      </div>
      <p class="locked-note">${locked
        ? 'Votre pick est verrouillé. La draft continue : regardez les rôles adverses se préciser et surveillez les menaces de compo.'
        : 'Ce que vous prélockez dans le client apparaît ici, avant même la validation. Cliquez une carte de recommandation pour comparer sans perdre votre pick.'}</p>`;
    return;
  }

  const item = selectedItem();
  if (!item) {
    els.pickDetail.innerHTML = `<div class="detail-empty">${ui.activeTab === 'bans'
      ? 'Aucun ban à conseiller pour le moment'
      : 'Aucun pick disponible pour votre rôle'}</div>`;
    return;
  }

  if (ui.activeTab === 'bans') {
    els.pickDetail.innerHTML = `${detailSplashHTML(item.id)}<div class="detail-head">
      <span class="detail-portrait" style="background-image:url('/api/icon/${Number(item.id)}')"></span>
      <div>
        <h3 class="detail-name">${esc(item.name)}</h3>
        <div class="detail-meta">${esc(item.roleLabel || '—')}${item.tierLabel ? ' · ' + esc(item.tierLabel) : ''} · ban prioritaire</div>
      </div>
      <div class="detail-score"><b>${Math.round(item.score)}</b><small>priorité</small></div>
    </div>
    <ul class="detail-reasons">${(item.reasons || []).slice(0, 3).map((reason) => `<li class="detail-reason">${esc(reason)}</li>`).join('')}</ul>
    ${item.protects ? `<p class="locked-note">Protège votre ${esc(item.protects.name)} d’un counter direct</p>` : ''}`;
    return;
  }

  const breakdown = item.impactBreakdown || {};
  const metaBits = [
    item.roleLabel,
    item.tierLabel,
    item.winRate != null ? `${formatPercent(item.winRate)} % WR` : '',
    item.games ? formatGames(item.games) : '',
  ].filter(Boolean);
  const reasons = (item.reasons || []).slice(0, 3);
  els.pickDetail.innerHTML = `${detailSplashHTML(item.id)}<div class="detail-head">
      <span class="detail-portrait" style="background-image:url('/api/icon/${Number(item.id)}')"></span>
      <div>
        <h3 class="detail-name">${esc(item.name)}</h3>
        <div class="detail-meta">${metaBits.map(esc).join(' · ')}</div>
      </div>
      <div class="detail-score"><b class="${impactTone(item.impact)}">${formatImpact(item.impact)}</b><small>impact estimé</small></div>
    </div>
    <ul class="detail-reasons">${reasons.map((reason) => {
      const tone = typeof reason === 'string' ? 'info' : reason.tone || 'info';
      const text = typeof reason === 'string' ? reason : reason.text;
      return `<li class="detail-reason ${esc(tone)}">${esc(text)}</li>`;
    }).join('')}</ul>
    <div class="detail-components">
      ${[
        ['Matchup', breakdown.matchup],
        ['Méta', breakdown.meta],
        ['Équipe', breakdown.team],
      ].map(([label, value]) => `<div class="component-line"><span class="component-label">${label}</span><span class="component-impact ${impactTone(value)}">${formatImpact(value)}</span></div>`).join('')}
    </div>`;

}

// ------------------------------------------------------------------ shelf

function renderShelf(data) {
  const locked = myLockedChampion(data);
  const list = currentList();
  const isBan = ui.activeTab === 'bans';
  if (locked) return;
  els.metaToggle.hidden = isBan;
  const target = myFighter(data);
  els.recoTitle.textContent = isBan
    ? (target?.displayName ? `Bans pour protéger ${target.displayName}` : 'Bans prioritaires')
    : locked ? 'Votre pick' : 'Vos picks';
  els.tabPicks.setAttribute('aria-selected', String(!isBan));
  els.tabBans.setAttribute('aria-selected', String(isBan));
  els.pickCount.textContent = String((data.picks || []).length);
  els.banCount.textContent = String((data.banSuggestions || []).length);
  const canShowAll = !isBan && list.length > 0;
  els.allPicksHead.hidden = !canShowAll;
  els.allPicksHead.textContent = `Tous (${(data.picks || []).length})`;
  els.prepickLine.hidden = true;
  els.prepickLine.dataset.locked = '';

  if (!isBan && locked) {
    const fighter = myLockedChampion(data);
    els.prepickLine.hidden = false;
    els.prepickLine.dataset.locked = '1';
    els.prepickLine.dataset.intent = '';
    els.prepickLine.innerHTML = ui.selected.picks
      ? `Revenir à votre pick <b>${esc(fighter.displayName)}</b>`
      : `Votre pick <b>${esc(fighter.displayName)}</b> · verrouillé`;
  }

  const intentId = Number(data.draft?.myIntentId || 0);
  if (!isBan && !locked && intentId) {
    const intent = (data.picks || []).find((pick) => pick.id === intentId);
    if (intent) {
      const rank = (data.picks || []).findIndex((pick) => pick.id === intentId) + 1;
      els.prepickLine.hidden = false;
      els.prepickLine.dataset.intent = String(intentId);
      els.prepickLine.innerHTML = `Pré-sélection <b>${esc(intent.name)}</b> · #${rank}/${data.picks.length} · ${formatImpact(intent.impact)}`;
    }
  }

  if (isBan) {
    if (!list.length) {
      els.recoBody.innerHTML = `<div class="shelf-empty"><span><b>Aucun ban à conseiller</b>Les rôles adverses encore ouverts ne présentent pas de menace claire</span></div>`;
      return;
    }
    els.recoBody.innerHTML = list.slice(0, 8).map((item) => pickCardHTML(item, { isBan, selected: item.id === ui.selected.bans })).join('');
    return;
  }

  if (!list.length) {
    els.recoBody.innerHTML = `<div class="shelf-empty"><span><b>Aucun pick disponible</b>Vérifiez le client et votre pool de champions</span></div>`;
    return;
  }
  els.recoBody.innerHTML = list.slice(0, 8).map((item) => pickCardHTML(item, {
    isBan: false,
    selected: item.id === ui.selected.picks,
    intent: item.id === intentId,
  })).join('');
}

function pickCardHTML(item, { isBan, selected, intent }) {
  const tier = item.tierLabel || '';
  const role = item.roleLabel || '';
  const value = isBan ? String(Math.round(item.score)) : formatImpactValue(item.impact);
  const unit = isBan ? '<small>/100</small>' : '<small> %</small>';
  const tone = isBan ? '' : impactTone(item.impact);
  return `<button class="pick-card ${isBan ? 'is-ban' : ''} ${selected ? 'is-selected' : ''} ${intent ? 'is-intent' : ''}"
    type="button" data-pick="${Number(item.id)}" aria-pressed="${Boolean(selected)}"
    title="${esc(item.name)} · ${isBan ? `priorité ${Math.round(item.score)}/100` : `impact estimé ${formatImpact(item.impact)}`}${intent ? ' · pré-sélection' : ''}">
    <span class="pick-art" style="background-image:url('/api/portrait/${Number(item.id)}'),url('/api/loading/${Number(item.id)}'),url('/api/icon/${Number(item.id)}')"></span>
    ${tier ? `<span class="pick-tier">${esc(tier)}</span>` : ''}
    <span class="pick-eff ${tone}">${value}${unit}</span>
    <span class="pick-info">
      <span class="pick-name">${esc(item.name)}</span>
      <span class="pick-role">${esc(role)}${isBan ? ' · ban' : ''}</span>
    </span>
  </button>`;
}

function selectTab(tab) {
  if (ui.activeTab === tab) return;
  closePicker();
  ui.activeTab = tab;
  ui.selected[tab] = null;
  ensureSelection(ui.raw);
  renderShelf(ui.raw);
  renderDetail(ui.raw);
  renderTabs(ui.raw);
}

function renderTabs(data) {
  const locked = myLockedChampion(data);
  els.tabPicks.setAttribute('aria-selected', String(ui.activeTab === 'picks'));
  els.tabBans.setAttribute('aria-selected', String(ui.activeTab === 'bans'));
  els.pickCount.textContent = String((data.picks || []).length);
  els.banCount.textContent = String((data.banSuggestions || []).length);
}

function selectItem(id) {
  if (!id) return;
  const localPickId = championIdOf(myFighter(ui.raw));
  const alreadySelected = ui.selected[ui.activeTab] === id;
  if (ui.activeTab === 'picks' && alreadySelected && localPickId) {
    ui.selected.picks = null;
  } else {
    ui.selected[ui.activeTab] = id;
  }
  renderShelf(ui.raw);
  renderDetail(ui.raw);
}

// ------------------------------------------------------------------ liste complète

function openPicker() {
  const data = ui.raw;
  if (!data?.inDraft || ui.activeTab !== 'picks' || !(data.picks || []).length) return;
  els.picker.hidden = false;
  document.body.classList.add('picker-open');
  els.pickerSearch.value = '';
  renderPickerList('');
  requestAnimationFrame(() => els.pickerSearch.focus());
}

function closePicker() {
  if (!els.picker || els.picker.hidden) return;
  els.picker.hidden = true;
  document.body.classList.remove('picker-open');
  els.pickerSearch.value = '';
}

function renderPickerList(query) {
  const data = ui.raw;
  const list = data?.picks || [];
  const q = String(query || '').trim().toLowerCase();
  const filtered = q
    ? list.filter((pick) => pick.name.toLowerCase().includes(q) || (pick.roleLabel || '').toLowerCase().includes(q))
    : list;
  const intentId = Number(data?.draft?.myIntentId || 0);
  const selectedId = ui.selected.picks;

  if (!filtered.length) {
    els.pickerList.innerHTML = '<div class="picker-empty">Aucun champion ne correspond à cette recherche</div>';
  } else {
    els.pickerList.innerHTML = filtered.map((pick) => {
      const rank = list.findIndex((item) => item.id === pick.id) + 1;
      const tier = pick.tierLabel ? `${pick.tierLabel} · ` : '';
      const wr = pick.winRate != null ? `${formatPercent(pick.winRate)} % WR · ` : '';
      const classes = [
        'picker-row',
        pick.id === selectedId ? 'is-selected' : '',
        pick.id === intentId ? 'is-intent' : '',
      ].filter(Boolean).join(' ');
      return `<button class="${classes}" type="button" data-pick="${Number(pick.id)}" role="listitem">
        <span class="picker-rank">${rank}</span>
        <span class="portrait"><span class="portrait-letter">${esc(initials(pick.name))}</span><img src="/api/icon/${Number(pick.id)}" alt="" loading="lazy"></span>
        <span class="picker-main"><b>${esc(pick.name)}</b><small>${esc(tier + wr + (pick.roleLabel || ''))}</small></span>
        ${pick.id === intentId ? '<span class="picker-tag">pré-sélection</span>' : ''}
        <span class="picker-score ${impactTone(pick.impact)}">${formatImpactValue(pick.impact)}<small> %</small></span>
      </button>`;
    }).join('');
  }
  els.pickerFoot.textContent = `${filtered.length} / ${list.length} champion(s) · `
    + 'Impact estimé = variation de winrate vs un pick neutre (matchup, compo, méta pondérée)';
}

// ------------------------------------------------------------------ mises à jour

async function triggerDataRefresh() {
  if (ui.refreshBusy || ui.refreshStatus === 'running') return;
  ui.refreshBusy = true;
  els.railRefresh.disabled = true;
  els.railDataState.textContent = 'maj…';
  try {
    const response = await fetch('/api/data/refresh', { method: 'POST', headers: authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    showToast('Mise à jour des statistiques lancée — environ 40 s');
  } catch (error) {
    showToast('Mise à jour impossible : ' + error.message);
    els.railRefresh.disabled = false;
  } finally {
    ui.refreshBusy = false;
  }
}

async function installUpdate() {
  if (ui.updateBusy) return;
  ui.updateBusy = true;
  els.appUpdateBtn.disabled = true;
  els.appUpdateVersion.textContent = '…';
  try {
    const response = await fetch('/api/install-update', { method: 'POST', headers: authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (payload.mode === 'manual') {
      window.open(payload.url || ui.raw?.appUpdate?.url, '_blank', 'noopener');
      showToast('L’installeur est sur la release GitHub');
      return;
    }
    if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    showToast('Installeur lancé — suivez l’installeur, puis relancez DraftPick');
  } catch (error) {
    showToast('Mise à jour impossible : ' + error.message);
  } finally {
    ui.updateBusy = false;
    els.appUpdateBtn.disabled = false;
    const latest = ui.raw?.appUpdate?.latest;
    els.appUpdateVersion.textContent = latest ? 'v' + latest : '';
  }
}

async function openReleasePage() {
  try {
    const response = await fetch('/api/open-release', { method: 'POST', headers: authHeaders() });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  } catch (error) {
    const update = ui.raw?.appUpdate;
    if (update?.url) window.open(update.url, '_blank', 'noopener');
    else showToast('Impossible d’ouvrir la release : ' + error.message);
  }
}

// ------------------------------------------------------------------ helpers

function shortSource(source) {
  return String(source || 'snapshot')
    .replace('Riot Data Dragon', 'DDragon')
    .replace('CommunityDragon', 'CDragon')
    .replaceAll(' · ', ' / ');
}

function authHeaders(extra = {}) {
  return ui.token ? { ...extra, 'x-draftpick-token': ui.token } : { ...extra };
}

function formatImpactValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}`;
}

function formatImpact(value) {
  const text = formatImpactValue(value);
  return text === '—' ? text : `${text} %`;
}

function impactTone(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? 'is-positive' : 'is-negative';
}

function formatPercent(value) {
  return Number(value).toFixed(1).replace('.', ',');
}

function formatGames(value) {
  const n = Number(value) || 0;
  if (n >= 1000) return Math.round(n / 1000) + 'k games';
  return n + ' games';
}

function formatDate(value) {
  if (!value) return 'date inconnue';
  try {
    return new Date(value).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return 'date inconnue';
  }
}

function clock(value) {
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function initials(name) {
  const clean = String(name || '').replace(/[^A-Za-zÀ-ÿ0-9]/g, ' ').trim();
  if (!clean) return '?';
  return clean.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function showToast(message) {
  if (ui.toast === message) return;
  ui.toast = message;
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => hideToast(), 6000);
}

function hideToast() {
  els.toast.hidden = true;
  ui.toast = null;
}

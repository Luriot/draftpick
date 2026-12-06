/* DraftPick — logique d'affichage. Zéro dépendance. */

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const ui = {
  demo: localStorage.getItem('drafter.demo') === '1',
  demoStart: Date.now(),
  raw: null,
  activeTab: 'picks',
  selected: { picks: null, bans: null },
  turnKey: null,
  phaseId: null,
  viewKey: null,
  deadline: 0,
  totalMs: 1,
  inFlight: false,
  toast: null,
  offline: false,
  started: false,
  roleOverride: localStorage.getItem('drafter.role') || '',
  refreshStatus: null,
  refreshBusy: false,
};

const els = {};

document.addEventListener('DOMContentLoaded', init);
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img instanceof HTMLImageElement) img.classList.add('img-broken');
}, true);

function init() {
  const demoParam = new URLSearchParams(location.search).get('demo');
  if (demoParam === '1') {
    ui.demo = true;
    localStorage.setItem('drafter.demo', '1');
  } else if (demoParam === '0') {
    ui.demo = false;
    localStorage.setItem('drafter.demo', '0');
  }
  if (ui.demo) ui.demoStart = Date.now();

  Object.assign(els, {
    waiting: $('#waiting'),
    draft: $('#draft'),
    allyTeam: $('#allyTeam'),
    enemyTeam: $('#enemyTeam'),
    recoBody: $('#recoBody'),
    turnbar: $('#turnbar'),
    phaseLabel: $('#phaseLabel'),
    turnTitle: $('#turnTitle'),
    turnHint: $('#turnHint'),
    timerBig: $('#timerBig'),
    timerProgress: null,
    patchChip: $('#patchChip'),
    patchText: $('#patchText'),
    dataNotice: $('#dataNotice'),
    dataNoticeText: $('#dataNoticeText'),
    dataRefreshBtn: $('#dataRefreshBtn'),
    rolePicker: $('#rolePicker'),
    roleSelect: $('#roleSelect'),
    connDot: $('#connDot'),
    connText: $('#connText'),
    gfText: $('#gfText'),
    statusHint: $('#statusHint'),
    account: $('#account'),
    accountAvatar: $('#accountAvatar'),
    accountName: $('#accountName'),
    accountLevel: $('#accountLevel'),
    demoBtn: $('#demoToggle'),
    demoReplay: $('#demoReplay'),
    demoProgress: $('#demoProgress'),
    waitDemo: $('#waitDemo'),
    picker: $('#picker'),
    pickerList: $('#pickerList'),
    pickerSearch: $('#pickerSearch'),
    pickerClose: $('#pickerClose'),
    pickerFoot: $('#pickerFoot'),
    tabPicks: $('#tabPicks'),
    tabBans: $('#tabBans'),
    allPicksHead: $('#allPicksHead'),
    pickCount: $('#pickCount'),
    banCount: $('#banCount'),
    recoTitle: $('#recoTitle'),
    toast: $('#toast'),
    sourceLine: $('#sourceLine'),
    patchChip: $('#patchChip'),
  });

  els.turnbar.insertAdjacentHTML('beforeend', '<span class="turn-progress" id="turnProgress"></span>');
  els.timerProgress = $('#turnProgress');

  els.demoBtn.addEventListener('click', toggleDemo);
  els.demoReplay.addEventListener('click', resetDemo);
  els.waitDemo.addEventListener('click', () => setDemo(true));
  els.dataRefreshBtn.addEventListener('click', triggerDataRefresh);
  els.roleSelect.addEventListener('change', () => {
    ui.roleOverride = els.roleSelect.value;
    if (ui.roleOverride) localStorage.setItem('drafter.role', ui.roleOverride);
    else localStorage.removeItem('drafter.role');
    ui.selected = { picks: null, bans: null };
    closePicker();
    poll();
  });
  els.tabPicks.addEventListener('click', () => selectTab('picks'));
  els.tabBans.addEventListener('click', () => selectTab('bans'));
  els.allPicksHead.addEventListener('click', openPicker);
  els.recoBody.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-picker]')) {
      openPicker();
      return;
    }
    const row = event.target.closest('[data-pick]');
    if (!row) return;
    const id = Number(row.dataset.pick);
    ui.selected[ui.activeTab] = id;
    renderRecommendations();
    renderTabs();
  });

  els.pickerClose.addEventListener('click', closePicker);
  els.picker.querySelector('[data-close-picker]').addEventListener('click', closePicker);
  els.pickerSearch.addEventListener('input', () => renderPickerList(els.pickerSearch.value));
  els.pickerList.addEventListener('click', (event) => {
    const row = event.target.closest('[data-pick]');
    if (!row) return;
    ui.selected.picks = Number(row.dataset.pick);
    closePicker();
    renderRecommendations();
    renderTabs();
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

function toggleDemo() {
  setDemo(!ui.demo);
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
  ui.viewKey = null;
  ui.rendered = false;
  const url = new URL(location.href);
  url.searchParams.delete('t');
  history.replaceState(null, '', url);
  poll();
}

function syncDemoButton() {
  els.demoBtn.textContent = ui.demo ? 'Quitter la démo' : 'Démo';
  els.demoBtn.classList.toggle('is-on', ui.demo);
  els.demoBtn.setAttribute('aria-pressed', String(ui.demo));
  els.demoReplay.hidden = !ui.demo;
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
    const query = params.toString();
    const response = await fetch('/api/state' + (query ? '?' + query : ''), { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || 'Réponse invalide');
    ui.offline = false;
    hideToast();
    applyState(data);
  } catch (error) {
    if (!ui.offline) showToast('Serveur ou client injoignable : ' + error.message);
    ui.offline = true;
    if (!ui.started) {
      els.connDot.className = 'dot off';
      els.connText.textContent = 'Serveur injoignable';
      els.gfText.textContent = 'Vérifiez que le serveur tourne';
    }
  } finally {
    ui.inFlight = false;
    ui.started = true;
  }
}

// ------------------------------------------------------------------ état

function applyState(data) {
  ui.raw = data;
  applyChrome(data);
  updateAccount(data.summoner, data.rank);
  updateDataNotice(data);
  updateRolePicker(data);
  updateDemoProgress(data);
  updateTurnbar(data);
  if (data.inDraft && data.phase) {
    setDeadline(data.phase.remainingMs ?? 0, data.phase.totalMs ?? 0);
  } else {
    ui.deadline = 0;
    updateClock();
  }

  const turnKey = data.inDraft ? `${data.phase.id}|${data.phase.myTurn}|${data.phase.myActionType}` : 'waiting';
  const newTurn = turnKey !== ui.turnKey;
  ui.turnKey = turnKey;

  const phaseId = data.inDraft ? data.phase.id : null;
  const phaseChanged = phaseId !== ui.phaseId;
  ui.phaseId = phaseId;
  if (data.inDraft) {
    if (newTurn && data.phase.myTurn) {
      ui.activeTab = data.phase.myActionType === 'ban' ? 'bans' : 'picks';
      ui.selected[ui.activeTab] = null;
    } else if (phaseChanged) {
      if (phaseId === 'BAN_PHASE') ui.activeTab = 'bans';
      else if (phaseId === 'PICK_PHASE' || phaseId === 'FINALIZATION') ui.activeTab = 'picks';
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
  renderTabs();
  if (structural || !ui.rendered) {
    renderTeams(data);
    renderRecommendations();
    ui.rendered = true;
  } else {
    // les listes peuvent avoir été sélectionnées localement sans changement serveur
    renderTabs();
  }

  if (!els.picker.hidden) {
    if (data.draft?.myChampionId) closePicker();
    else renderPickerList(els.pickerSearch.value);
  }
}

function updateDemoProgress(data) {
  if (!ui.demo || !data.demoInfo) {
    els.demoProgress.hidden = true;
    return;
  }
  els.demoProgress.hidden = false;
  const elapsed = Math.floor((data.demoInfo.elapsedMs || 0) / 1000);
  const duration = Math.floor((data.demoInfo.durationMs || 0) / 1000);
  const fmt = (value) => `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  els.demoProgress.textContent = `Démo ${fmt(elapsed)} / ${fmt(duration)}`;
}

function updateDataNotice(data) {
  const check = data.patchCheck || {};
  const refresh = data.refresh || {};
  const previous = ui.refreshStatus;
  ui.refreshStatus = refresh.status || null;

  if (previous === 'running' && refresh.status === 'done') {
    showToast('Statistiques mises à jour.');
  }

  const show = (text, { error = false, action = true } = {}) => {
    els.dataNotice.hidden = false;
    els.dataNotice.classList.toggle('is-error', error);
    els.dataNoticeText.textContent = text;
    els.dataRefreshBtn.hidden = !action;
    els.dataRefreshBtn.disabled = false;
    els.dataRefreshBtn.textContent = error ? 'Réessayer' : 'Mettre à jour';
  };

  if (refresh.status === 'running') {
    els.dataNotice.hidden = false;
    els.dataNotice.classList.remove('is-error');
    els.dataNoticeText.textContent = 'Mise à jour des statistiques en cours…';
    els.dataRefreshBtn.hidden = true;
    return;
  }
  if (refresh.status === 'failed') {
    show(`Mise à jour impossible · ${refresh.error || 'relance manuellement'}`, { error: true });
    return;
  }
  if (check.outdated) {
    show(`${check.message || 'Stats et client ne sont pas sur le même patch'} — les statistiques doivent être rafraîchies.`);
    return;
  }
  els.dataNotice.hidden = true;
}

async function triggerDataRefresh() {
  if (ui.refreshBusy) return;
  ui.refreshBusy = true;
  els.dataRefreshBtn.disabled = true;
  els.dataRefreshBtn.textContent = 'Mise à jour…';
  try {
    const response = await fetch('/api/data/refresh', { method: 'POST' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    showToast('Mise à jour lancée — environ 40 s.');
  } catch (error) {
    showToast('Mise à jour impossible : ' + error.message);
  } finally {
    ui.refreshBusy = false;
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

function applyChrome(data) {
  const meta = data.data || {};
  const bracket = meta.bracketLabel ? `Méta ${meta.bracketLabel}` : 'Méta';
  const matchupTier = meta.matchupBracketLabel ? `matchups ${meta.matchupBracketLabel}` : '';
  els.patchChip.textContent = meta.patch ? `Patch ${meta.patch}` : 'Patch —';
  if (meta.generatedAt) {
    els.patchChip.title = `${bracket}${matchupTier ? ' · ' + matchupTier : ''} · données du ${formatDate(meta.generatedAt)} · ${meta.source || ''}`;
  }
  els.patchText.textContent = meta.patch
    ? `Patch ${meta.patch}${meta.bracketLabel ? ' · ' + meta.bracketLabel : ''}`
    : '—';
  els.sourceLine.textContent = meta.patch
    ? `${bracket}${matchupTier ? ' · ' + matchupTier : ''} · ${meta.source || 'snapshot'} · données du ${formatDate(meta.generatedAt)}`
    : 'Données indisponibles';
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

function showWaiting(data) {
  closePicker();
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
  els.demoBtn.textContent = ui.demo ? 'Quitter la démo' : 'Démo';
}

function showDraft() {
  els.waiting.hidden = true;
  els.draft.hidden = false;
  document.title = ui.raw?.demo ? 'DraftPick — démo' : 'DraftPick — draft en cours';
  els.demoBtn.textContent = ui.raw?.demo ? 'Quitter la démo' : 'Démo';
}

// ------------------------------------------------------------------ compte à rebours

function setDeadline(remainingMs, totalMs) {
  if (!remainingMs) {
    ui.deadline = 0;
    updateClock();
    return;
  }
  const left = Math.max(0, remainingMs);
  const localLeft = ui.deadline ? Math.max(0, ui.deadline - Date.now()) : null;

  // Ne réinitialise pas l'horloge à chaque poll : certains timers du client
  // peuvent rester stables entre deux réponses. On ne resynchronise que sur
  // un nouveau tour (le serveur remonte) ou sur une vraie dérive.
  const isNewTurn = localLeft == null || left > localLeft + 1500 || left < localLeft - 2500;
  if (isNewTurn) {
    ui.deadline = Date.now() + left;
    ui.totalMs = Math.max(totalMs || 0, left, 1);
  }
  updateClock();
}

function updateClock() {
  if (!ui.deadline) {
    els.timerBig.textContent = ui.raw?.demoInfo?.completed ? '0' : '--';
    els.timerProgress.style.width = '0%';
    return;
  }
  const left = Math.max(0, ui.deadline - Date.now());
  const seconds = Math.ceil(left / 1000);
  els.timerBig.textContent = String(seconds);
  els.timerBig.classList.toggle('urgent', seconds <= 10 && Boolean(ui.raw?.phase?.myTurn));
  const progress = Math.max(0, Math.min(100, (left / ui.totalMs) * 100));
  els.timerProgress.style.width = progress + '%';
}

// ------------------------------------------------------------------ turnbar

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
    els.turnHint.textContent = 'La simulation complète est terminée. Clique sur « Rejouer » pour la relancer.';
    return;
  }

  const ban = phase.id === 'BAN_PHASE' || phase.myActionType === 'ban';
  const myTurn = Boolean(phase.myTurn);
  els.turnbar.classList.toggle('is-me', myTurn);
  els.turnbar.classList.toggle('is-ban', ban);
  els.phaseLabel.textContent = String(phase.label || phase.id || '—');

  if (phase.id === 'PLANNING') {
    els.turnTitle.textContent = 'Déclarez vos intentions';
    els.turnHint.textContent = 'La draft va commencer : les 10 joueurs préparent leurs bans.';
  } else if (ban) {
    els.turnTitle.textContent = myTurn ? 'À vous de ban' : 'Bans en cours';
    els.turnHint.textContent = myTurn
      ? 'Choisissez une cible ; les autres joueurs bannissent en parallèle.'
      : 'Les 10 joueurs bannissent en même temps.';
  } else if (phase.id === 'FINALIZATION') {
    els.turnTitle.textContent = 'Derniers réglages';
    els.turnHint.textContent = 'Votre équipe est complète. Vérifiez les derniers détails.';
  } else if (myTurn) {
    els.turnTitle.textContent = 'À vous de pick';
    els.turnHint.textContent = data.draft.myRole
      ? 'Classement recalculé avec votre équipe, l’adversaire et votre maîtrise.'
      : 'Rôle non détecté : les picks sont classés toutes lanes.';
  } else {
    els.turnTitle.textContent = 'La draft continue';
    els.turnHint.textContent = 'Les scores se recalculent à chaque nouveau pick.';
  }
}

// ------------------------------------------------------------------ équipes

function renderTeams(data) {
  els.allyTeam.innerHTML = teamHTML('ally', data);
  els.enemyTeam.innerHTML = teamHTML('enemy', data);
}

function teamHTML(side, data) {
  const isAlly = side === 'ally';
  const team = isAlly ? data.draft.allies : data.draft.enemies;
  const bans = isAlly ? data.draft.bans.allies : data.draft.bans.enemies;
  const chips = isAlly ? data.analysis?.needs || [] : data.analysis?.threats || [];
  const profile = isAlly ? data.analysis?.allies : data.analysis?.enemies;
  const locked = team.filter((fighter) => fighter.championId).length;
  const chipClass = isAlly ? 'gold' : 'hot';

  const banHTML = bans.length
    ? `<div class="bans">
        <span class="bans-label">Bans ${bans.length}/5</span>
        <div class="ban-list">${bans.map((ban) => `<span class="ban" title="Ban — ${esc(ban.name)}">
          <span class="ban-letter">${esc(initials(ban.name))}</span>
          <img src="/api/icon/${ban.id}" alt="Ban ${esc(ban.name)}" loading="lazy">
        </span>`).join('')}</div>
      </div>`
    : '';

  const chipsHTML = chips.length
    ? `<div class="chips">
        <span class="chips-prefix">${isAlly ? 'Besoins' : 'Menaces'}</span>
        ${chips.map((label) => `<span class="chip ${chipClass}">${esc(label)}</span>`).join('')}
      </div>`
    : '';

  return `
    <div class="team-head">
      <span class="team-name">${isAlly ? 'Votre équipe' : 'Équipe adverse'}</span>
      <span class="team-count">${locked}/5</span>
    </div>
    <ul class="slots">
      ${team.map((fighter) => slotHTML(fighter, isAlly)).join('')}
    </ul>
    ${banHTML}
    ${chipsHTML}
    ${profileHTML(profile)}`;
}

function slotHTML(fighter, isAlly) {
  const isMe = fighter.isMe;
  const role = fighter.roleLabel || '—';
  const hasChampion = Boolean(fighter.displayName);
  const locked = Boolean(fighter.championId);
  const hover = fighter.state === 'hover';
  const picking = fighter.state === 'picking';
  const sub = locked
    ? metaLine(fighter, false)
    : picking ? 'Choisit…'
    : hasChampion ? 'Hésitation'
    : '';
  const classes = [
    'slot',
    hasChampion ? '' : 'empty',
    isMe ? 'is-me' : '',
    picking ? 'picking' : '',
    hover ? 'hover' : '',
  ].filter(Boolean).join(' ');

  const portraitHTML = hasChampion
    ? portrait(fighter.displayId, fighter.displayName)
    : '<span class="slot-empty-mark" aria-hidden="true"></span>';

  return `
    <li class="${classes}">
      <span class="role">${esc(role)}${isMe ? '<span class="you-mini">VOUS</span>' : ''}</span>
      ${portraitHTML}
      <div class="slot-body">
        <span class="slot-name">${hasChampion ? esc(fighter.displayName) : (isMe ? 'Votre pick' : 'En attente')}</span>
        ${sub ? `<span class="slot-sub">${esc(sub)}</span>` : ''}
      </div>
    </li>`;
}

function metaLine(fighter, hover) {
  if (hover) return 'Hésitation';
  const bits = [];
  if (fighter.meta?.tierLabel) bits.push(fighter.meta.tierLabel);
  if (fighter.meta?.wr != null) bits.push(formatPercent(fighter.meta.wr) + ' % WR');
  if (!bits.length) bits.push('Pick verrouillé');
  return bits.join(' · ');
}

// ------------------------------------------------------------------ recommandations

function selectTab(tab) {
  if (ui.activeTab === tab) return;
  closePicker();
  ui.activeTab = tab;
  renderTabs();
  renderRecommendations();
}

function renderTabs() {
  const data = ui.raw;
  const myLocked = myLockedChampion(data);
  const picks = data?.picks?.length || 0;
  const bans = data?.banSuggestions?.length || 0;
  els.tabPicks.setAttribute('aria-selected', String(ui.activeTab === 'picks'));
  els.tabBans.setAttribute('aria-selected', String(ui.activeTab === 'bans'));
  els.pickCount.textContent = myLocked ? '✓' : String(picks);
  els.banCount.textContent = String(bans);
  const showAll = ui.activeTab === 'picks' && !myLocked && picks > 0;
  els.allPicksHead.hidden = !showAll;
  els.allPicksHead.textContent = `Tous (${picks})`;
  els.recoTitle.textContent = ui.activeTab === 'picks'
    ? (myLocked ? 'Votre pick' : 'Meilleurs picks')
    : 'Bans prioritaires';
}

function currentList() {
  const data = ui.raw;
  if (!data) return [];
  return ui.activeTab === 'picks' ? data.picks || [] : data.banSuggestions || [];
}

function renderRecommendations() {
  const data = ui.raw;
  if (!data?.inDraft) return;

  const myLocked = myLockedChampion(data);
  if (myLocked && ui.activeTab === 'picks') {
    els.recoBody.innerHTML = lockedPickHTML(myLocked);
    renderTabs();
    return;
  }

  const list = currentList();
  const isBan = ui.activeTab === 'bans';

  if (!list.length) {
    els.recoBody.innerHTML = `<div class="empty-state"><b>${isBan ? 'Aucun ban à conseiller' : 'Aucun pick disponible'}</b>
      ${isBan ? 'Aucun rôle adverse à menacer pour l’instant : les bans ne serviraient plus à rien.' : 'Vérifiez que le client est bien connecté et que votre pool de champions est chargé.'}</div>`;
    return;
  }

  let selectedId = ui.selected[ui.activeTab];
  if (!list.some((item) => item.id === selectedId)) {
    selectedId = list[0].id;
    ui.selected[ui.activeTab] = selectedId;
  }
  const selected = list.find((item) => item.id === selectedId);
  const alternatives = list.filter((item) => item.id !== selectedId).slice(0, 4);
  const context = isBan ? banContextHTML(data) : intentHTML(data, list);

  els.recoBody.innerHTML = context
    + heroHTML(selected, isBan, selected.id === list[0].id)
    + alternativesHTML(alternatives, isBan);
  renderTabs();
}

function banContextHTML(data) {
  const me = (data.draft.allies || []).find((fighter) => fighter.isMe);
  const targetId = me ? Number(me.championId || me.pickIntent || 0) : 0;
  if (!targetId) {
    return `<div class="ban-line is-empty">
      <span class="ban-dot" aria-hidden="true"></span>
      <span>Pré-sélectionnez un champion pour cibler ses counters.</span>
    </div>`;
  }

  return `<div class="ban-line">
    <span class="ban-dot" aria-hidden="true"></span>
    <span>Bans pour protéger <b>${esc(me.displayName || 'votre champion')}</b></span>
    <span class="ban-sub">${me.championId ? 'pick verrouillé' : 'pré-sélection'}</span>
  </div>`;
}

function intentHTML(data, list) {
  const intentId = Number(data.draft?.myIntentId || 0);
  if (!intentId || data.draft?.myChampionId) return '';
  const me = (data.draft.allies || []).find((fighter) => fighter.isMe);
  const index = list.findIndex((pick) => pick.id === intentId);

  if (index < 0) {
    return `<div class="intent-line is-missing">
      <span class="intent-dot" aria-hidden="true"></span>
      <span class="intent-label">Pré-sélection</span>
      <span class="intent-name">${esc(me?.displayName || 'Champion')}</span>
      <span class="intent-rank">non évalué</span>
    </div>`;
  }

  const pick = list[index];
  return `<button class="intent-line" type="button" data-pick="${intentId}" title="Votre pré-sélection actuelle dans le client">
    <span class="intent-dot" aria-hidden="true"></span>
    <span class="intent-label">Pré-sélection</span>
    <span class="intent-name">${esc(pick.name)}</span>
    <span class="intent-rank">#${index + 1} / ${list.length}</span>
    <span class="intent-score">${Math.round(pick.score)} %</span>
    <span class="intent-chevron" aria-hidden="true">›</span>
  </button>`;
}

function myLockedChampion(data) {
  return (data?.draft?.allies || []).find((fighter) => fighter.isMe && fighter.championId) || null;
}

function lockedPickHTML(fighter) {
  const id = fighter.championId || fighter.displayId;
  const meta = [
    fighter.roleLabel,
    fighter.meta?.tierLabel,
    fighter.damageType ? damageLabel(fighter.damageType) : '',
    'verrouillé',
  ].filter(Boolean).map(esc).join(' · ');
  const win = fighter.meta?.wr != null
    ? `${formatPercent(fighter.meta.wr)} % WR`
    : '';

  return `<article class="hero locked-hero">
    <div class="hero-art" style="background-image:url('/api/splash/${Number(id)}')"></div>
    <div class="hero-content">
      <div class="hero-top">
        ${portrait(id, fighter.displayName, 'hero-portrait')}
        <div>
          <h3>${esc(fighter.displayName)}</h3>
          <div class="hero-sub">
            <span class="hero-meta">${meta}</span>
            ${win ? `<span class="hero-wr">${win}</span>` : ''}
          </div>
        </div>
      </div>
      <p class="locked-note">La draft continue. Suivez les picks adverses et le profil de compo ;
      les recommandations de pick ne s’appliquent plus à votre rôle.</p>
    </div>
  </article>`;
}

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
    els.pickerList.innerHTML = '<div class="picker-empty">Aucun champion ne correspond à cette recherche.</div>';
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
      return `<button class="${classes}" type="button" data-pick="${pick.id}" role="listitem">
        <span class="picker-rank">${rank}</span>
        ${portrait(pick.id, pick.name)}
        <span class="picker-main">
          <b>${esc(pick.name)}</b>
          <small>${esc(tier + wr + (pick.roleLabel || ''))}</small>
        </span>
        ${pick.id === intentId ? '<span class="picker-tag">pré-sélection</span>' : ''}
        <span class="picker-score">${Math.round(pick.score)}<small>%</small></span>
      </button>`;
    }).join('');
  }

  els.pickerFoot.textContent = `${filtered.length} / ${list.length} champion(s) · `
    + 'Efficacité = score composite sur 100 (méta, matchup, compo, maîtrise), pas un winrate.';
}

function heroHTML(item, isBan, isTop) {
  const score = Math.round(Number(item.score) || 0);
  const reasons = (item.reasons || [])
    .filter((reason) => {
      const text = typeof reason === 'string' ? reason : reason.text;
      return !/^Votre maîtrise/.test(text);
    })
    .slice(0, 3);
  const reasonHTML = reasons.map((reason) => {
    if (typeof reason === 'string') return `<li class="reason info">${esc(reason)}</li>`;
    return `<li class="reason ${esc(reason.tone || 'info')}">${esc(reason.text)}</li>`;
  }).join('');

  const metaBits = [];
  if (item.roleLabel) metaBits.push(esc(item.roleLabel));
  if (item.tierLabel) metaBits.push(esc(item.tierLabel));
  if (item.damageType) metaBits.push(damageLabel(item.damageType));
  if (item.masteryPoints) metaBits.push(`Maîtrise ${formatPoints(item.masteryPoints)}`);
  const winLine = !isBan && item.winRate != null
    ? `${formatPercent(item.winRate)} % WR${item.games ? ' · ' + formatGames(item.games) : ''}`
    : '';

  return `
    <article class="hero ${isBan ? 'is-ban' : ''}">
      <div class="hero-art" style="background-image:url('/api/splash/${item.id}')"></div>
      <div class="hero-content">
        <div class="hero-top">
          ${portrait(item.id, item.name, 'hero-portrait')}
          <div>
            <h3>${esc(item.name)}</h3>
            <div class="hero-sub">
              <span class="hero-meta">${metaBits.join(' · ')}</span>
              ${winLine ? `<span class="hero-wr">${winLine}</span>` : ''}
            </div>
          </div>
          <div class="score-block">
            <div class="score-orb" style="--pct:${Math.max(0, Math.min(100, score))}" title="Efficacité composite sur 100 — méta, matchup, compo, maîtrise" aria-label="${isBan ? 'Priorité' : 'Efficacité'} ${score} sur 100">
              <span>${score}</span><small>%</small>
            </div>
            <span class="score-caption">${isBan ? 'priorité' : 'efficacité'}</span>
          </div>
        </div>
        <ul class="reasons">${reasonHTML}</ul>
        ${isBan ? '' : breakdownHTML(item)}
      </div>
    </article>`;
}

function alternativeSubtitle(item) {
  const texts = (item.reasons || []).map((reason) => typeof reason === 'string' ? reason : reason.text).filter(Boolean);
  const matchup = texts.find((text) => /^(Bon matchup|Counter)/.test(text));
  if (matchup) return matchup;
  if (item.masteryPoints) return `Maîtrise ${formatPoints(item.masteryPoints)} pts`;
  if (item.tierLabel && item.winRate != null) return `${item.tierLabel} · ${formatPercent(item.winRate)} % WR`;
  return texts[0] || item.roleLabel || '';
}

function breakdownHTML(item) {
  const components = item.components || {};
  const rows = [
    ['Méta', components.meta],
    ['Matchup', components.matchup],
    ['Équipe', components.team],
    ['Maîtrise', components.mastery],
  ];
  return `<div class="breakdown">${rows.map(([label, value]) => {
    const safe = Math.max(0, Math.min(100, Number(value) || 0));
    return `<div class="stat">
      <div class="stat-line"><span class="stat-label">${label}</span><span class="stat-value">${Math.round(safe)}</span></div>
      <div class="meter"><span style="width:${safe}%"></span></div>
    </div>`;
  }).join('')}</div>`;
}

function alternativesHTML(list, isBan) {
  if (!list.length) return '';
  const rows = list.map((item) => {
    const score = Math.round(Number(item.score) || 0);
    const sub = alternativeSubtitle(item);
    return `<button class="alt ${isBan ? 'is-ban' : ''}" type="button" data-pick="${item.id}" aria-pressed="false">
      ${portrait(item.id, item.name)}
      <span class="alt-main">
        <span class="alt-name">${esc(item.name)}</span>
        <span class="alt-sub">${esc(sub)}</span>
      </span>
      <span class="alt-score">${score}<small>%</small></span>
    </button>`;
  }).join('');
  return `<div class="alt-list">${rows}</div>`;
}

// ------------------------------------------------------------------ profil

function profileHTML(profile) {
  if (!profile || !profile.known) return '';
  const damage = profile.damage;
  if (!damage) return '';

  const metrics = [
    ['Frontline', profile.metrics?.frontline],
    ['Engage', profile.metrics?.engage],
    ['Dégâts', profile.metrics?.damage],
    ['Util', profile.metrics?.utility],
  ].map(([label, value]) => {
    const safe = Math.max(0, Math.min(100, Number(value) || 0));
    return `<div class="metric">
      <span class="metric-label">${label}</span>
      <b class="metric-value">${safe}</b>
      <i class="metric-bar"><span style="width:${safe}%"></span></i>
    </div>`;
  }).join('');

  return `<div class="team-profile">
    <div class="damage-wrap">
      <div class="damage-bar">
        <span class="ap" style="width:${damage.magic}%"></span>
        <span class="ad" style="width:${damage.physical}%"></span>
      </div>
      <div class="damage-legend">
        <span class="ap">AP ${damage.magic} %</span>
        <span class="ad">AD ${damage.physical} %</span>
      </div>
    </div>
    <div class="profile-grid">${metrics}</div>
  </div>`;
}

// ------------------------------------------------------------------ helpers

function portrait(id, name, extraClass = '') {
  if (!id) return '<span class="slot-empty-mark">—</span>';
  return `<span class="portrait ${extraClass}">
    <span class="portrait-letter">${esc(initials(name))}</span>
    <img src="/api/icon/${Number(id)}" alt="${esc(name || 'Champion')}" loading="lazy" decoding="async">
  </span>`;
}

function initials(name) {
  const clean = String(name || '').replace(/[^A-Za-zÀ-ÿ0-9]/g, ' ').trim();
  if (!clean) return '?';
  return clean.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function damageLabel(type) {
  if (type === 'magic') return 'AP';
  if (type === 'physical') return 'AD';
  return 'Mixte';
}

function formatPercent(value) {
  return Number(value).toFixed(1).replace('.', ',');
}

function formatPoints(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' M';
  if (n >= 1000) return Math.round(n / 1000) + ' k';
  return String(n);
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
  showToast.timer = setTimeout(hideToast, 6000);
}

function hideToast() {
  els.toast.hidden = true;
  ui.toast = null;
}

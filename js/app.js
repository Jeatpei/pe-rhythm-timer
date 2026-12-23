import { GROOVE_STYLES, RhythmAudioEngine } from './rhythm-audio.js';

const $ = (id) => document.getElementById(id);

const WORKOUT_PRESETS = [
  {
    id: 'tabata',
    label: '⚡ Tabata 經典',
    name: 'Tabata 經典體能訓練',
    prep: 5,
    work: 20,
    rest: 10,
    rounds: 8,
    bpm: 136,
    style: 'edm',
    pacerAccel: false,
    stations: ['開合跳', '原地高抬腿', '徒手深蹲', '登山者'],
  },
  {
    id: 'circuit',
    label: '🔄 體能 6 站循環',
    name: '操場 6 站體能循環',
    prep: 5,
    work: 40,
    rest: 20,
    rounds: 6,
    bpm: 128,
    style: 'drumline',
    pacerAccel: false,
    stations: ['開合跳', '徒手深蹲', '原地高抬腿', '登山者', '棒式撐體', '折返小跑'],
  },
  {
    id: 'jumprope',
    label: '🪢 一分鐘跳繩',
    name: '一分鐘跳繩體適能挑戰',
    prep: 5,
    work: 60,
    rest: 0,
    rounds: 1,
    bpm: 152,
    style: 'sprint',
    pacerAccel: false,
    stations: ['一分鐘跳繩全力衝刺'],
  },
  {
    id: 'pacer',
    label: '🏃 漸速折返節拍',
    name: '漸速折返跑節拍（每 3 趟加速）',
    prep: 5,
    work: 15,
    rest: 0,
    rounds: 12,
    bpm: 120,
    style: 'drumline',
    pacerAccel: true,
    stations: ['漸速折返跑'],
  },
  {
    id: 'warmup',
    label: '🎵 輕快暖身操',
    name: '課前五段活力暖身操',
    prep: 5,
    work: 30,
    rest: 10,
    rounds: 5,
    bpm: 116,
    style: 'warmup',
    pacerAccel: false,
    stations: ['肩頸與手臂繞環', '擴胸轉體伸展', '弓箭步壓腿', '左右側弓步', '原地輕快慢跑'],
  },
];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const wrap = $('toastWrap');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

function formatStopwatch(ms) {
  const totalCs = Math.max(0, Math.floor(ms / 10));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${min < 10 ? '0' : ''}${min}:${sec < 10 ? '0' : ''}${sec}.${cs < 10 ? '0' : ''}${cs}`;
}

/* ---------- Engine & State ---------- */
const rhythm = new RhythmAudioEngine();

const state = {
  view: 'interval',
  activePresetId: 'tabata',
  pacerAccel: false,
  baseBpm: 136,
  // Workout config
  prepSec: 5,
  workSec: 20,
  restSec: 10,
  rounds: 8,
  stations: ['開合跳', '原地高抬腿', '徒手深蹲', '登山者'],
  // Timer runtime
  phase: 'idle', // idle | prep | work | rest | done
  currentRound: 1,
  phaseDurationSec: 20,
  remainingMs: 20000,
  running: false,
  previewingBeat: false,
  lastTickAt: 0,
  lastAnnouncedSec: -1,
  tickInterval: null,
  // Stopwatch runtime
  sw: {
    running: false,
    startPerf: 0,
    accumMs: 0,
    rafId: null,
    seatCount: 30,
    records: [], // { id, seatNum, label, ms }
    lapCounter: 0,
  },
  // Wake lock & PWA install
  wakeLock: null,
  wakeLockOn: false,
  deferredInstallPrompt: null,
};

/* ---------- Visual Beat LED Callback ---------- */
rhythm.onBeatCallback = (beatIndex) => {
  for (let i = 0; i < 4; i++) {
    const el = $(`led${i}`);
    if (el) el.classList.toggle('lit', i === beatIndex);
  }
  setTimeout(() => {
    const el = $(`led${beatIndex}`);
    if (el) el.classList.remove('lit');
  }, Math.min(180, (60000 / rhythm.bpm) * 0.45));
};

function getStationName(roundNum) {
  if (!state.stations.length) return `第 ${roundNum} 組訓練`;
  return state.stations[(roundNum - 1) % state.stations.length];
}

/* ---------- Render: Presets, Grooves & Stage ---------- */
function renderPresetStrip() {
  const strip = $('presetStrip');
  strip.innerHTML = WORKOUT_PRESETS.map(
    (p) =>
      `<button class="chip${p.id === state.activePresetId ? ' active' : ''}" data-preset="${p.id}" type="button">${p.label}</button>`
  ).join('');

  strip.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });
}

function renderGrooveGrid() {
  const grid = $('grooveGrid');
  grid.innerHTML = GROOVE_STYLES.map((g) => {
    const active = rhythm.style === g.id;
    const sub =
      g.id === 'custom-mp3' && rhythm.customMp3Name
        ? rhythm.customMp3Name
        : g.id === 'traveler-tomorrow' || g.id === 'custom-mp3'
          ? '休息自動壓低音量'
          : `建議 ${g.defaultBpm} BPM`;
    return `
      <button class="groove-btn${active ? ' active' : ''}" data-groove="${g.id}" type="button" title="${esc(g.desc)}">
        <span class="groove-name">${g.name}</span>
        <span class="groove-bpm">${esc(sub)}</span>
      </button>
    `;
  }).join('');

  grid.querySelectorAll('.groove-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.groove;
      if (id === 'custom-mp3') {
        $('customMp3Input').click();
        return;
      }
      const g = GROOVE_STYLES.find((x) => x.id === id);
      rhythm.setStyle(id);
      if (g && !rhythm.isExternalTrackStyle()) {
        setBpmUI(g.defaultBpm);
      }
      renderGrooveGrid();
      showToast(`已切換配樂：${g?.name || id}`);
    });
  });
}

function setBpmUI(bpm) {
  rhythm.setBpm(bpm);
  state.baseBpm = rhythm.bpm;
  $('bpmSlider').value = rhythm.bpm;
  $('bpmValueLabel').textContent = `${rhythm.bpm} BPM`;
  $('stageBpmTag').textContent = `${rhythm.bpm} BPM`;
}

function updateTotalDurationBadge() {
  const totalSec =
    state.prepSec +
    state.rounds * state.workSec +
    Math.max(0, state.rounds - 1) * state.restSec;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  $('totalDurationBadge').textContent = `總長 ${m} 分 ${s < 10 ? '0' : ''}${s} 秒`;
}

function renderStageUI() {
  const card = $('stageCard');
  card.classList.remove('phase-prep', 'phase-work', 'phase-rest', 'phase-done');
  if (state.phase !== 'idle') {
    card.classList.add(`phase-${state.phase}`);
  }

  const phaseLabels = {
    idle: '準備開始',
    prep: '🟡 預備動作',
    work: '🟢 全力運動中！',
    rest: '🔵 調整呼吸休息',
    done: '🏆 訓練完成！',
  };
  $('phasePill').textContent = phaseLabels[state.phase] || '準備開始';
  $('roundBadge').textContent = state.pacerAccel
    ? `第 ${state.currentRound} / ${state.rounds} 趟`
    : `第 ${state.currentRound} / ${state.rounds} 組`;

  const station = getStationName(state.currentRound);
  if (state.phase === 'idle') {
    const preset = WORKOUT_PRESETS.find((p) => p.id === state.activePresetId);
    $('exerciseTitle').textContent = preset ? preset.name : station;
  } else if (state.phase === 'prep') {
    $('exerciseTitle').textContent = `準備：${station}`;
  } else if (state.phase === 'work') {
    $('exerciseTitle').textContent = state.pacerAccel ? `折返衝刺第 ${state.currentRound} 趟` : station;
  } else if (state.phase === 'rest') {
    $('exerciseTitle').textContent = '深呼吸・放鬆一下';
  } else {
    $('exerciseTitle').textContent = '🎉 全班太棒了！';
  }

  $('giantTimer').textContent = formatMMSS(state.remainingMs / 1000);
  $('stageBpmTag').textContent = `${rhythm.bpm} BPM`;

  const totalPhaseMs = Math.max(1000, state.phaseDurationSec * 1000);
  const pct =
    state.phase === 'idle'
      ? 0
      : state.phase === 'done'
        ? 100
        : Math.max(0, Math.min(100, ((totalPhaseMs - state.remainingMs) / totalPhaseMs) * 100));
  $('stageProgressFill').style.width = `${pct}%`;

  // Next up hint
  if (state.phase === 'idle') {
    $('nextUpLine').textContent = `首站動作：${getStationName(1)} · 按下開始音樂即同步起跑！`;
  } else if (state.phase === 'prep') {
    $('nextUpLine').textContent = `馬上開始：${station}（${state.workSec} 秒）`;
  } else if (state.phase === 'work') {
    if (state.currentRound < state.rounds) {
      $('nextUpLine').textContent =
        state.restSec > 0
          ? `下一段：休息 ${state.restSec} 秒 → ${getStationName(state.currentRound + 1)}`
          : `下一段：${getStationName(state.currentRound + 1)}`;
    } else {
      $('nextUpLine').textContent = '最後一組！撐住就完成了！🔥';
    }
  } else if (state.phase === 'rest') {
    $('nextUpLine').textContent = `準備接續：${getStationName(state.currentRound + 1)}（${state.workSec} 秒）`;
  } else {
    $('nextUpLine').textContent = '點擊重置即可再來一輪！';
  }

  $('timerStartBtn').textContent = state.running
    ? '⏸ 暫停訓練'
    : state.phase === 'idle' || state.phase === 'done'
      ? '▶ 開始訓練（音樂同步）'
      : '▶ 繼續訓練';
}

/* ---------- Interval Timer Core ---------- */
function applyPreset(presetId) {
  stopTimerAndMusic();
  const p = WORKOUT_PRESETS.find((x) => x.id === presetId) || WORKOUT_PRESETS[0];
  state.activePresetId = p.id;
  state.prepSec = p.prep;
  state.workSec = p.work;
  state.restSec = p.rest;
  state.rounds = p.rounds;
  state.stations = [...p.stations];
  state.pacerAccel = Boolean(p.pacerAccel);

  $('cfgPrep').value = p.prep;
  $('cfgWork').value = p.work;
  $('cfgRest').value = p.rest;
  $('cfgRounds').value = p.rounds;
  $('cfgStations').value = p.stations.join('\n');

  rhythm.setStyle(p.style);
  setBpmUI(p.bpm);
  resetTimerState();
  renderPresetStrip();
  renderGrooveGrid();
  updateTotalDurationBadge();
  showToast(`已套用「${p.label}」課表（${p.bpm} BPM）`);
}

function readCustomConfigInputs() {
  state.prepSec = Math.max(0, Math.min(60, Number($('cfgPrep').value) || 0));
  state.workSec = Math.max(5, Math.min(600, Number($('cfgWork').value) || 20));
  state.restSec = Math.max(0, Math.min(300, Number($('cfgRest').value) || 0));
  state.rounds = Math.max(1, Math.min(50, Number($('cfgRounds').value) || 1));
  state.stations = $('cfgStations')
    .value.split(/[\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  updateTotalDurationBadge();
  if (state.phase === 'idle') {
    state.phaseDurationSec = state.prepSec > 0 ? state.prepSec : state.workSec;
    state.remainingMs = state.phaseDurationSec * 1000;
    renderStageUI();
  }
}

function resetTimerState() {
  stopTimerAndMusic();
  state.phase = 'idle';
  state.currentRound = 1;
  state.phaseDurationSec = state.workSec;
  state.remainingMs = state.workSec * 1000;
  state.lastAnnouncedSec = -1;
  rhythm.setBpm(state.baseBpm);
  renderStageUI();
}

function stopTimerAndMusic() {
  state.running = false;
  state.previewingBeat = false;
  $('previewBeatBtn').textContent = '🎧 試聽節拍';
  $('previewBeatBtn').classList.remove('active-on');
  if (state.tickInterval) {
    clearInterval(state.tickInterval);
    state.tickInterval = null;
  }
  rhythm.stop();
}

function enterPhase(nextPhase, roundNum) {
  state.phase = nextPhase;
  state.currentRound = roundNum;
  state.lastAnnouncedSec = -1;

  if (nextPhase === 'prep') {
    state.phaseDurationSec = state.prepSec;
    state.remainingMs = state.prepSec * 1000;
    rhythm.start('prep');
    rhythm.speak(`準備！第一組，${getStationName(1)}`);
  } else if (nextPhase === 'work') {
    state.phaseDurationSec = state.workSec;
    state.remainingMs = state.workSec * 1000;
    // PACER auto-accelerate every 3 laps
    if (state.pacerAccel && roundNum > 1 && (roundNum - 1) % 3 === 0) {
      const nextBpm = Math.min(188, rhythm.bpm + 8);
      rhythm.setBpm(nextBpm);
      $('bpmSlider').value = nextBpm;
      $('bpmValueLabel').textContent = `${nextBpm} BPM`;
      rhythm.speak(`加速！第 ${roundNum} 趟`);
      showToast(`🏃 節拍加速至 ${nextBpm} BPM！`);
    } else {
      rhythm.speak(state.pacerAccel ? `第 ${roundNum} 趟，出發！` : `開始！${getStationName(roundNum)}`);
    }
    rhythm.playWhistle(0.38);
    rhythm.start('work');
  } else if (nextPhase === 'rest') {
    state.phaseDurationSec = state.restSec;
    state.remainingMs = state.restSec * 1000;
    rhythm.playWhistle(0.28);
    rhythm.setPhase('rest');
    rhythm.speak(`休息一下，下一站，${getStationName(roundNum + 1)}`);
  } else if (nextPhase === 'done') {
    state.remainingMs = 0;
    stopTimerAndMusic();
    rhythm.playCompleteFanfare();
    rhythm.speak('訓練完成，大家太棒了！');
    showToast('🎉 間歇訓練完成！');
  }
  renderStageUI();
}

function advanceToNextPhase() {
  if (state.phase === 'prep') {
    enterPhase('work', 1);
  } else if (state.phase === 'work') {
    if (state.currentRound >= state.rounds) {
      enterPhase('done', state.currentRound);
    } else if (state.restSec > 0) {
      enterPhase('rest', state.currentRound);
    } else {
      enterPhase('work', state.currentRound + 1);
    }
  } else if (state.phase === 'rest') {
    enterPhase('work', state.currentRound + 1);
  }
}

function startOrPauseTimer() {
  // Stop preview if active
  if (state.previewingBeat) {
    state.previewingBeat = false;
    $('previewBeatBtn').textContent = '🎧 試聽節拍';
    $('previewBeatBtn').classList.remove('active-on');
  }

  if (state.running) {
    state.running = false;
    if (state.tickInterval) {
      clearInterval(state.tickInterval);
      state.tickInterval = null;
    }
    rhythm.stop();
    renderStageUI();
    return;
  }

  rhythm.ensureContext();
  if (state.phase === 'idle' || state.phase === 'done') {
    readCustomConfigInputs();
    rhythm.setBpm(state.baseBpm);
    if (state.prepSec > 0) {
      enterPhase('prep', 1);
    } else {
      enterPhase('work', 1);
    }
  } else {
    rhythm.start(state.phase);
  }

  state.running = true;
  state.lastTickAt = Date.now();
  renderStageUI();

  state.tickInterval = setInterval(() => {
    if (!state.running) return;
    const now = Date.now();
    const delta = now - state.lastTickAt;
    state.lastTickAt = now;
    state.remainingMs = Math.max(0, state.remainingMs - delta);

    const ceilSec = Math.ceil(state.remainingMs / 1000);
    if (ceilSec >= 1 && ceilSec <= 3 && ceilSec !== state.lastAnnouncedSec) {
      state.lastAnnouncedSec = ceilSec;
      rhythm.playCountdownPip(false);
      rhythm.speak(String(ceilSec));
    }

    if (state.remainingMs <= 0) {
      advanceToNextPhase();
      state.lastTickAt = Date.now();
    } else {
      renderStageUI();
    }
  }, 100);
}

/* ---------- Multi-Lane Finish-Line Stopwatch ---------- */
function getCurrentStopwatchMs() {
  if (!state.sw.running) return state.sw.accumMs;
  return state.sw.accumMs + (performance.now() - state.sw.startPerf);
}

function updateStopwatchLoop() {
  $('swDigits').textContent = formatStopwatch(getCurrentStopwatchMs());
  if (state.sw.running) {
    state.sw.rafId = requestAnimationFrame(updateStopwatchLoop);
  }
}

function startOrPauseStopwatch() {
  const sw = state.sw;
  if (sw.running) {
    sw.accumMs = getCurrentStopwatchMs();
    sw.running = false;
    if (sw.rafId) cancelAnimationFrame(sw.rafId);
    $('swStartBtn').textContent = '▶ 繼續計時';
  } else {
    if (sw.accumMs === 0) {
      rhythm.playStartingGun();
    }
    sw.startPerf = performance.now();
    sw.running = true;
    $('swStartBtn').textContent = '⏸ 暫停計時';
    updateStopwatchLoop();
  }
}

function resetStopwatch() {
  const sw = state.sw;
  sw.running = false;
  sw.accumMs = 0;
  if (sw.rafId) cancelAnimationFrame(sw.rafId);
  $('swDigits').textContent = '00:00.00';
  $('swStartBtn').textContent = '🔫 鳴槍起跑';
}

function recordSeatFinish(seatNum) {
  const ms = getCurrentStopwatchMs();
  if (ms <= 0) {
    showToast('請先按「🔫 鳴槍起跑」再點擊座號！');
    return;
  }
  const existing = state.sw.records.find((r) => r.seatNum === seatNum);
  if (existing) {
    showToast(`${seatNum} 號已記錄過（${formatStopwatch(existing.ms)}），如需重測可從下方表格刪除`);
    return;
  }
  rhythm.playCountdownPip(false);
  state.sw.records.push({
    id: `rec-${Date.now()}-${seatNum}`,
    seatNum,
    label: `${seatNum} 號`,
    ms,
  });
  state.sw.records.sort((a, b) => a.ms - b.ms);
  renderSeatGrid();
  renderStopwatchResults();
  showToast(`✓ 已記錄 ${seatNum} 號：${formatStopwatch(ms)}`);
}

function recordQuickLap() {
  const ms = getCurrentStopwatchMs();
  if (ms <= 0) {
    showToast('請先按「🔫 鳴槍起跑」再記錄！');
    return;
  }
  rhythm.playCountdownPip(false);
  state.sw.lapCounter += 1;
  state.sw.records.push({
    id: `lap-${Date.now()}-${state.sw.lapCounter}`,
    seatNum: null,
    label: `衝線 #${state.sw.lapCounter}`,
    ms,
  });
  state.sw.records.sort((a, b) => a.ms - b.ms);
  renderStopwatchResults();
  showToast(`✓ 已記錄衝線 #${state.sw.lapCounter}：${formatStopwatch(ms)}`);
}

function renderSeatGrid() {
  const grid = $('seatGrid');
  const finishedMap = new Map(
    state.sw.records.filter((r) => r.seatNum !== null).map((r) => [r.seatNum, r])
  );
  const buttons = [];
  for (let i = 1; i <= state.sw.seatCount; i++) {
    const rec = finishedMap.get(i);
    buttons.push(`
      <button class="seat-btn${rec ? ' finished' : ''}" data-seat="${i}" type="button">
        <span class="seat-num">${i} 號</span>
        <span class="seat-time">${rec ? formatStopwatch(rec.ms) : '點擊記秒'}</span>
      </button>
    `);
  }
  grid.innerHTML = buttons.join('');
  grid.querySelectorAll('.seat-btn').forEach((btn) => {
    btn.addEventListener('click', () => recordSeatFinish(Number(btn.dataset.seat)));
  });
}

function renderStopwatchResults() {
  const tbody = $('swResultsBody');
  const recs = state.sw.records;
  $('swRecordCount').textContent = recs.length;
  if (!recs.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:20px;">鳴槍起跑後，小朋友衝線時直接點上方座號按鈕即可記錄！</td></tr>`;
    return;
  }
  const firstMs = recs[0].ms;
  const medals = ['🥇', '🥈', '🥉'];
  tbody.innerHTML = recs
    .map((r, i) => {
      const diffSec = ((r.ms - firstMs) / 1000).toFixed(2);
      return `
        <tr>
          <td>${medals[i] || `第 ${i + 1} 名`}</td>
          <td>
            <input class="input" data-edit-label="${esc(r.id)}" value="${esc(r.label)}" style="padding:4px 8px;width:118px;font-size:13px;">
          </td>
          <td style="font-weight:700;color:var(--gold);">${formatStopwatch(r.ms)}</td>
          <td style="color:var(--muted);">${i === 0 ? '—' : `+${diffSec} 秒`}</td>
          <td><button class="btn danger" data-del-rec="${esc(r.id)}" type="button" style="padding:4px 8px;font-size:12px;">刪除</button></td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('[data-edit-label]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const rec = state.sw.records.find((x) => x.id === inp.dataset.editLabel);
      if (rec) rec.label = inp.value.trim() || rec.label;
    });
  });

  tbody.querySelectorAll('[data-del-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sw.records = state.sw.records.filter((x) => x.id !== btn.dataset.delRec);
      renderSeatGrid();
      renderStopwatchResults();
    });
  });
}

function exportStopwatchCsv() {
  if (!state.sw.records.length) {
    showToast('目前還沒有任何衝線紀錄可以匯出');
    return;
  }
  const classTitle = ($('swClassName').value.trim() || '體育課測驗').replace(/,/g, ' ');
  const firstMs = state.sw.records[0].ms;
  const rows = [
    ['名次', '班級測驗', '座號/選手', '完賽時間', '總秒數', '與第一名差距(秒)'],
    ...state.sw.records.map((r, i) => [
      i + 1,
      classTitle,
      r.label.replace(/,/g, ' '),
      formatStopwatch(r.ms),
      (r.ms / 1000).toFixed(2),
      ((r.ms - firstMs) / 1000).toFixed(2),
    ]),
  ];
  // UTF-8 BOM ensures Excel opens Traditional Chinese cleanly
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${classTitle}-成績單-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('📥 已匯出 Excel (CSV) 成績單！');
}

/* ---------- Wake Lock ---------- */
async function toggleWakeLock() {
  const btn = $('wakeLockBtn');
  if (!('wakeLock' in navigator)) {
    showToast('此瀏覽器不支援螢幕防休眠');
    return;
  }
  if (state.wakeLockOn) {
    state.wakeLockOn = false;
    await state.wakeLock?.release().catch(() => {});
    state.wakeLock = null;
    btn.classList.remove('active-on');
    btn.textContent = '☀️ 防休眠';
    showToast('已關閉螢幕恆亮');
  } else {
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLockOn = true;
      btn.classList.add('active-on');
      btn.textContent = '☀️ 恆亮中';
      showToast('已開啟螢幕恆亮，操場播放不怕黑屏 ✓');
    } catch {
      showToast('無法開啟防休眠');
    }
  }
}

/* ---------- Bind Events ---------- */
function bindEvents() {
  // Primary tabs
  document.querySelectorAll('.main-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      document.querySelectorAll('.view-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `view-${state.view}`);
      });
      document.querySelectorAll('.main-tab').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      if (state.view !== 'interval') {
        document.body.classList.remove('timer-fullscreen');
      }
    });
  });

  $('whistleBtn').addEventListener('click', () => rhythm.playWhistle(0.42));
  $('wakeLockBtn').addEventListener('click', toggleWakeLock);

  // Interval stage buttons
  $('timerStartBtn').addEventListener('click', startOrPauseTimer);
  $('timerSkipBtn').addEventListener('click', () => {
    if (state.phase === 'idle' || state.phase === 'done') return;
    advanceToNextPhase();
    state.lastTickAt = Date.now();
  });
  $('timerResetBtn').addEventListener('click', () => {
    resetTimerState();
    showToast('已重置計時器');
  });
  $('timerFullBtn').addEventListener('click', () => {
    const on = document.body.classList.toggle('timer-fullscreen');
    $('timerFullBtn').textContent = on ? '✕ 退出放大' : '🖥️ 放大螢幕';
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  });

  // Rhythm Music Console
  $('previewBeatBtn').addEventListener('click', () => {
    if (state.running) {
      showToast('訓練計時中，音樂已經同步播放中！');
      return;
    }
    state.previewingBeat = !state.previewingBeat;
    const btn = $('previewBeatBtn');
    if (state.previewingBeat) {
      rhythm.start('work');
      btn.textContent = '⏹ 停止試聽';
      btn.classList.add('active-on');
      showToast(`🎧 正在試聽 ${rhythm.bpm} BPM 訓練節拍（可即時拖動 BPM 拉桿）`);
    } else {
      rhythm.stop();
      btn.textContent = '🎧 試聽節拍';
      btn.classList.remove('active-on');
    }
  });

  $('customMp3Input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    rhythm.setCustomMp3(file);
    renderGrooveGrid();
    showToast(`📁 已載入本機配樂：${file.name}`);
  });

  $('bpmSlider').addEventListener('input', (e) => setBpmUI(Number(e.target.value)));
  $('bpmMinusBtn').addEventListener('click', () => setBpmUI(rhythm.bpm - 5));
  $('bpmPlusBtn').addEventListener('click', () => setBpmUI(rhythm.bpm + 5));

  $('volSlider').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    rhythm.setVolume(pct / 100);
    $('volValueLabel').textContent = `${pct}%`;
  });

  $('toggleMusicBtn').addEventListener('click', () => {
    rhythm.musicEnabled = !rhythm.musicEnabled;
    const btn = $('toggleMusicBtn');
    btn.classList.toggle('active-on', rhythm.musicEnabled);
    btn.textContent = rhythm.musicEnabled ? '🎵 節拍音樂：開' : '🎵 節拍音樂：關';
    rhythm._syncExternalTrackPlayback();
  });

  $('toggleVoiceBtn').addEventListener('click', () => {
    rhythm.voiceEnabled = !rhythm.voiceEnabled;
    const btn = $('toggleVoiceBtn');
    btn.classList.toggle('active-on', rhythm.voiceEnabled);
    btn.textContent = rhythm.voiceEnabled ? '🗣️ 中文語音：開' : '🗣️ 中文語音：關';
  });

  $('toggleTrackClickBtn').addEventListener('click', () => {
    rhythm.overlayMetronomeOnTrack = !rhythm.overlayMetronomeOnTrack;
    const btn = $('toggleTrackClickBtn');
    btn.classList.toggle('active-on', rhythm.overlayMetronomeOnTrack);
    btn.textContent = rhythm.overlayMetronomeOnTrack ? '🥁 配樂加節拍點：開' : '🥁 配樂加節拍點：關';
  });

  // Workout config inputs
  ['cfgPrep', 'cfgWork', 'cfgRest', 'cfgRounds', 'cfgStations'].forEach((id) => {
    $(id).addEventListener('change', readCustomConfigInputs);
  });

  // Stopwatch controls
  $('swStartBtn').addEventListener('click', startOrPauseStopwatch);
  $('swQuickLapBtn').addEventListener('click', recordQuickLap);
  $('swResetBtn').addEventListener('click', () => {
    resetStopwatch();
    showToast('碼表時間已歸零');
  });
  $('swClearRecordsBtn').addEventListener('click', () => {
    state.sw.records = [];
    state.sw.lapCounter = 0;
    renderSeatGrid();
    renderStopwatchResults();
    showToast('已清空成績單');
  });
  $('swSeatCount').addEventListener('change', (e) => {
    state.sw.seatCount = Math.max(5, Math.min(45, Number(e.target.value) || 30));
    e.target.value = state.sw.seatCount;
    renderSeatGrid();
  });
  $('swExportCsvBtn').addEventListener('click', exportStopwatchCsv);

  // PWA Install
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('pwaInstallBtn').style.display = 'inline-flex';
  });
  $('pwaInstallBtn').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('pwaInstallBtn').style.display = 'none';
  });
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function init() {
  bindEvents();
  registerSW();
  applyPreset('tabata');
  renderSeatGrid();
  renderStopwatchResults();
}

init();

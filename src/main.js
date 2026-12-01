import { TEAMS } from './physics/Constants.js';
import { PhysicsWorld } from './physics/PhysicsWorld.js';
import { CameraController } from './render/CameraController.js';
import { CurlingRenderer } from './render/CurlingRenderer.js';
import { TouchControls } from './input/TouchControls.js';
import { RoomClient } from './network/RoomClient.js';
import { SoundEngine } from './audio/SoundEngine.js';
import { GameManager, GAME_PHASES, ROLES } from './game/GameManager.js';

// Initialize Core Modules
const canvas = document.getElementById('curling-canvas');
const physics = new PhysicsWorld();
const camera = new CameraController();
const renderer = new CurlingRenderer(canvas, camera);
const sound = new SoundEngine();

// UI Element References
const ui = {
  // Slim 1-Row Top HUD
  teamCardCyan: document.getElementById('team-card-cyan'),
  teamCardMagenta: document.getElementById('team-card-magenta'),
  teamNameCyan: document.getElementById('team-name-cyan'),
  teamNameMagenta: document.getElementById('team-name-magenta'),
  hammerCyan: document.getElementById('hammer-cyan'),
  hammerMagenta: document.getElementById('hammer-magenta'),
  scoreCyan: document.getElementById('score-cyan'),
  scoreMagenta: document.getElementById('score-magenta'),
  stonesDotsCyan: document.getElementById('stones-dots-cyan'),
  stonesDotsMagenta: document.getElementById('stones-dots-magenta'),
  endBadge: document.getElementById('end-badge'),
  btnPause: document.getElementById('btn-pause'),

  // Minimal Bottom Control Panels
  panelThrowerAim: document.getElementById('panel-thrower-aim'),
  panelThrowerCalls: document.getElementById('panel-thrower-calls'),
  panelSweeperHud: document.getElementById('panel-sweeper-hud'),
  sweeperMultiCalls: document.getElementById('sweeper-multi-calls'),
  panelAiSpectator: document.getElementById('panel-ai-spectator'),

  // AI Spectator Panel Elements
  aiStatusText: document.getElementById('ai-status-text'),
  uiAiSweepPct: document.getElementById('ui-ai-sweep-pct'),
  uiAiSweepFill: document.getElementById('ui-ai-sweep-fill'),

  // Thrower Compact Controls
  powerFill: document.getElementById('power-fill'),
  btnSpinCCW: document.getElementById('btn-spin-ccw'),
  btnSpinCW: document.getElementById('btn-spin-cw'),
  btnQuickThrow: document.getElementById('btn-quick-throw'),

  // Sweeper Slim Bar
  uiSweepPct: document.getElementById('ui-sweep-pct'),
  uiSweepFill: document.getElementById('ui-sweep-fill'),

  // Call Vignette & Toast
  callVignette: document.getElementById('call-vignette'),
  callToast: document.getElementById('call-toast'),
  callToastTitle: document.getElementById('call-toast-title'),
  callToastSub: document.getElementById('call-toast-sub'),

  // Pause Menu Overlay
  pauseModal: document.getElementById('pause-modal'),
  btnToggleSound: document.getElementById('btn-toggle-sound'),
  btnPauseResume: document.getElementById('btn-pause-resume'),
  btnPauseRestart: document.getElementById('btn-pause-restart'),
  btnPauseSetup: document.getElementById('btn-pause-setup'),
  btnPauseExit: document.getElementById('btn-pause-exit'),

  // Match Setup / Lobby Modal
  roomModal: document.getElementById('room-modal'),
  btnCloseModal: document.getElementById('btn-close-modal'),
  modeBtnAi: document.getElementById('mode-btn-ai'),
  modeBtnPvp: document.getElementById('mode-btn-pvp'),
  setupAiSection: document.getElementById('setup-ai-section'),
  setupPvpSection: document.getElementById('setup-pvp-section'),
  diffBtns: document.querySelectorAll('.diff-btn'),
  stonesBtns: document.querySelectorAll('.stones-btn'),
  endsBtns: document.querySelectorAll('.ends-btn'),
  inputNickname: document.getElementById('input-nickname'),
  inputRoomCode: document.getElementById('input-room-code'),
  countBtns: document.querySelectorAll('.count-btn'),
  btnRandomRoom: document.getElementById('btn-random-room'),
  btnRefreshRooms: document.getElementById('btn-refresh-rooms'),
  activeRoomsList: document.getElementById('active-rooms-list'),
  setupRotationSummary: document.getElementById('setup-rotation-summary'),
  btnApplyRoom: document.getElementById('btn-apply-room'),

  // End Summary Modal
  endModal: document.getElementById('end-modal'),
  endModalTitle: document.getElementById('end-modal-title'),
  endModalDesc: document.getElementById('end-modal-desc'),
  endModalHammer: document.getElementById('end-modal-hammer'),
  autoAdvanceFill: document.getElementById('auto-advance-fill'),
  btnNextEnd: document.getElementById('btn-next-end'),

  // Final Match Over Modal
  matchOverModal: document.getElementById('match-over-modal'),
  matchResultTitle: document.getElementById('match-result-title'),
  finalScoreCyan: document.getElementById('final-score-cyan'),
  finalScoreMagenta: document.getElementById('final-score-magenta'),
  finalLabelMagenta: document.getElementById('final-label-magenta'),
  endHistoryRow: document.getElementById('end-history-row'),
  statAccCyan: document.getElementById('stat-acc-cyan'),
  statAccMagenta: document.getElementById('stat-acc-magenta'),
  statTakeoutCyan: document.getElementById('stat-takeout-cyan'),
  statTakeoutMagenta: document.getElementById('stat-takeout-magenta'),
  btnRematch: document.getElementById('btn-rematch')
};

let aimPreview = null;

// Unlock Web Audio on first user gesture
window.addEventListener(
  'pointerdown',
  () => {
    sound.init();
  },
  { once: true }
);

// Setup Multiplayer Room Client
const roomClient = new RoomClient({
  onRoomState: msg => {
    if (msg.rules && !game.vsAI && game.shotsThrownInEnd === 0 && game.currentEnd === 1) {
      const r = msg.rules;
      if (
        r.maxPlayers !== game.totalPlayers ||
        r.stonesPerTeam !== game.stonesPerTeam ||
        r.maxEnds !== game.maxEnds
      ) {
        game.startNewMatch(
          r.maxPlayers,
          ui.inputNickname.value.trim() || 'PLAYER',
          r.maxEnds,
          r.stonesPerTeam
        );
      }
    }
    if (msg.players) {
      game.syncRoomRoster(msg.players, roomClient.clientId);
    }
  },
  onRemoteThrow: msg => {
    game.handleThrow(msg.params, true);
  },
  onRemoteSweep: msg => {
    game.handleSweep({ intensity: msg.intensity, bias: msg.bias }, true);
  },
  onCallSignal: msg => {
    game.triggerCallSignal(msg.callType, true);
  },
  onPhysicsSnapshot: snapshot => {
    physics.applySnapshot(snapshot);
  }
});

// Setup Game Manager
const game = new GameManager(physics, camera, renderer, roomClient, sound, {
  onStateUpdate: state => updateHUDFromGameState(state),
  onCallSignal: sig => renderCallSignalOverlay(sig),
  onAIMoveAim: liveParams => {
    camera.aimAngleDeg = liveParams.angleDeg;
    camera.pullBackRatio = liveParams.pullBackRatio || 0;
    updateAimUI(liveParams);
  }
});

// Setup Touch & Pointer Gesture Controls
const touchControls = new TouchControls(canvas, {
  onAimChanged: params => {
    if (game.isPaused || !game.isLocalClientsThrow()) return;
    camera.aimAngleDeg = params.angleDeg;
    camera.pullBackRatio = params.isDragging ? params.pullBackRatio : 0;
    updateAimUI(params);
  },
  onThrowRelease: params => {
    if (game.isPaused || !game.isLocalClientsThrow()) return;
    game.handleThrow(params, false);
  },
  onSweepInput: sweepData => {
    if (game.isPaused) return;
    if (!game.isLocalTeamsTurn() && !game.defensiveSweepUnlocked) return;
    game.handleSweep(sweepData, false);
  }
});

function updateAimUI(params) {
  physics.syncAimingStone({
    angleDeg: params.angleDeg,
    spinDir: params.spinDir,
    pullBackRatio: params.isDragging ? params.pullBackRatio : 0
  });

  const isCW = params.spinDir >= 0;
  ui.btnSpinCW.classList.toggle('active', isCW);
  ui.btnSpinCCW.classList.toggle('active', !isCW);

  const pct = Math.round(params.powerRatio * 100);
  let weightLabel = 'DRAW';
  if (pct < 45) weightLabel = 'GUARD';
  else if (pct > 74) weightLabel = 'TAKEOUT';
  ui.powerFill.style.width = `${pct}%`;

  const teamColor = game.currentTeamId === 0 ? TEAMS.CYAN.color : TEAMS.MAGENTA.color;
  const pts = physics.predictTrajectory(params);
  aimPreview = {
    points: pts,
    color: teamColor,
    angleDeg: params.angleDeg,
    spinDir: params.spinDir,
    powerRatio: params.powerRatio,
    pullBackRatio: params.pullBackRatio || 0,
    isDragging: params.isDragging,
    weightLabel,
    pct
  };
}

function updateHUDFromGameState(state) {
  ui.teamCardCyan.classList.toggle('active-turn', state.currentTeamId === 0);
  ui.teamCardMagenta.classList.toggle('active-turn', state.currentTeamId === 1);

  ui.hammerCyan.classList.toggle('hidden', state.hammerTeamId !== 0);
  ui.hammerMagenta.classList.toggle('hidden', state.hammerTeamId !== 1);

  if (state.vsAI) {
    if (ui.teamNameCyan) ui.teamNameCyan.textContent = 'CYAN (나)';
    ui.teamNameMagenta.textContent = 'AI';
  } else if (state.isMultiplayerConnected) {
    if (ui.teamNameCyan) ui.teamNameCyan.textContent = state.localTeamId === 0 ? 'CYAN (나)' : 'CYAN';
    ui.teamNameMagenta.textContent = state.localTeamId === 1 ? 'MAGENTA (나)' : 'MAGENTA';
  } else {
    if (ui.teamNameCyan) ui.teamNameCyan.textContent = 'CYAN';
    ui.teamNameMagenta.textContent = 'MAGENTA';
  }
  ui.scoreCyan.textContent = state.teamScores[0];
  ui.scoreMagenta.textContent = state.teamScores[1];

  // Remaining stones pips per team
  const firstTeam = state.leadTeamId;
  const firstTeamThrown = Math.ceil(state.shotsThrownInEnd / 2);
  const secondTeamThrown = Math.floor(state.shotsThrownInEnd / 2);
  const cyanThrown = firstTeam === 0 ? firstTeamThrown : secondTeamThrown;
  const magThrown = firstTeam === 1 ? firstTeamThrown : secondTeamThrown;
  const perTeamStones = state.stonesPerEnd / 2;

  ui.stonesDotsCyan.textContent =
    '●'.repeat(Math.max(0, perTeamStones - cyanThrown)) +
    '○'.repeat(Math.min(perTeamStones, cyanThrown));
  ui.stonesDotsMagenta.textContent =
    '●'.repeat(Math.max(0, perTeamStones - magThrown)) +
    '○'.repeat(Math.min(perTeamStones, magThrown));

  ui.endBadge.textContent = state.isExtraEnd
    ? 'EXTRA END'
    : `END ${state.currentEnd}/${state.maxEnds}`;
  ui.endBadge.classList.toggle('extra-end-badge', Boolean(state.isExtraEnd));

  // Hide End/Match modals during normal gameplay phases
  if (state.phase !== GAME_PHASES.END_SUMMARY) {
    ui.endModal.classList.add('hidden');
  }
  if (state.phase !== GAME_PHASES.MATCH_OVER) {
    ui.matchOverModal.classList.add('hidden');
  }

  // Show Call buttons ONLY in 2v2+ multi-player matches (hidden in 1v1 & Solo AI to maximize ice view)
  const isTeamMulti = state.totalPlayers > 2 && !state.vsAI;
  ui.sweeperMultiCalls.classList.toggle('hidden', !isTeamMulti);

  // Switch bottom control panels & touch mode according to phase, team turn, and AI turn
  if (!state.isLocalTeamsTurn && (state.phase === GAME_PHASES.AIMING || state.phase === GAME_PHASES.SLIDING)) {
    ui.panelThrowerAim.classList.add('hidden');
    ui.panelThrowerCalls.classList.add('hidden');
    ui.panelSweeperHud.classList.add('hidden');
    ui.panelAiSpectator.classList.remove('hidden');

    if (state.phase === GAME_PHASES.SLIDING && state.defensiveSweepUnlocked) {
      touchControls.setMode('SWEEPER');
      ui.aiStatusText.textContent = '🔥 티 라인 통과! 문질러서 밀어내세요 (PUSH OUT)';
    } else {
      touchControls.setMode('NONE');
      if (state.isAITurn) {
        ui.aiStatusText.textContent =
          state.phase === GAME_PHASES.AIMING
            ? '🤖 AI 조준 중...'
            : '🤖 AI 투구 및 스위핑 중...';
      } else {
        const oppLabel = state.currentTeamId === 0 ? 'CYAN' : 'MAGENTA';
        ui.aiStatusText.textContent =
          state.phase === GAME_PHASES.AIMING
            ? `⏳ 상대 팀(${oppLabel}) 투구 조준 대기 중...`
            : `👀 상대 팀(${oppLabel}) 스톤 활주 중...`;
      }
    }
    return;
  }

  ui.panelAiSpectator.classList.add('hidden');

  if (state.phase === GAME_PHASES.AIMING) {
    if (state.activeViewRole === ROLES.SWEEPER) {
      ui.panelThrowerAim.classList.add('hidden');
      ui.panelThrowerCalls.classList.add('hidden');
      ui.panelSweeperHud.classList.remove('hidden');
      touchControls.setMode('SWEEPER');
    } else {
      ui.panelThrowerAim.classList.remove('hidden');
      ui.panelThrowerCalls.classList.add('hidden');
      ui.panelSweeperHud.classList.add('hidden');
      touchControls.setMode('THROWER');
      updateAimUI(touchControls.getThrowParams());
    }
  } else if (state.phase === GAME_PHASES.SLIDING) {
    if (state.activeViewRole === ROLES.SWEEPER || !isTeamMulti) {
      ui.panelThrowerAim.classList.add('hidden');
      ui.panelThrowerCalls.classList.add('hidden');
      ui.panelSweeperHud.classList.remove('hidden');
      touchControls.setMode('SWEEPER');
    } else {
      ui.panelThrowerAim.classList.add('hidden');
      ui.panelThrowerCalls.classList.remove('hidden');
      ui.panelSweeperHud.classList.add('hidden');
      touchControls.setMode('NONE');
    }
  } else if (state.phase === GAME_PHASES.END_SUMMARY) {
    touchControls.setMode('NONE');
    ui.endModal.classList.remove('hidden');
    ui.endModalTitle.textContent = `END ${state.currentEnd} 종료`;

    ui.autoAdvanceFill.style.animation = 'none';
    void ui.autoAdvanceFill.offsetWidth;
    ui.autoAdvanceFill.style.animation = 'shrinkBar 2.2s linear forwards';

    if (state.houseScore.leadingTeamId === null || state.houseScore.points === 0) {
      ui.endModalDesc.textContent = '블랭크 엔드 (0 : 0)';
    } else {
      const winnerName =
        state.houseScore.leadingTeamId === 0
          ? 'CYAN'
          : state.vsAI
            ? 'AI'
            : 'MAGENTA';
      ui.endModalDesc.textContent = `${winnerName} +${state.houseScore.points}점!`;
    }

    const hammerHolder =
      state.hammerTeamId === 0 ? 'CYAN' : state.vsAI ? 'AI' : 'MAGENTA';
    ui.endModalHammer.textContent = state.willEnterExtraEnd
      ? `⚡ 동점! 연장전(EXTRA END) · 해머: ${hammerHolder}`
      : state.currentEnd >= state.maxEnds
        ? '🏁 최종 결과 집계 중...'
        : `🔨 다음 엔드 해머: ${hammerHolder}`;
  } else if (state.phase === GAME_PHASES.MATCH_OVER) {
    touchControls.setMode('NONE');
    ui.endModal.classList.add('hidden');
    ui.matchOverModal.classList.remove('hidden');

    const cScore = state.teamScores[0];
    const mScore = state.teamScores[1];
    ui.finalScoreCyan.textContent = cScore;
    ui.finalScoreMagenta.textContent = mScore;
    ui.finalLabelMagenta.textContent = state.vsAI ? 'AI' : 'MAGENTA';

    if (cScore > mScore) {
      ui.matchResultTitle.textContent = '🏆 승리!';
      ui.matchResultTitle.style.color = '#00ff88';
    } else if (cScore < mScore) {
      ui.matchResultTitle.textContent = '💀 패배';
      ui.matchResultTitle.style.color = '#ff2a85';
    } else {
      ui.matchResultTitle.textContent = '🤝 무승부';
      ui.matchResultTitle.style.color = '#00f3ff';
    }

    ui.endHistoryRow.innerHTML = '';
    for (const h of state.endHistory) {
      const chip = document.createElement('div');
      chip.className = 'end-history-chip';
      chip.textContent = `${h.end}E: ${h.cyan}-${h.magenta}`;
      ui.endHistoryRow.appendChild(chip);
    }

    ui.statAccCyan.textContent = `${state.matchStats.accuracy[0]}%`;
    ui.statAccMagenta.textContent = `${state.matchStats.accuracy[1]}%`;
    ui.statTakeoutCyan.textContent = `${state.matchStats.takeouts[0]}회`;
    ui.statTakeoutMagenta.textContent = `${state.matchStats.takeouts[1]}회`;
  }
}

function renderCallSignalOverlay(sig) {
  ui.callVignette.className = 'call-vignette';
  if (!sig) {
    ui.callToast.classList.add('hidden');
    return;
  }
  ui.callVignette.classList.add(sig.vignetteClass);
  ui.callToast.classList.remove('hidden');
  ui.callToast.style.borderColor = sig.color;
  ui.callToastTitle.textContent = sig.label;
  ui.callToastTitle.style.color = sig.color;
  ui.callToastSub.textContent = sig.subtext;
}

// ==========================================
// Pause Menu & ESC Key System
// ==========================================
function openPauseMenu() {
  if (!ui.roomModal.classList.contains('hidden')) return; // Don't open pause over lobby setup
  game.setPaused(true);
  ui.pauseModal.classList.remove('hidden');
}

function closePauseMenu() {
  game.setPaused(false);
  ui.pauseModal.classList.add('hidden');
}

function togglePauseMenu() {
  if (!ui.roomModal.classList.contains('hidden')) return;
  if (game.isPaused) {
    closePauseMenu();
  } else {
    openPauseMenu();
  }
}

ui.btnPause.addEventListener('click', togglePauseMenu);

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!ui.roomModal.classList.contains('hidden')) {
      ui.roomModal.classList.add('hidden');
      game.setPaused(false);
    } else {
      togglePauseMenu();
    }
  }
});

ui.btnPauseResume.addEventListener('click', () => {
  closePauseMenu();
});

ui.btnPauseRestart.addEventListener('click', () => {
  closePauseMenu();
  game.startNewMatch(
    game.totalPlayers,
    ui.inputNickname.value.trim() || 'NEO_SKIP',
    game.maxEnds,
    game.stonesPerTeam
  );
});

ui.btnPauseSetup.addEventListener('click', () => {
  ui.pauseModal.classList.add('hidden');
  game.setPaused(true);
  pendingMode = game.vsAI ? 'AI' : 'PVP';
  pendingPlayerCount = game.totalPlayers;
  pendingDiff = game.aiDifficulty;
  pendingStones = game.stonesPerTeam;
  pendingEnds = game.maxEnds;
  syncSetupModalUI();
  ui.roomModal.classList.remove('hidden');
});

ui.btnPauseExit.addEventListener('click', () => {
  ui.pauseModal.classList.add('hidden');
  roomClient.disconnect();
  game.setPaused(true);
  game.setVsAI(true);
  game.startNewMatch(2, ui.inputNickname.value.trim() || 'NEO_SKIP', 4, 4);
  pendingMode = 'AI';
  pendingPlayerCount = 2;
  pendingDiff = 'PRO';
  pendingStones = 4;
  pendingEnds = 4;
  syncSetupModalUI();
  ui.roomModal.classList.remove('hidden');
});

ui.btnToggleSound.addEventListener('click', () => {
  const isMuted = sound.toggleMute();
  ui.btnToggleSound.textContent = isMuted ? '🔇 효과음 꺼짐' : '🔊 효과음 켜짐';
});

// ==========================================
// Hold-to-Inspect House Overview (Team Pill Press & Hold)
// ==========================================
let housePeekActive = false;

function startHousePeek(e) {
  if (e) e.preventDefault();
  if (housePeekActive) return;
  housePeekActive = true;
  ui.teamCardCyan.classList.add('peeking');
  ui.teamCardMagenta.classList.add('peeking');
  game.setHousePeek(true);
}

function endHousePeek() {
  if (!housePeekActive) return;
  housePeekActive = false;
  ui.teamCardCyan.classList.remove('peeking');
  ui.teamCardMagenta.classList.remove('peeking');
  game.setHousePeek(false);
}

ui.teamCardCyan.addEventListener('pointerdown', startHousePeek);
ui.teamCardMagenta.addEventListener('pointerdown', startHousePeek);
window.addEventListener('pointerup', endHousePeek);
window.addEventListener('pointercancel', endHousePeek);
window.addEventListener('blur', endHousePeek);

// ==========================================
// Thrower & Call Controls
// ==========================================
ui.btnSpinCCW.addEventListener('click', () => {
  if (game.isPaused || !game.isLocalClientsThrow()) return;
  touchControls.setSpinDirection(-1);
});

ui.btnSpinCW.addEventListener('click', () => {
  if (game.isPaused || !game.isLocalClientsThrow()) return;
  touchControls.setSpinDirection(1);
});

ui.btnQuickThrow.addEventListener('click', () => {
  if (game.isPaused || !game.isLocalClientsThrow()) return;
  game.handleThrow(touchControls.getThrowParams(), false);
});

document.querySelectorAll('.call-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (game.isPaused) return;
    game.triggerCallSignal(btn.dataset.call, false);
  });
});

ui.btnNextEnd.addEventListener('click', () => {
  ui.endModal.classList.add('hidden');
  game.advanceFromEndSummary();
});

ui.btnRematch.addEventListener('click', () => {
  ui.matchOverModal.classList.add('hidden');
  game.startNewMatch(
    game.totalPlayers,
    ui.inputNickname.value.trim() || 'NEO_SKIP',
    game.maxEnds,
    game.stonesPerTeam
  );
});

// ==========================================
// Match Setup / Lobby Modal
// ==========================================
let pendingMode = 'AI';
let pendingPlayerCount = 2;
let pendingDiff = 'PRO';
let pendingStones = 4;
let pendingEnds = 4;

function syncSetupModalUI() {
  ui.modeBtnAi.classList.toggle('active', pendingMode === 'AI');
  ui.modeBtnPvp.classList.toggle('active', pendingMode === 'PVP');
  ui.setupAiSection.classList.toggle('hidden', pendingMode !== 'AI');
  ui.setupPvpSection.classList.toggle('hidden', pendingMode !== 'PVP');

  ui.diffBtns.forEach(b => b.classList.toggle('active', b.dataset.diff === pendingDiff));
  ui.countBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.count) === pendingPlayerCount));
  ui.stonesBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.stones) === pendingStones));
  ui.endsBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.ends) === pendingEnds));

  const diffKor = { ROOKIE: '쉬움', PRO: '보통', MASTER: '어려움' }[pendingDiff] || '보통';
  if (pendingMode === 'AI') {
    ui.setupRotationSummary.textContent = `1v1 솔로 AI (${diffKor}) · 팀당 ${pendingStones}스톤 · ${pendingEnds}엔드`;
  } else {
    const perTeam = pendingPlayerCount / 2;
    const throwsPerPlayer = (pendingStones / perTeam).toFixed(pendingStones % perTeam === 0 ? 0 : 1);
    ui.setupRotationSummary.textContent = `${perTeam}v${perTeam} (${pendingPlayerCount}인) · 팀당 ${pendingStones}스톤 (1인당 ${throwsPerPlayer}구) · ${pendingEnds}엔드`;
  }
}

ui.btnCloseModal.addEventListener('click', () => {
  ui.roomModal.classList.add('hidden');
  game.setPaused(false);
});

ui.modeBtnAi.addEventListener('click', () => {
  pendingMode = 'AI';
  pendingPlayerCount = 2;
  syncSetupModalUI();
});

ui.modeBtnPvp.addEventListener('click', () => {
  pendingMode = 'PVP';
  syncSetupModalUI();
});

ui.diffBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    pendingDiff = btn.dataset.diff;
    syncSetupModalUI();
  });
});

ui.stonesBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    pendingStones = Number(btn.dataset.stones);
    syncSetupModalUI();
  });
});

ui.endsBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    pendingEnds = Number(btn.dataset.ends);
    syncSetupModalUI();
  });
});

ui.countBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    pendingPlayerCount = Number(btn.dataset.count);
    syncSetupModalUI();
  });
});

async function refreshActiveRooms() {
  if (!ui.activeRoomsList) return;
  try {
    const res = await fetch('/api/rooms');
    if (!res.ok) return;
    const data = await res.json();
    const roomsList = data.rooms || [];

    if (roomsList.length === 0) {
      ui.activeRoomsList.innerHTML =
        '<div class="empty-rooms-hint">현재 열려 있는 방이 없습니다. 방 번호를 입력해 시작하세요!</div>';
      return;
    }

    ui.activeRoomsList.innerHTML = '';
    for (const r of roomsList) {
      const perTeam = (r.rules?.maxPlayers || 2) / 2;
      const btn = document.createElement('button');
      btn.className = 'active-room-item';
      btn.innerHTML = `<span>🚪 ${r.roomCode}번 방 (${r.hostName})</span><span>${perTeam}v${perTeam} · ${r.playerCount}/${r.rules?.maxPlayers || 2}명 · 입장 ▶</span>`;
      btn.addEventListener('click', () => {
        const nick = ui.inputNickname.value.trim() || 'PLAYER_' + Math.floor(10 + Math.random() * 89);
        ui.inputRoomCode.value = r.roomCode;
        game.setPaused(false);
        game.setVsAI(false);
        game.startNewMatch(
          r.rules?.maxPlayers || 2,
          nick,
          r.rules?.maxEnds || 4,
          r.rules?.stonesPerTeam || 4
        );
        roomClient.connect(r.roomCode, nick, r.rules || { maxPlayers: 2, stonesPerTeam: 4, maxEnds: 4 });
        ui.roomModal.classList.add('hidden');
      });
      ui.activeRoomsList.appendChild(btn);
    }
  } catch (e) {
    // Ignore offline fetch
  }
}

ui.modeBtnPvp.addEventListener('click', () => {
  refreshActiveRooms();
});

if (ui.btnRefreshRooms) {
  ui.btnRefreshRooms.addEventListener('click', refreshActiveRooms);
}

if (ui.btnRandomRoom) {
  ui.btnRandomRoom.addEventListener('click', () => {
    ui.inputRoomCode.value = String(Math.floor(1000 + Math.random() * 9000));
  });
}

ui.btnApplyRoom.addEventListener('click', () => {
  const nick = ui.inputNickname.value.trim() || 'NEO_SKIP';
  const code = (ui.inputRoomCode.value.trim() || '1234').toUpperCase();

  game.setPaused(false);
  if (pendingMode === 'AI') {
    game.setVsAI(true);
    game.setAIDifficulty(pendingDiff);
    game.startNewMatch(2, nick, pendingEnds, pendingStones);
    roomClient.disconnect();
  } else {
    game.setVsAI(false);
    game.startNewMatch(pendingPlayerCount, nick, pendingEnds, pendingStones);
    roomClient.connect(code, nick, {
      maxPlayers: pendingPlayerCount,
      stonesPerTeam: pendingStones,
      maxEnds: pendingEnds
    });
  }

  ui.roomModal.classList.add('hidden');
});

function initFromUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const urlPlayers = Number(params.get('players')) || 2;
  const urlStones = Number(params.get('stones')) || 4;
  const urlEnds = Number(params.get('ends')) || 4;

  const validCount = [2, 4, 6, 8, 10].includes(urlPlayers) ? urlPlayers : 2;
  const validStones = [4, 5, 6, 8].includes(urlStones) ? urlStones : 4;
  const validEnds = [2, 4, 6, 8, 10].includes(urlEnds) ? urlEnds : 4;

  if (urlRoom) {
    ui.inputRoomCode.value = urlRoom.toUpperCase();
    const guestNick = 'PLAYER_' + Math.floor(10 + Math.random() * 89);
    ui.inputNickname.value = guestNick;
    game.setVsAI(false);
    game.setPaused(false);
    game.startNewMatch(validCount, guestNick, validEnds, validStones);
    roomClient.connect(urlRoom.toUpperCase(), guestNick, {
      maxPlayers: validCount,
      stonesPerTeam: validStones,
      maxEnds: validEnds
    });
    ui.roomModal.classList.add('hidden');
  } else {
    game.setVsAI(true);
    game.setAIDifficulty('PRO');
    game.setPaused(true);
    game.startNewMatch(2, 'NEO_SKIP', 4, 4);
    syncSetupModalUI();
    ui.roomModal.classList.remove('hidden');
  }
  updateAimUI(touchControls.getThrowParams());
}

initFromUrlParams();

// Main 60FPS Game & Render Loop
let lastFrameTime = performance.now();

function animate(now) {
  const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  game.update(dt);

  const activeStone =
    (game.defensiveTargetStoneId &&
      physics.stones.find(s => s.id === game.defensiveTargetStoneId)) ||
    physics.getActiveStone();

  // Update Sweeper real-time meters
  const sweepInt = physics.sweepState.intensity;
  const sweepPctStr = `${Math.round(sweepInt * 100)}%`;

  ui.uiSweepPct.textContent = sweepPctStr;
  ui.uiSweepFill.style.width = sweepPctStr;
  ui.uiAiSweepPct.textContent = sweepPctStr;
  ui.uiAiSweepFill.style.width = sweepPctStr;

  const houseScore = physics.calculateHouseScore();

  renderer.render({
    stones: physics.stones,
    activeStone,
    sweepState: physics.sweepState,
    aimPreview: game.phase === GAME_PHASES.AIMING ? aimPreview : null,
    scoringStoneIds: houseScore.scoringStoneIds
  });

  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);

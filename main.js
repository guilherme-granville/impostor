// ===== VARIÁVEIS GLOBAIS =====
let currentRoom = null;
let currentPlayer = null;
let roomListener = null;
let playerListener = null;
let gameTimer = null;
let currentPhase = null;
let lastRenderedPhase = null;
let lastRenderedRound = null;
let lastActivitySentAt = 0;
let displayedAnswerIds = new Set();

// ===== INICIALIZAÇÃO =====
document.addEventListener('DOMContentLoaded', function() {
    // Esconder loading após carregamento
    setTimeout(() => {
        const loadingOverlay = document.getElementById('loadingOverlay');
        if (loadingOverlay) loadingOverlay.style.display = 'none';
    }, 2000);

    // Configurar event listeners
    setupEventListeners();
    
    // Avaliar sessão anterior para exibir opção de retomar
    showResumeBannerIfAny();

    // Gerar código da sala automaticamente
    const roomCode = document.getElementById('roomCode');
    if (roomCode) roomCode.value = FirebaseUtils.generateRoomCode();
});

// ===== PERSISTÊNCIA DE SESSÃO (LOCALSTORAGE) =====
function saveSession(session) {
    try {
        localStorage.setItem('impostorSession', JSON.stringify(session));
    } catch (e) {
        console.warn('Não foi possível salvar sessão:', e);
    }
}

function getSession() {
    try {
        const raw = localStorage.getItem('impostorSession');
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        console.warn('Não foi possível ler sessão:', e);
        return null;
    }
}

function clearSession() {
    try {
        localStorage.removeItem('impostorSession');
    } catch (e) {
        console.warn('Não foi possível limpar sessão:', e);
    }
}

// Identificador persistente do navegador (para reconhecer o host)
function getClientId() {
    try {
        let cid = localStorage.getItem('impostorClientId');
        if (!cid) {
            cid = 'cid_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
            localStorage.setItem('impostorClientId', cid);
        }
        return cid;
    } catch (e) {
        // Fallback sem persistência
        return 'cid_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
}

async function tryRestoreSession() {
    const session = getSession();
    if (!session) return;
    
    try {
        const { roomCode, playerId, playerName, isHost, hostId: savedHostId } = session;
        if (!roomCode) return;
        
        const roomSnap = await FirebaseUtils.database.ref(`rooms/${roomCode}`).once('value');
        const room = roomSnap.val();
        if (!room) {
            clearSession();
            return;
        }
        
        currentRoom = roomCode;
        const clientId = getClientId();
        const isThisClientHost = (room.hostId && room.hostId === clientId) || (savedHostId && savedHostId === clientId);
        if (isHost || isThisClientHost) {
            currentPlayer = null;
        } else {
            // Se o player ainda existe na sala, mantém; senão tenta reentrar
            if (room.players && playerId && room.players[playerId]) {
                currentPlayer = playerId;
                try { await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, { lastActivity: Date.now() }); } catch {}
            } else if (playerName) {
                // Tenta reentrar com o mesmo nome (novo playerId)
                const newPlayerId = await FirebaseUtils.joinRoom(roomCode, playerName);
                currentPlayer = newPlayerId;
                // Atualiza sessão com novo playerId
                saveSession({ roomCode, playerId: newPlayerId, playerName, isHost: false });
                try { await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, { lastActivity: Date.now() }); } catch {}
            } else {
                // Sem player info válida
                clearSession();
                return;
            }
        }
        
        // Mostrar tela adequada e reconfigurar listeners
        if (room.status === 'playing') {
            showGameScreen();
        } else if (room.status === 'ended') {
            showGameEnd();
            displayGameResults(room);
        } else {
            showWaitingRoom();
        }
        setupRoomListener();
        
    } catch (err) {
        console.error('Falha ao restaurar sessão:', err);
        clearSession();
    }
}

function showResumeBannerIfAny() {
    const session = getSession();
    const banner = document.getElementById('resumeSessionBanner');
    const roomSpan = document.getElementById('resumeRoomCode');
    if (!banner || !roomSpan) return;
    if (session && session.roomCode) {
        roomSpan.textContent = session.roomCode;
        banner.style.display = 'block';
    } else {
        banner.style.display = 'none';
    }
}

async function resumeSession() {
    await tryRestoreSession();
}

function discardSession() {
    clearSession();
    showResumeBannerIfAny();
}

// ===== CONFIGURAÇÃO DE EVENT LISTENERS =====
function setupEventListeners() {
    // Formulário de criação de sala
    document.getElementById('createRoomForm').addEventListener('submit', handleCreateRoom);
    
    // Formulário de entrada em sala
    document.getElementById('joinRoomForm').addEventListener('submit', handleJoinRoom);
    
    // Formulário de configuração de temas
    document.getElementById('themeSetupForm').addEventListener('submit', handleThemeSetup);
    const impostorSelectionModeEl = document.getElementById('impostorSelectionMode');
    if (impostorSelectionModeEl) {
        impostorSelectionModeEl.addEventListener('change', handleImpostorSelectionModeChange);
    }
    
    // Controle de modo de impostores
    document.getElementById('impostorMode').addEventListener('change', handleImpostorModeChange);
    
    // Input de resposta do jogador
    document.getElementById('playerAnswer').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            submitAnswer();
        }
    });
}

// ===== NAVEGAÇÃO ENTRE TELAS =====
function showScreen(screenId) {
    // Esconder todas as telas
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    
    // Mostrar tela desejada
    document.getElementById(screenId).classList.add('active');
}

function showStartScreen() {
    showScreen('startScreen');
    cleanupGame();
    clearSession();
}

function showCreateRoom() {
    showScreen('createRoomScreen');
    // Gerar novo código
    const roomCode = document.getElementById('roomCode');
    if (roomCode) roomCode.value = FirebaseUtils.generateRoomCode();
}

function showJoinRoom() {
    showScreen('joinRoomScreen');
}

function showWaitingRoom() {
    showScreen('waitingRoomScreen');
    showManualControlInfo(false);
    // Garantir atualização de atividade também na sala de espera
    setupActivityUpdate();
}

function showThemeSetup() {
    showScreen('themeSetupScreen');
}

function showGameScreen() {
    showScreen('gameScreen');
}

function showGameEnd() {
    showScreen('gameEndScreen');
}

// ===== HANDLERS DE FORMULÁRIOS =====
async function handleCreateRoom(e) {
    e.preventDefault();
    
    try {
        const formData = new FormData(e.target);
        
        // Validar e converter valores numéricos
        const maxPlayers = parseInt(formData.get('maxPlayers'));
        const answerTime = parseInt(formData.get('answerTime'));
        const voteTime = parseInt(formData.get('voteTime'));
        const discussionTime = parseInt(formData.get('discussionTime'));
        
        // Verificar se os valores são números válidos
        if (isNaN(maxPlayers) || maxPlayers < 3 || maxPlayers > 12) {
            throw new Error('Número máximo de jogadores inválido');
        }
        
        if (isNaN(answerTime) || answerTime < 0 || answerTime > 300) {
            throw new Error('Tempo de resposta inválido (0-300 segundos)');
        }
        
        if (isNaN(voteTime) || voteTime < 0 || voteTime > 300) {
            throw new Error('Tempo de votação inválido (0-300 segundos)');
        }
        
        if (isNaN(discussionTime) || discussionTime < 0 || discussionTime > 300) {
            throw new Error('Tempo de discussão inválido');
        }
        
        // Validar número de impostores se o modo for manual
        let impostorCount = null;
        if (formData.get('impostorMode') === 'manual') {
            impostorCount = parseInt(formData.get('impostorCount'));
            if (isNaN(impostorCount) || impostorCount < 1 || impostorCount > 3) {
                throw new Error('Número de impostores inválido');
            }
        }
        
        const roomData = {
            maxPlayers: maxPlayers,
            impostorMode: formData.get('impostorMode'),
            impostorCount: impostorCount,
            showNames: formData.get('showNames') === 'true',
            revealRole: formData.get('revealRole'),
            eliminatedSeeThemes: formData.get('eliminatedSeeThemes') === 'true',
            answerTime: answerTime,
            voteTime: voteTime,
            discussionTime: discussionTime,
            tiebreaker: formData.get('tiebreaker')
        };
        
        const roomCode = await FirebaseUtils.createRoom(roomData);
        
        // Definir sala atual (host não é jogador)
        currentRoom = roomCode;
        currentPlayer = null; // Host não é um jogador
        // Salvar sessão do host e marcar o hostId da sala
        const hostId = getClientId();
        saveSession({ roomCode, playerId: null, playerName: null, isHost: true, hostId });
        try {
            await FirebaseUtils.updateRoom(currentRoom, { hostId });
        } catch (e) { console.warn('Não foi possível gravar hostId da sala:', e); }
        
        showWaitingRoom();
        setupRoomListener();
        
    } catch (error) {
        alert('Erro ao criar sala: ' + error.message);
    }
}

async function handleJoinRoom(e) {
    e.preventDefault();
    
    try {
        const formData = new FormData(e.target);
        const roomCode = formData.get('joinRoomCode').toUpperCase();
        const playerName = formData.get('playerName').trim();
        
        if (!playerName) {
            alert('Por favor, digite seu nome');
            return;
        }
        
        const playerId = await FirebaseUtils.joinRoom(roomCode, playerName);
        currentRoom = roomCode;
        currentPlayer = playerId;
        // Atualiza atividade imediatamente para evitar status offline
        try { await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, { lastActivity: Date.now() }); } catch {}
        // Salvar sessão do jogador
        saveSession({ roomCode, playerId, playerName, isHost: false });
        
        showWaitingRoom();
        setupRoomListener();
        
    } catch (error) {
        alert('Erro ao entrar na sala: ' + error.message);
    }
}

async function handleThemeSetup(e) {
    e.preventDefault();
    
    try {
        const formData = new FormData(e.target);
        const innocentTheme = formData.get('innocentTheme').trim();
        const impostorTheme = formData.get('impostorTheme').trim();
        
        if (!innocentTheme || !impostorTheme) {
            alert('Por favor, preencha ambos os temas');
            return;
        }
        
        if (innocentTheme === impostorTheme) {
            alert('Os temas devem ser diferentes');
            return;
        }
        
        // Obter dados atuais da sala
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        
        if (!room) {
            throw new Error('Sala não encontrada');
        }
        
        // Verificar seleção manual de impostores
        const impostorSelectionMode = document.getElementById('impostorSelectionMode')?.value || 'random';
        if (impostorSelectionMode === 'choose') {
            const chosen = getChosenImpostors();
            if (!chosen || chosen.length === 0) {
                alert('Selecione pelo menos 1 impostor');
                return;
            }
            await distributeRoles(room, chosen);
        } else {
            // Distribuição aleatória
            await distributeRoles(room);
        }
        
        // Atualizar sala com os temas
        await FirebaseUtils.updateRoom(currentRoom, {
            innocentTheme,
            impostorTheme,
            status: 'playing',
            gameState: {
                phase: 'theme',
                round: 1,
                startTime: Date.now()
            }
        });
        
    } catch (error) {
        alert('Erro ao configurar temas: ' + error.message);
    }
}

function handleImpostorSelectionModeChange(e) {
    const container = document.getElementById('chooseImpostorsContainer');
    if (!container) return;
    if (e.target.value === 'choose') {
        container.style.display = 'block';
        populateImpostorsSelectList();
    } else {
        container.style.display = 'none';
    }
}

async function populateImpostorsSelectList() {
    try {
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        const list = document.getElementById('impostorsSelectList');
        const help = document.getElementById('impostorsSelectHelp');
        if (!room || !list) return;
        
        list.innerHTML = '';
        const maxImpostors = room.impostorMode === 'manual' ? room.impostorCount : Math.max(1, Math.min(3, Math.floor(Object.keys(room.players||{}).length/4)+1));
        if (help) help.textContent = `Selecione até ${maxImpostors} impostor(es)`;
        
        Object.entries(room.players || {}).forEach(([playerId, player]) => {
            const item = document.createElement('label');
            item.className = 'player-card';
            item.style.cursor = 'pointer';
            item.style.display = 'flex';
            item.style.alignItems = 'center';
            item.style.gap = '10px';
            item.innerHTML = `<input type="checkbox" class="choose-impostor" value="${playerId}"> <span>${player.name}</span>`;
            list.appendChild(item);
        });
        
        // Limite de seleção
        list.addEventListener('change', () => {
            const checks = list.querySelectorAll('input.choose-impostor');
            const selected = Array.from(checks).filter(c => c.checked);
            if (selected.length > maxImpostors) {
                // Desmarcar o último marcado
                const last = selected[selected.length - 1];
                last.checked = false;
            }
        }, { once: true });
    } catch (error) {
        console.error('Erro ao montar lista de impostores:', error);
    }
}

function getChosenImpostors() {
    const list = document.getElementById('impostorsSelectList');
    if (!list) return [];
    const checks = list.querySelectorAll('input.choose-impostor:checked');
    return Array.from(checks).map(c => c.value);
}

function handleImpostorModeChange(e) {
    const manualGroup = document.getElementById('manualImpostorsGroup');
    if (e.target.value === 'manual') {
        manualGroup.style.display = 'block';
    } else {
        manualGroup.style.display = 'none';
    }
}

// ===== CONFIGURAÇÃO DE LISTENERS =====
function setupRoomListener() {
    if (roomListener) {
        FirebaseUtils.stopListening(roomListener);
    }
    
    roomListener = FirebaseUtils.listenToRoom(currentRoom, (room) => {
        if (!room) {
            alert('Sala foi deletada');
            showStartScreen();
            return;
        }
        
        updateWaitingRoom(room);
        
        if (room.status === 'playing') {
            // Evitar re-render em loop quando a fase/rodada não mudou
            const phase = room.gameState?.phase;
            const round = room.gameState?.round;
            if (phase !== lastRenderedPhase || round !== lastRenderedRound) {
                lastRenderedPhase = phase;
                lastRenderedRound = round;
                showGameScreen();
                setupGameState(room);
            }
            
            // Atualizar interface da fase de resposta se necessário
            if (room.gameState && room.gameState.phase === 'answer') {
                updateAnswerPhaseUI(room);
            }
            
            // Atualizar progresso para o host
            updateHostProgress(room);
        } else if (room.status === 'ended') {
            showGameEnd();
            displayGameResults(room);
        }
    });
}

// ===== CONTROLE MANUAL DO HOST =====
function showHostControls(phase) {
    // Esconder todos os controles do host
    const allControls = [
        'hostThemeControls',
        'hostAnswerControls', 
        'hostResponsesControls',
        'hostDiscussionControls',
        'hostVotingControls',
        'hostEliminationControls'
    ];
    
    allControls.forEach(controlId => {
        const control = document.getElementById(controlId);
        if (control) control.style.display = 'none';
    });
    
    // Mostrar controle da fase atual se for o host
    if (currentPlayer === null) {
        const controlId = `host${phase.charAt(0).toUpperCase() + phase.slice(1)}Controls`;
        const control = document.getElementById(controlId);
        if (control) control.style.display = 'block';
    }
}

// ===== ATUALIZAR STATUS DE PROGRESSO PARA O HOST =====
async function updateHostProgress(room) {
    if (currentPlayer !== null) return; // Só para o host
    
    const gameState = room.gameState;
    if (!gameState) return;
    
    let statusText = '';
    
    switch (gameState.phase) {
        case 'answer':
            const answeredCount = Object.values(room.players || {}).filter(p => p.answer).length;
            const totalPlayers = Object.keys(room.players || {}).length;
            statusText = `${answeredCount}/${totalPlayers} jogadores responderam`;
            break;
        case 'voting':
            const votedCount = Object.values(room.players || {}).filter(p => p.vote).length;
            const totalVoters = Object.keys(room.players || {}).length;
            statusText = `${votedCount}/${totalVoters} jogadores votaram`;
            break;
    }
    
    if (statusText) {
        const timerText = document.getElementById(`${gameState.phase}TimerText`);
        if (timerText) {
            timerText.textContent = statusText;
        }
    }
}

// ===== MOSTRAR/ESCONDER INFORMAÇÃO DE CONTROLE MANUAL =====
function showManualControlInfo(show) {
    const infoBox = document.getElementById('manualControlInfo');
    if (infoBox) {
        infoBox.style.display = show ? 'block' : 'none';
    }
}

function setupPlayerListener() {
    if (playerListener) {
        FirebaseUtils.stopListening(playerListener);
    }
    
    // Host não tem player listener
    if (currentPlayer === null) {
        playerListener = null;
        return;
    }
    
    playerListener = FirebaseUtils.listenToPlayer(currentRoom, currentPlayer, (player) => {
        if (player) {
            updatePlayerUI(player);
        }
    });
}

// ===== LISTENER PARA TODOS OS JOGADORES (HOST) =====
function setupAllPlayersListener() {
    if (currentPlayer !== null) return; // Só o host precisa
    
    // Listener para mudanças em todos os jogadores
    const playersRef = FirebaseUtils.database.ref(`rooms/${currentRoom}/players`);
    playersRef.on('child_changed', (snapshot) => {
        const player = snapshot.val();
        const playerId = snapshot.key;
        
        // Se um jogador enviou uma resposta e estamos na fase de respostas
        if (player && player.answer) {
            const uniqueId = `${playerId}:${player.answer}`;
            if (!displayedAnswerIds.has(uniqueId)) {
                displayedAnswerIds.add(uniqueId);
                displayResponseImmediately(player.name, player.answer);
            }
        }
    });
}

// ===== ATUALIZAÇÃO DA SALA DE ESPERA =====
function updateWaitingRoom(room) {
    const waitingRoomCode = document.getElementById('waitingRoomCode');
    const waitingPlayerCount = document.getElementById('waitingPlayerCount');
    const waitingMaxPlayers = document.getElementById('waitingMaxPlayers');
    
    if (waitingRoomCode) waitingRoomCode.textContent = currentRoom;
    if (waitingPlayerCount) waitingPlayerCount.textContent = Object.keys(room.players || {}).length;
    if (waitingMaxPlayers) waitingMaxPlayers.textContent = room.maxPlayers;
    
    // Atualizar lista de jogadores
    const playersList = document.getElementById('waitingPlayersList');
    playersList.innerHTML = '';
    
    // Adicionar host se for o host atual
    if (currentPlayer === null) {
        const hostCard = document.createElement('div');
        hostCard.className = 'player-card host';
        hostCard.innerHTML = `
            <span class="player-name">Host</span>
            <span class="player-status">👑 Observador</span>
        `;
        playersList.appendChild(hostCard);
    }
    
    Object.entries(room.players || {}).forEach(([playerId, player]) => {
        const playerCard = document.createElement('div');
        playerCard.className = 'player-card';
        
        // Verificar se o jogador está online (última atividade nos últimos 30 segundos)
        const isOnline = player.lastActivity && (Date.now() - player.lastActivity) < 30000;
        const statusClass = isOnline ? 'online' : 'offline';
        const statusText = isOnline ? '🟢 Online' : '🔴 Offline';
        
        let removeButton = '';
        if (currentPlayer === null) { // Apenas o host pode remover
            removeButton = `<button class="remove-player-btn" onclick="removePlayer('${playerId}')" title="Remover jogador">
                <i class="fas fa-times"></i>
            </button>`;
        }
        
        playerCard.innerHTML = `
            <span class="player-name">${player.name}</span>
            <span class="player-status ${statusClass}">${statusText}</span>
            ${removeButton}
        `;
        playersList.appendChild(playerCard);
    });
    
    // Mostrar controles do host se for o host (host não é jogador)
    const isHost = currentPlayer === null; // Host não tem playerId
    const hostControls = document.getElementById('hostControls');
    if (hostControls) {
        if (isHost) {
            hostControls.style.display = 'block';
        } else {
            hostControls.style.display = 'none';
        }
    }
    
    // Verificar e remover jogadores offline automaticamente
    checkAndRemoveOfflinePlayers(room);
}

// ===== REMOVER JOGADOR =====
async function removePlayer(playerId) {
    try {
        if (currentPlayer !== null) {
            alert('Apenas o host pode remover jogadores');
            return;
        }
        
        if (confirm('Tem certeza que deseja remover este jogador?')) {
            await FirebaseUtils.database.ref(`rooms/${currentRoom}/players/${playerId}`).remove();
            console.log(`Jogador ${playerId} removido da sala`);
        }
    } catch (error) {
        console.error('Erro ao remover jogador:', error);
        alert('Erro ao remover jogador: ' + error.message);
    }
}

// ===== VERIFICAR E REMOVER JOGADORES OFFLINE =====
async function checkAndRemoveOfflinePlayers(room) {
    try {
        // Só o host pode remover jogadores automaticamente
        if (currentPlayer !== null) {
            return;
        }
        
        const players = room.players || {};
        const now = Date.now();
        const offlineThreshold = 60000; // 1 minuto offline
        
        for (const [playerId, player] of Object.entries(players)) {
            if (player.lastActivity && (now - player.lastActivity) > offlineThreshold) {
                // Jogador offline há mais de 1 minuto, remover automaticamente
                await FirebaseUtils.database.ref(`rooms/${currentRoom}/players/${playerId}`).remove();
                console.log(`Jogador ${player.name} removido automaticamente por estar offline`);
            }
        }
    } catch (error) {
        console.error('Erro ao verificar jogadores offline:', error);
    }
}

// ===== INICIAR JOGO =====
async function startGame() {
    try {
        // Verificar se há jogadores suficientes
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        const playerCount = Object.keys(room.players || {}).length;
        
        if (playerCount < 3) {
            alert('São necessários pelo menos 3 jogadores para iniciar');
            return;
        }
        
        showThemeSetup();
        
    } catch (error) {
        alert('Erro ao iniciar jogo: ' + error.message);
    }
}

// ===== CONFIGURAÇÃO DO ESTADO DO JOGO =====
function setupGameState(room) {
    const gameState = room.gameState;
    currentPhase = gameState.phase;
    
    // Atualizar interface do jogo
    const gameRoomCode = document.getElementById('gameRoomCode');
    const currentRound = document.getElementById('currentRound');
    const gamePhase = document.getElementById('gamePhase');
    
    if (gameRoomCode) gameRoomCode.textContent = currentRoom;
    if (currentRound) currentRound.textContent = gameState.round;
    if (gamePhase) gamePhase.textContent = getPhaseName(currentPhase);
    
    // Configurar listener do jogador
    setupPlayerListener();
    
    // Mostrar controles do host se for o host
    const hostGameControls = document.getElementById('hostGameControls');
    if (hostGameControls) {
        if (currentPlayer === null) {
            hostGameControls.style.display = 'block';
        } else {
            hostGameControls.style.display = 'none';
        }
    }
    
    // Configurar atualização automática de atividade
    setupActivityUpdate();
    
    // Configurar listener para todos os jogadores (host)
    setupAllPlayersListener();
    
    // Processar fase atual
    processGamePhase(room);
}

// ===== CONFIGURAR ATUALIZAÇÃO AUTOMÁTICA DE ATIVIDADE =====
function setupActivityUpdate() {
    // Host não envia batimentos de atividade
    if (currentPlayer === null) return;
    
    // Evitar múltiplas configurações
    if (!window.__activityIntervalId) {
        const intervalId = setInterval(() => {
            throttledUpdatePlayerActivity();
        }, 10000);
        // Salva referência para poder limpar se necessário
        window.__activityIntervalId = intervalId;
    }
    
    if (!window.__activityListenersSetup) {
        // Atualizar atividade em eventos do usuário (evitar teclado para não afetar digitação)
        document.addEventListener('click', throttledUpdatePlayerActivity);
        document.addEventListener('mousemove', throttledUpdatePlayerActivity);
        document.addEventListener('visibilitychange', throttledUpdatePlayerActivity);
        window.__activityListenersSetup = true;
    }
}

function processGamePhase(room) {
    const gameState = room.gameState;
    
    // Esconder todas as fases
    document.querySelectorAll('.game-phase').forEach(phase => {
        phase.style.display = 'none';
    });
    
    switch (gameState.phase) {
        case 'theme':
            showThemePhase(room);
            break;
        case 'answer':
            showAnswerPhase(room);
            break;
        case 'responses':
            showResponsesPhase(room);
            break;
        case 'discussion':
            showDiscussionPhase(room);
            break;
        case 'voting':
            showVotingPhase(room);
            break;
        case 'elimination':
            showEliminationPhase(room);
            break;
    }
    
    // Atualizar lista de jogadores
    updateGamePlayersList(room);
}

// ===== FASES DO JOGO =====
function showThemePhase(room) {
    const themePhase = document.getElementById('themePhase');
    themePhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('theme');
    
    // Host não recebe tema
    if (currentPlayer === null) {
        const playerTheme = document.getElementById('playerTheme');
        if (playerTheme) playerTheme.textContent = 'Você é o host - observando o jogo';
        
        // Iniciar timer (sempre 10s para tema)
        startTimer(10, 'themeTimer', 'themeTimerText', () => {
            // Timer acabou, mas só avança se host clicar
            if (currentPlayer === null) {
                const timerText = document.getElementById('themeTimerText');
                if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
            }
        });
        return;
    }
    
    const player = room.players?.[currentPlayer];
    if (player && player.role) {
        const theme = player.role === 'innocent' ? room.innocentTheme : room.impostorTheme;
        const playerTheme = document.getElementById('playerTheme');
        if (playerTheme) playerTheme.textContent = theme;
        
        // Iniciar timer (sempre 10s para tema)
        startTimer(10, 'themeTimer', 'themeTimerText', () => {
            // Timer acabou, mas só avança se host clicar
            const timerText = document.getElementById('themeTimerText');
            if (timerText) timerText.textContent = 'Aguardando host avançar...';
        });
    }
}

function showAnswerPhase(room) {
    const answerPhase = document.getElementById('answerPhase');
    answerPhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('answer');
    
    // Host não responde
    if (currentPlayer === null) {
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) {
            playerAnswer.disabled = true;
            playerAnswer.placeholder = 'Você é o host - aguardando respostas';
        }
        
        // Verificar se há tempo limite ou controle manual
        if (room.answerTime > 0) {
            // Mostrar elementos de tempo
            const timerBar = document.querySelector('#answerPhase .timer-bar');
            const infoDiv = document.querySelector('#answerPhase .game-info');
            if (timerBar) timerBar.style.display = 'block';
            if (infoDiv) infoDiv.style.display = 'block';
            // Iniciar timer para observação
            startTimer(room.answerTime * Object.keys(room.players || {}).length, 'answerTimer', 'answerTimerText', () => {
                // Timer acabou, mas só avança se host clicar
                const timerText = document.getElementById('answerTimerText');
                if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
            });
        } else {
            // Controle manual - esconder timer
            const timerBar = document.querySelector('#answerPhase .timer-bar');
            const infoDiv = document.querySelector('#answerPhase .game-info');
            if (timerBar) timerBar.style.display = 'none';
            if (infoDiv) infoDiv.style.display = 'none';
        }
        return;
    }
    
    // Verificar se é a vez do jogador atual
    const currentPlayerIndex = getCurrentPlayerIndex(room);
    const isPlayerTurn = isCurrentPlayerTurn(room, currentPlayerIndex);
    
    if (isPlayerTurn) {
        // É a vez do jogador atual
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) {
            playerAnswer.value = '';
            playerAnswer.disabled = false;
            playerAnswer.placeholder = 'Digite uma resposta baseada no seu tema';
        }
        
        // Mostrar indicador de vez
        const phaseTitle = document.getElementById('answerPhase')?.querySelector('.phase-title');
        if (phaseTitle) {
            phaseTitle.textContent = 'Sua vez de responder!';
        }
        
        // Verificar se há tempo limite ou controle manual
        if (room.answerTime > 0) {
            const timerBar = document.querySelector('#answerPhase .timer-bar');
            const infoDiv = document.querySelector('#answerPhase .game-info');
            if (timerBar) timerBar.style.display = 'block';
            if (infoDiv) infoDiv.style.display = 'block';
            // Iniciar timer individual
            startTimer(room.answerTime, 'answerTimer', 'answerTimerText', () => {
                // Timer acabou, enviar resposta vazia
                submitAnswer();
            });
        } else {
            // Controle manual - esconder timer
            const timerBar = document.querySelector('#answerPhase .timer-bar');
            const infoDiv = document.querySelector('#answerPhase .game-info');
            if (timerBar) timerBar.style.display = 'none';
            if (infoDiv) infoDiv.style.display = 'none';
        }
    } else {
        // Não é a vez do jogador atual
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) {
            playerAnswer.disabled = true;
            playerAnswer.placeholder = 'Aguarde sua vez...';
        }
        
        // Mostrar quem está respondendo
        const currentResponder = getCurrentResponder(room);
        if (currentResponder) {
            const phaseTitle = document.getElementById('answerPhase')?.querySelector('.phase-title');
            if (phaseTitle) {
                phaseTitle.textContent = `${currentResponder.name} está respondendo...`;
            }
        }
        
        // Verificar se há tempo limite ou controle manual
        if (room.answerTime > 0) {
            // Timer geral para acompanhar
            const remainingTime = calculateRemainingAnswerTime(room);
            if (remainingTime > 0) {
                const timerBar = document.querySelector('#answerPhase .timer-bar');
                const infoDiv = document.querySelector('#answerPhase .game-info');
                if (timerBar) timerBar.style.display = 'block';
                if (infoDiv) infoDiv.style.display = 'block';
                startTimer(remainingTime, 'answerTimer', 'answerTimerText', () => {
                    // Timer acabou, mas só avança se host clicar
                    const timerText = document.getElementById('answerTimerText');
                    if (timerText) timerText.textContent = 'Aguardando host avançar...';
                });
            }
        } else {
            // Controle manual - esconder timer
            const timerBar = document.querySelector('#answerPhase .timer-bar');
            const infoDiv = document.querySelector('#answerPhase .game-info');
            if (timerBar) timerBar.style.display = 'none';
            if (infoDiv) infoDiv.style.display = 'none';
        }
    }
}

function showResponsesPhase(room) {
    const responsesPhase = document.getElementById('responsesPhase');
    responsesPhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('responses');
    
    // Exibir respostas em ordem aleatória com delay
    displayResponsesSequentially(room);
    
    // Respostas não dependem de configuração. Se host controla, pode ocultar timer
    const timerBar = document.querySelector('#responsesPhase .timer-bar');
    const infoDiv = document.querySelector('#responsesPhase .game-info');
    if (currentPlayer === null && (window.__hostManualControl === true)) {
        if (timerBar) timerBar.style.display = 'none';
        if (infoDiv) infoDiv.style.display = 'none';
    } else {
        if (timerBar) timerBar.style.display = 'block';
        if (infoDiv) infoDiv.style.display = 'block';
        // Iniciar timer (sempre 15s para respostas)
        startTimer(15, 'responsesTimer', 'responsesTimerText', () => {
            const timerText = document.getElementById('responsesTimerText');
            if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
        });
    }
}

function showDiscussionPhase(room) {
    const discussionPhase = document.getElementById('discussionPhase');
    discussionPhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('discussion');
    
    // Iniciar timer se houver tempo de discussão
    if (room.discussionTime > 0) {
        const timerBar = document.querySelector('#discussionPhase .timer-bar');
        const infoDiv = document.querySelector('#discussionPhase .game-info');
        if (timerBar) timerBar.style.display = 'block';
        if (infoDiv) infoDiv.style.display = 'block';
        startTimer(room.discussionTime, 'discussionTimer', 'discussionTimerText', () => {
            // Timer acabou, mas só avança se host clicar
            const timerText = document.getElementById('discussionTimerText');
            if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
        });
    } else {
        // Sem discussão, esconder timer e mostrar controle manual
        const timerBar = document.querySelector('#discussionPhase .timer-bar');
        const infoDiv = document.querySelector('#discussionPhase .game-info');
        if (timerBar) timerBar.style.display = 'none';
        if (infoDiv) infoDiv.style.display = 'none';
    }
}

function showVotingPhase(room) {
    const votingPhase = document.getElementById('votingPhase');
    votingPhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('voting');
    
    // Host não vota
    if (currentPlayer === null) {
        const votingOptions = document.getElementById('votingOptions');
        if (votingOptions) votingOptions.innerHTML = '<p>Você é o host - aguardando votos</p>';
        
        // Verificar se há tempo limite ou controle manual
        if (room.voteTime > 0) {
            const timerBar = document.querySelector('#votingPhase .timer-bar');
            const infoDiv = document.querySelector('#votingPhase .game-info');
            if (timerBar) timerBar.style.display = 'block';
            if (infoDiv) infoDiv.style.display = 'block';
            // Iniciar timer
            startTimer(room.voteTime, 'votingTimer', 'votingTimerText', () => {
                // Timer acabou, mas só avança se host clicar
                const timerText = document.getElementById('votingTimerText');
                if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
            });
        } else {
            // Controle manual - esconder timer
            const timerBar = document.querySelector('#votingPhase .timer-bar');
            const infoDiv = document.querySelector('#votingPhase .game-info');
            if (timerBar) timerBar.style.display = 'none';
            if (infoDiv) infoDiv.style.display = 'none';
        }
        return;
    }
    
    // Criar opções de voto
    createVotingOptions(room);
    
    // Verificar se há tempo limite ou controle manual
    if (room.voteTime > 0) {
        // Iniciar timer
        const timerBar = document.querySelector('#votingPhase .timer-bar');
        const infoDiv = document.querySelector('#votingPhase .game-info');
        if (timerBar) timerBar.style.display = 'block';
        if (infoDiv) infoDiv.style.display = 'block';
        startTimer(room.voteTime, 'votingTimer', 'votingTimerText', () => {
            // Timer acabou, votar aleatoriamente
            submitRandomVote(room);
        });
    } else {
        // Controle manual - esconder timer
        const timerBar = document.querySelector('#votingPhase .timer-bar');
        const infoDiv = document.querySelector('#votingPhase .game-info');
        if (timerBar) timerBar.style.display = 'none';
        if (infoDiv) infoDiv.style.display = 'none';
    }
}

function showEliminationPhase(room) {
    const eliminationPhase = document.getElementById('eliminationPhase');
    eliminationPhase.style.display = 'block';
    
    // Mostrar controles do host
    showHostControls('elimination');
    
    // Exibir resultado da eliminação
    displayEliminationResult(room);
    
    // Em modo de controle manual do host, ocultar timer de eliminação
    const timerBar = document.querySelector('#eliminationPhase .timer-bar');
    const infoDiv = document.querySelector('#eliminationPhase .game-info');
    if (currentPlayer === null) {
        if (timerBar) timerBar.style.display = 'none';
        if (infoDiv) infoDiv.style.display = 'none';
    } else {
        if (timerBar) timerBar.style.display = 'block';
        if (infoDiv) infoDiv.style.display = 'block';
        // Iniciar timer (sempre 10s para eliminação)
        startTimer(10, 'eliminationTimer', 'eliminationTimerText', () => {
            // Timer acabou, mas só avança se host clicar
            const timerText = document.getElementById('eliminationTimerText');
            if (timerText) timerText.textContent = 'Clique em "Próxima Fase" para continuar';
        });
    }
}

// ===== FUNÇÕES AUXILIARES =====
function getPhaseName(phase) {
    const phases = {
        'theme': 'Recebendo Tema',
        'answer': 'Respondendo',
        'responses': 'Analisando Respostas',
        'discussion': 'Discussão',
        'voting': 'Votação',
        'elimination': 'Eliminação'
    };
    return phases[phase] || phase;
}

function startTimer(duration, timerId, textId, callback) {
    clearInterval(gameTimer);
    
    let timeLeft = duration;
    const timerElement = document.getElementById(timerId);
    const textElement = document.getElementById(textId);
    
    // Atualizar display inicial
    updateTimerDisplay(timerElement, textElement, timeLeft, duration);
    
    gameTimer = setInterval(() => {
        timeLeft--;
        
        updateTimerDisplay(timerElement, textElement, timeLeft, duration);
        
        if (timeLeft <= 0) {
            clearInterval(gameTimer);
            if (callback) callback();
        }
    }, 1000);
}

function updateTimerDisplay(timerElement, textElement, timeLeft, totalTime) {
    const percentage = (timeLeft / totalTime) * 100;
    timerElement.style.width = percentage + '%';
    
    // Adicionar classes de aviso
    timerElement.classList.remove('warning', 'danger');
    if (percentage <= 25) {
        timerElement.classList.add('danger');
    } else if (percentage <= 50) {
        timerElement.classList.add('warning');
    }
    
    textElement.textContent = `Tempo restante: ${timeLeft}s`;
}

// ===== SUBMISSÃO DE RESPOSTA =====
async function submitAnswer() {
    try {
        // Host não pode enviar respostas
        if (currentPlayer === null) {
            return;
        }
        
        const answerInput = document.getElementById('playerAnswer');
        if (!answerInput) return;
        
        const answer = answerInput.value.trim();
        
        if (!answer) {
            alert('Por favor, digite uma resposta');
            return;
        }
        
        // Atualizar resposta e atividade do jogador
        await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, {
            answer: answer,
            lastActivity: Date.now()
        });
        
        // Desabilitar input
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) playerAnswer.disabled = true;
        
        // Mostrar confirmação
        showAnswerConfirmation();
        
        // Exibir resposta imediatamente
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        const player = room.players?.[currentPlayer];
        
        if ((room.gameState?.phase === 'responses' || room.gameState?.phase === 'answer') && player) {
            displayResponseImmediately(player.name, answer);
        }
        
        // Mostrar confirmação de que todos responderam (apenas para o host)
        if (currentPlayer === null) {
            const allAnswered = await checkAllAnswered(room);
            if (allAnswered) {
                const timerText = document.getElementById('answerTimerText');
                if (timerText) timerText.textContent = 'Todos responderam! Clique em "Próxima Fase"';
            }
        }
        
    } catch (error) {
        alert('Erro ao enviar resposta: ' + error.message);
    }
}

// ===== MOSTRAR CONFIRMAÇÃO DE RESPOSTA =====
function showAnswerConfirmation() {
    const confirmation = document.createElement('div');
    confirmation.className = 'answer-confirmation';
    confirmation.innerHTML = `
        <div class="confirmation-content">
            <i class="fas fa-check-circle"></i>
            <span>Resposta enviada com sucesso!</span>
        </div>
    `;
    
    document.body.appendChild(confirmation);
    
    // Remover após 3 segundos
    setTimeout(() => {
        if (confirmation.parentNode) {
            confirmation.parentNode.removeChild(confirmation);
        }
    }, 3000);
}

// ===== ATUALIZAR ATIVIDADE DO JOGADOR =====
async function updatePlayerActivity() {
    try {
        if (currentPlayer === null) return; // Host não precisa atualizar atividade
        
        await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, {
            lastActivity: Date.now()
        });
    } catch (error) {
        console.error('Erro ao atualizar atividade:', error);
    }
}

function throttledUpdatePlayerActivity(event) {
    const now = Date.now();
    if (now - lastActivitySentAt < 1500) return; // 1.5s de throttle
    // Não enviar batimento quando digitando na caixa de resposta
    if (event && event.target) {
        const target = event.target;
        if (target && target.id === 'playerAnswer') return;
        if (target && target.closest && target.closest('#answerPhase')) {
            // se o alvo está dentro da área de resposta e é input, ignora
            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
        }
    }
    lastActivitySentAt = now;
    updatePlayerActivity();
}

// ===== FUNÇÕES AUXILIARES PARA RESPOSTA SEQUENCIAL =====
function getCurrentPlayerIndex(room) {
    const order = room.gameState?.turnOrder || Object.keys(room.players || {});
    return order.indexOf(currentPlayer);
}

function isCurrentPlayerTurn(room, playerIndex) {
    const order = room.gameState?.turnOrder || Object.keys(room.players || {});
    const answeredCount = order.filter(playerId => room.players?.[playerId]?.answer).length;
    return playerIndex === answeredCount;
}

function getCurrentResponder(room) {
    const order = room.gameState?.turnOrder || Object.keys(room.players || {});
    const answeredCount = order.filter(playerId => room.players?.[playerId]?.answer).length;
    const currentId = order[answeredCount];
    const current = currentId ? room.players?.[currentId] : null;
    return current ? { id: currentId, ...current } : null;
}

function calculateRemainingAnswerTime(room) {
    const order = room.gameState?.turnOrder || Object.keys(room.players || {});
    const answeredCount = order.filter(playerId => room.players?.[playerId]?.answer).length;
    const remainingPlayers = order.length - answeredCount;
    return remainingPlayers * room.answerTime;
}

function updateAnswerPhaseUI(room) {
    if (currentPlayer === null) {
        // Host - apenas observar
        return;
    }
    
    const currentPlayerIndex = getCurrentPlayerIndex(room);
    const isPlayerTurn = isCurrentPlayerTurn(room, currentPlayerIndex);
    
    if (isPlayerTurn) {
        // É a vez do jogador atual
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) {
            playerAnswer.disabled = false;
            playerAnswer.placeholder = 'Digite uma resposta baseada no seu tema';
        }
        const phaseTitle = document.getElementById('answerPhase')?.querySelector('.phase-title');
        if (phaseTitle) {
            phaseTitle.textContent = 'Sua vez de responder!';
        }
    } else {
        // Não é a vez do jogador atual
        const playerAnswer = document.getElementById('playerAnswer');
        if (playerAnswer) {
            playerAnswer.disabled = true;
            playerAnswer.placeholder = 'Aguarde sua vez...';
        }
        
        const currentResponder = getCurrentResponder(room);
        if (currentResponder) {
            const phaseTitle = document.getElementById('answerPhase')?.querySelector('.phase-title');
            if (phaseTitle) {
                phaseTitle.textContent = `${currentResponder.name} está respondendo...`;
            }
        }
    }
}

// ===== EXIBIÇÃO DE RESPOSTAS =====
function displayResponses(room) {
    const responsesDisplay = document.getElementById('responsesDisplay');
    if (!responsesDisplay) return;
    
    responsesDisplay.innerHTML = '';
    displayedAnswerIds.clear();
    
    // Criar array de jogadores com respostas
    const playersWithAnswers = Object.entries(room.players || {})
        .filter(([playerId, player]) => player.answer)
        .map(([playerId, player]) => ({
            playerId,
            player,
            answer: player.answer
        }));
    
    // Embaralhar ordem de exibição
    const shuffledResponses = playersWithAnswers.sort(() => Math.random() - 0.5);
    
    // Exibir respostas em ordem aleatória
    shuffledResponses.forEach(({ player, answer }) => {
        const responseCard = document.createElement('div');
        responseCard.className = 'response-card';
        
        const authorText = room.showNames ? player.name : 'Jogador';
        
        responseCard.innerHTML = `
            <div class="response-text">${answer}</div>
            <div class="response-author">${authorText}</div>
        `;
        
        responsesDisplay.appendChild(responseCard);
    });
}

// ===== REVELAR IMPOSTORES (FUNÇÃO DO HOST) =====
async function revealImpostors() {
    try {
        // Só o host pode revelar impostores
        if (currentPlayer !== null) {
            return;
        }
        
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        
        if (!room || !room.players) {
            return;
        }
        
        // Encontrar todos os impostores
        const impostors = Object.entries(room.players)
            .filter(([playerId, player]) => player.role === 'impostor')
            .map(([playerId, player]) => player.name);
        
        // Criar modal para mostrar impostores
        showImpostorsModal(impostors);
        
    } catch (error) {
        console.error('Erro ao revelar impostores:', error);
    }
}

function showImpostorsModal(impostors) {
    // Remover modal existente se houver
    const existingModal = document.getElementById('impostorsModal');
    if (existingModal) {
        existingModal.remove();
    }
    
    const modal = document.createElement('div');
    modal.id = 'impostorsModal';
    modal.className = 'modal-overlay';
    
    const impostorsList = impostors.map(name => `<li>${name}</li>`).join('');
    
    modal.innerHTML = `
        <div class="modal-content">
            <h3>👥 Impostores Identificados</h3>
            <div class="impostors-list">
                <ul>${impostorsList}</ul>
            </div>
            <button class="btn btn-primary" onclick="closeImpostorsModal()">
                <i class="fas fa-check"></i>
                Entendi
            </button>
        </div>
    `;
    
    document.body.appendChild(modal);
}

function closeImpostorsModal() {
    const modal = document.getElementById('impostorsModal');
    if (modal) {
        modal.remove();
    }
}

function displayResponsesSequentially(room) {
    const responsesDisplay = document.getElementById('responsesDisplay');
    if (!responsesDisplay) return;
    
    // Não limpar aqui para evitar duplicar respostas já mostradas ao vivo
    // responsesDisplay.innerHTML = '';
    
    // Criar array de jogadores com respostas
    const playersWithAnswers = Object.entries(room.players || {})
        .filter(([playerId, player]) => player.answer)
        .map(([playerId, player]) => ({
            playerId,
            player,
            answer: player.answer
        }));
    
    // Embaralhar ordem de exibição
    const shuffledResponses = playersWithAnswers.sort(() => Math.random() - 0.5);
    
    // Exibir respostas uma por vez com delay
    let currentIndex = 0;
    
    function showNextResponse() {
        if (currentIndex < shuffledResponses.length) {
            const { player, answer } = shuffledResponses[currentIndex];
            
            const responseCard = document.createElement('div');
            responseCard.className = 'response-card';
            responseCard.style.opacity = '0';
            responseCard.style.transform = 'translateY(20px)';
            
            const authorText = room.showNames ? player.name : 'Jogador';
            
            responseCard.innerHTML = `
                <div class="response-text">${answer}</div>
                <div class="response-author">${authorText}</div>
            `;
            
            responsesDisplay.appendChild(responseCard);
            
            // Animar entrada
            setTimeout(() => {
                responseCard.style.transition = 'all 0.5s ease';
                responseCard.style.opacity = '1';
                responseCard.style.transform = 'translateY(0)';
            }, 100);
            
            currentIndex++;
            
            // Mostrar próxima resposta após delay
            setTimeout(showNextResponse, 1500); // 1.5 segundos entre respostas
        }
    }
    
    // Iniciar exibição
    showNextResponse();
}

// ===== EXIBIR RESPOSTA IMEDIATAMENTE =====
function displayResponseImmediately(playerName, answer) {
    const responsesDisplay = document.getElementById('responsesDisplay');
    if (!responsesDisplay) return;
    
    const responseCard = document.createElement('div');
    responseCard.className = 'response-card immediate';
    responseCard.dataset.playerName = playerName;
    responseCard.dataset.answer = answer;
    responseCard.style.opacity = '0';
    responseCard.style.transform = 'translateY(20px)';
    
    responseCard.innerHTML = `
        <div class="response-text">${answer}</div>
        <div class="response-author">${playerName}</div>
        <div class="response-indicator">🆕 Nova resposta!</div>
    `;
    
    responsesDisplay.appendChild(responseCard);
    
    // Animar entrada
    setTimeout(() => {
        responseCard.style.transition = 'all 0.5s ease';
        responseCard.style.opacity = '1';
        responseCard.style.transform = 'translateY(0)';
    }, 100);
    
    // Remover indicador após alguns segundos
    setTimeout(() => {
        const indicator = responseCard.querySelector('.response-indicator');
        if (indicator) {
            indicator.style.opacity = '0';
            setTimeout(() => indicator.remove(), 500);
        }
    }, 3000);
}

// ===== CRIAÇÃO DE OPÇÕES DE VOTAÇÃO =====
function createVotingOptions(room) {
    const votingOptions = document.getElementById('votingOptions');
    if (!votingOptions) return;
    
    votingOptions.innerHTML = '';
    
    Object.entries(room.players || {}).forEach(([playerId, player]) => {
        if (!player.isEliminated && playerId !== currentPlayer) {
            const voteOption = document.createElement('div');
            voteOption.className = 'vote-option';
            voteOption.textContent = player.name;
            voteOption.onclick = () => selectVote(playerId, voteOption);
            
            votingOptions.appendChild(voteOption);
        }
    });
}

function selectVote(playerId, element) {
    // Remover seleção anterior
    document.querySelectorAll('.vote-option').forEach(option => {
        option.classList.remove('selected');
    });
    
    // Selecionar nova opção
    element.classList.add('selected');
    
    // Enviar voto
    submitVote(playerId);
}

async function submitVote(playerId) {
    try {
        // Host não pode votar
        if (currentPlayer === null) {
            return;
        }
        
        await FirebaseUtils.updatePlayer(currentRoom, currentPlayer, {
            vote: playerId
        });
        
        // Desabilitar opções de voto
        document.querySelectorAll('.vote-option').forEach(option => {
            option.style.pointerEvents = 'none';
        });
        
    } catch (error) {
        alert('Erro ao enviar voto: ' + error.message);
    }
}

function submitRandomVote(room) {
    // Host não vota
    if (currentPlayer === null) {
        return;
    }
    
    const availablePlayers = Object.entries(room.players || {}).filter(([playerId, player]) => {
        return !player.isEliminated && playerId !== currentPlayer;
    });
    
    if (availablePlayers.length > 0) {
        const randomIndex = Math.floor(Math.random() * availablePlayers.length);
        const [playerId] = availablePlayers[randomIndex];
        submitVote(playerId);
    }
}

// ===== EXIBIÇÃO DO RESULTADO DA ELIMINAÇÃO =====
function displayEliminationResult(room) {
    const eliminationResult = document.getElementById('eliminationResult');
    if (!eliminationResult) return;
    
    const eliminatedPlayer = room.gameState.eliminatedPlayer;
    const player = room.players?.[eliminatedPlayer];
    
    if (!player) return;
    
    const revealRole = room.revealRole;
    let shouldReveal = false;
    
    if (revealRole === 'true') {
        shouldReveal = true;
    } else if (revealRole === 'random') {
        shouldReveal = Math.random() < 0.5;
    }
    
    eliminationResult.className = `elimination-result ${player.role}`;
    
    if (shouldReveal) {
        eliminationResult.innerHTML = `
            <div class="elimination-text">
                ${player.name} foi eliminado!
            </div>
            <div class="elimination-details">
                Era um ${player.role === 'innocent' ? 'inocente' : 'impostor'}!
            </div>
        `;
    } else {
        eliminationResult.innerHTML = `
            <div class="elimination-text">
                ${player.name} foi eliminado!
            </div>
            <div class="elimination-details">
                Papel não revelado.
            </div>
        `;
    }
}

// ===== PRÓXIMA FASE =====
async function nextPhase() {
    try {
        // Só o host pode avançar fases
        if (currentPlayer !== null) {
            console.log('Apenas o host pode avançar fases');
            return;
        }
        
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        const gameState = room.gameState;
        
        let nextPhase = gameState.phase;
        let nextRound = gameState.round;
        
        switch (gameState.phase) {
            case 'theme':
                nextPhase = 'answer';
                break;
            case 'answer':
                // Verificar se todos responderam antes de avançar
                if (await checkAllAnswered(room)) {
                    nextPhase = 'responses';
                } else {
                    alert('Aguardando todos os jogadores responderem...');
                    return;
                }
                break;
            case 'responses':
                nextPhase = room.discussionTime > 0 ? 'discussion' : 'voting';
                break;
            case 'discussion':
                nextPhase = 'voting';
                break;
            case 'voting':
                // Verificar se todos votaram antes de avançar
                if (await checkAllVoted(room)) {
                    // Processar votação e determinar eliminado
                    const eliminatedPlayer = await processVoting(room);
                    if (eliminatedPlayer) {
                        nextPhase = 'elimination';
                        gameState.eliminatedPlayer = eliminatedPlayer;
                    } else {
                        // Verificar condições de vitória
                        const gameEnd = await checkGameEnd(room);
                        if (gameEnd) {
                            await endGame(gameEnd);
                            return;
                        } else {
                            nextRound++;
                            nextPhase = 'theme';
                        }
                    }
                } else {
                    alert('Aguardando todos os jogadores votarem...');
                    return;
                }
                break;
            case 'elimination':
                // Verificar condições de vitória
                const gameEnd = await checkGameEnd(room);
                if (gameEnd) {
                    await endGame(gameEnd);
                    return;
                } else {
                    nextRound++;
                    nextPhase = 'theme';
                }
                break;
        }
        
        // Atualizar estado do jogo
        const currentRoomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const currentRoomData = currentRoomSnapshot.val();
        
        await FirebaseUtils.database.ref(`rooms/${currentRoom}/gameState`).set({
            ...currentRoomData.gameState,
            phase: nextPhase,
            round: nextRound,
            startTime: Date.now()
        });
        
        // Mostrar informação de controle manual se for o host
        if (currentPlayer === null) {
            showManualControlInfo(true);
        }
        
    } catch (error) {
        console.error('Erro ao avançar fase:', error);
    }
}

// ===== VERIFICAÇÕES DE PROGRESSO =====
async function checkAllAnswered(room) {
    const alivePlayers = Object.values(room.players || {}).filter(p => !p.isEliminated);
    const answeredPlayers = alivePlayers.filter(p => p.answer);
    return answeredPlayers.length === alivePlayers.length;
}

async function checkAllVoted(room) {
    const alivePlayers = Object.values(room.players || {}).filter(p => !p.isEliminated);
    const votedPlayers = alivePlayers.filter(p => p.vote);
    return votedPlayers.length === alivePlayers.length;
}

// ===== PROCESSAMENTO DE VOTAÇÃO =====
async function processVoting(room) {
    const votes = {};
    let maxVotes = 0;
    let eliminatedPlayer = null;
    
    // Contar votos
    Object.entries(room.players || {}).forEach(([playerId, player]) => {
        if (player.vote) {
            votes[player.vote] = (votes[player.vote] || 0) + 1;
            if (votes[player.vote] > maxVotes) {
                maxVotes = votes[player.vote];
                eliminatedPlayer = player.vote;
            }
        }
    });
    
    // Verificar empates
    const tiedPlayers = Object.entries(votes).filter(([playerId, voteCount]) => {
        return voteCount === maxVotes;
    });
    
    if (tiedPlayers.length > 1) {
        // Resolver empate
        if (room.tiebreaker === 'random') {
            const randomIndex = Math.floor(Math.random() * tiedPlayers.length);
            eliminatedPlayer = tiedPlayers[randomIndex][0];
        } else {
            // Host decide (implementar interface para isso)
            eliminatedPlayer = tiedPlayers[0][0]; // Por enquanto, primeiro da lista
        }
    }
    
    if (eliminatedPlayer) {
        // Marcar jogador como eliminado
        await FirebaseUtils.updatePlayer(currentRoom, eliminatedPlayer, {
            isEliminated: true
        });
    }
    
    return eliminatedPlayer;
}

// ===== VERIFICAÇÃO DE FIM DE JOGO =====
async function checkGameEnd(room) {
    const players = Object.values(room.players || {});
    const alivePlayers = players.filter(p => !p.isEliminated);
    const aliveInnocents = alivePlayers.filter(p => p.role === 'innocent');
    const aliveImpostors = alivePlayers.filter(p => p.role === 'impostor');
    
    // Inocentes vencem se todos os impostores foram eliminados
    if (aliveImpostors.length === 0) {
        return { winner: 'innocents', reason: 'Todos os impostores foram eliminados!' };
    }
    
    // Impostores vencem se são maioria
    if (aliveImpostors.length >= aliveInnocents.length) {
        return { winner: 'impostors', reason: 'Impostores são maioria!' };
    }
    
    return null;
}

// ===== FIM DE JOGO =====
async function endGame(result) {
    try {
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        
        await FirebaseUtils.updateRoom(currentRoom, {
            status: 'ended',
            gameState: {
                ...room.gameState,
                endResult: result
            }
        });
    } catch (error) {
        console.error('Erro ao finalizar jogo:', error);
    }
}

// ===== EXIBIÇÃO DE RESULTADOS =====
function displayGameResults(room) {
    const winnerDisplay = document.getElementById('winnerDisplay');
    const finalPlayersList = document.getElementById('finalPlayersList');
    
    if (!winnerDisplay || !finalPlayersList) return;
    
    const result = room.gameState.endResult;
    
    // Exibir vencedor
    winnerDisplay.innerHTML = `
        <div class="winner-text">${result.winner === 'innocents' ? 'INOCENTES VENCERAM!' : 'IMPOSTORES VENCERAM!'}</div>
        <div class="winner-subtitle">${result.reason}</div>
    `;
    
    // Exibir lista final de jogadores
    finalPlayersList.innerHTML = '';
    Object.entries(room.players || {}).forEach(([playerId, player]) => {
        const playerCard = document.createElement('div');
        playerCard.className = `player-card ${player.isEliminated ? 'eliminated' : ''}`;
        playerCard.innerHTML = `
            <span class="player-name">${player.name}</span>
            <span class="player-role ${player.role}">${player.role === 'innocent' ? 'Inocente' : 'Impostor'}</span>
        `;
        finalPlayersList.appendChild(playerCard);
    });
}

// ===== ATUALIZAÇÃO DA LISTA DE JOGADORES =====
function updateGamePlayersList(room) {
    const playersList = document.getElementById('gamePlayersList');
    if (!playersList) return;
    
    playersList.innerHTML = '';
    
    // Adicionar host se for o host atual
    if (currentPlayer === null) {
        const hostCard = document.createElement('div');
        hostCard.className = 'player-card host';
        hostCard.innerHTML = `
            <span class="player-name">Host</span>
            <span class="player-status">👑 Observador</span>
        `;
        playersList.appendChild(hostCard);
    }
    
    Object.entries(room.players || {}).forEach(([playerId, player]) => {
        const playerCard = document.createElement('div');
        playerCard.className = `player-card ${player.isEliminated ? 'eliminated' : ''}`;
        
        let statusText = 'Jogador';
        if (player.isEliminated) {
            statusText = '❌ Eliminado';
        }
        
        playerCard.innerHTML = `
            <span class="player-name">${player.name}</span>
            <span class="player-status">${statusText}</span>
        `;
        
        playersList.appendChild(playerCard);
    });
}

// ===== ATUALIZAÇÃO DA UI DO JOGADOR =====
function updatePlayerUI(player) {
    // Atualizar informações específicas do jogador se necessário
    console.log('Jogador atualizado:', player);
}

// ===== REINICIAR JOGO =====
async function restartGame() {
    try {
        // Limpar estado do jogo
        await FirebaseUtils.updateRoom(currentRoom, {
            status: 'waiting',
            gameState: null,
            innocentTheme: null,
            impostorTheme: null
        });
        
        // Limpar respostas e votos dos jogadores
        const roomSnapshot = await FirebaseUtils.database.ref(`rooms/${currentRoom}`).once('value');
        const room = roomSnapshot.val();
        
        Object.keys(room.players || {}).forEach(async (playerId) => {
            await FirebaseUtils.updatePlayer(currentRoom, playerId, {
                role: null,
                answer: null,
                vote: null,
                isEliminated: false
            });
        });
        
        showWaitingRoom();
        
    } catch (error) {
        alert('Erro ao reiniciar jogo: ' + error.message);
    }
}

// ===== LIMPEZA =====
function cleanupGame() {
    if (gameTimer) {
        clearInterval(gameTimer);
        gameTimer = null;
    }
    // Limpar intervalo de atividade, se existir
    if (window.__activityIntervalId) {
        clearInterval(window.__activityIntervalId);
        window.__activityIntervalId = null;
    }
    if (window.__activityListenersSetup) {
        document.removeEventListener('click', updatePlayerActivity);
        document.removeEventListener('keypress', updatePlayerActivity);
        document.removeEventListener('mousemove', updatePlayerActivity);
        window.__activityListenersSetup = false;
    }
    
    if (roomListener) {
        FirebaseUtils.stopListening(roomListener);
        roomListener = null;
    }
    
    if (playerListener) {
        FirebaseUtils.stopListening(playerListener);
        playerListener = null;
    }
    
    // Remover listener de todos os jogadores
    if (currentRoom) {
        FirebaseUtils.database.ref(`rooms/${currentRoom}/players`).off();
    }
    
    currentRoom = null;
    currentPlayer = null;
    currentPhase = null;
    // Não limpa localStorage aqui; isso é responsabilidade de showStartScreen()
}

// ===== DISTRIBUIÇÃO DE PAPÉIS =====
async function distributeRoles(room, chosenImpostorsIds = null) {
    try {
        const players = Object.entries(room.players || {});
        const playerCount = players.length;
        
        let impostorCount;
        if (room.impostorMode === 'auto') {
            const base = Math.floor(playerCount / 4);
            impostorCount = Math.random() < 0.5 ? base : base + 1;
            impostorCount = Math.max(1, Math.min(impostorCount, playerCount - 2));
        } else {
            impostorCount = room.impostorCount;
        }
        
        // Embaralhar jogadores de forma justa (Fisher-Yates)
        const shuffledPlayers = [...players];
        for (let i = shuffledPlayers.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffledPlayers[i], shuffledPlayers[j]] = [shuffledPlayers[j], shuffledPlayers[i]];
        }
        
        // Distribuir papéis
        if (Array.isArray(chosenImpostorsIds) && chosenImpostorsIds.length > 0) {
            // Garantir que não excede o limite configurado
            const limit = impostorCount;
            const selected = chosenImpostorsIds.slice(0, limit);
            const selectedSet = new Set(selected);
            for (const [playerId] of players) {
                const role = selectedSet.has(playerId) ? 'impostor' : 'innocent';
                await FirebaseUtils.updatePlayer(currentRoom, playerId, { role });
            }
        } else {
            for (let i = 0; i < shuffledPlayers.length; i++) {
                const [playerId] = shuffledPlayers[i];
                const role = i < impostorCount ? 'impostor' : 'innocent';
                await FirebaseUtils.updatePlayer(currentRoom, playerId, { role });
            }
        }
        
        // Salvar ordem de turno aleatória para respostas sequenciais
        const turnOrder = shuffledPlayers.map(([playerId]) => playerId);
        await FirebaseUtils.database.ref(`rooms/${currentRoom}/gameState/turnOrder`).set(turnOrder);
        
        console.log(`Distribuídos ${impostorCount} impostores entre ${playerCount} jogadores`);
        
    } catch (error) {
        console.error('Erro ao distribuir papéis:', error);
    }
}

// ===== EXPOSIÇÃO DE FUNÇÕES GLOBAIS =====
window.showStartScreen = showStartScreen;
window.showCreateRoom = showCreateRoom;
window.showJoinRoom = showJoinRoom;
window.startGame = startGame;
window.submitAnswer = submitAnswer;
window.restartGame = restartGame;
window.revealImpostors = revealImpostors;
window.closeImpostorsModal = closeImpostorsModal;
window.removePlayer = removePlayer; 
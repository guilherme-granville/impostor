// ===== CONFIGURAÇÃO DO FIREBASE =====

// Configuração do Firebase (substitua pelas suas credenciais)
const firebaseConfig = {
    apiKey: "AIzaSyCc8PRGWIfiK_GFuRC1xHqSUpw9ZDQVdGY",
    authDomain: "o-impostor-9986b.firebaseapp.com",
    databaseURL: "https://o-impostor-9986b-default-rtdb.firebaseio.com",
    projectId: "o-impostor-9986b",
    storageBucket: "o-impostor-9986b.firebasestorage.app",
    messagingSenderId: "854433084239",
    appId: "1:854433084239:web:dfae6928933b44bd5f4b3a",
    measurementId: "G-JY5PHV7XLM"
};

// Inicializar Firebase
firebase.initializeApp(firebaseConfig);

// Referência para o banco de dados
const database = firebase.database();

// ===== FUNÇÕES DE UTILIDADE DO FIREBASE =====

// Gerar código de sala aleatório
function generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 6; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

// Verificar se uma sala existe
async function roomExists(roomCode) {
    try {
        const snapshot = await database.ref(`rooms/${roomCode}`).once('value');
        return snapshot.exists();
    } catch (error) {
        console.error('Erro ao verificar sala:', error);
        return false;
    }
}

// Criar nova sala
async function createRoom(roomData) {
    try {
        const roomCode = generateRoomCode();
        
        // Verificar se o código já existe (muito improvável, mas por segurança)
        let attempts = 0;
        let finalRoomCode = roomCode;
        while (await roomExists(finalRoomCode) && attempts < 10) {
            finalRoomCode = generateRoomCode();
            attempts++;
        }
        
        if (attempts >= 10) {
            throw new Error('Não foi possível gerar um código único para a sala');
        }
        
        // Criar a sala no Firebase
        await database.ref(`rooms/${finalRoomCode}`).set({
            ...roomData,
            createdAt: Date.now(),
            status: 'waiting',
            players: {},
            gameState: null
        });
        
        return finalRoomCode;
    } catch (error) {
        console.error('Erro ao criar sala:', error);
        throw error;
    }
}

// Entrar em uma sala
async function joinRoom(roomCode, playerName) {
    try {
        const roomRef = database.ref(`rooms/${roomCode}`);
        const snapshot = await roomRef.once('value');
        
        if (!snapshot.exists()) {
            throw new Error('Sala não encontrada');
        }
        
        const room = snapshot.val();
        
        // Verificar se a sala está cheia
        const playerCount = Object.keys(room.players || {}).length;
        if (playerCount >= room.maxPlayers) {
            throw new Error('Sala cheia');
        }
        
        // Verificar se o nome já existe
        const existingPlayers = Object.values(room.players || {});
        if (existingPlayers.some(player => player.name === playerName)) {
            throw new Error('Nome já existe na sala');
        }
        
        // Adicionar jogador
        const playerId = generatePlayerId();
        await roomRef.child(`players/${playerId}`).set({
            name: playerName,
            joinedAt: Date.now(),
            isHost: playerCount === 0, // Primeiro jogador é o host
            isEliminated: false,
            role: null,
            answer: null,
            vote: null
        });
        
        return playerId;
    } catch (error) {
        console.error('Erro ao entrar na sala:', error);
        throw error;
    }
}

// Gerar ID único para jogador
function generatePlayerId() {
    return 'player_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Escutar mudanças em uma sala
function listenToRoom(roomCode, callback) {
    const roomRef = database.ref(`rooms/${roomCode}`);
    return roomRef.on('value', (snapshot) => {
        if (snapshot.exists()) {
            callback(snapshot.val());
        } else {
            callback(null);
        }
    });
}

// Escutar mudanças em um jogador específico
function listenToPlayer(roomCode, playerId, callback) {
    const playerRef = database.ref(`rooms/${roomCode}/players/${playerId}`);
    return playerRef.on('value', (snapshot) => {
        if (snapshot.exists()) {
            callback(snapshot.val());
        } else {
            callback(null);
        }
    });
}

// Atualizar dados da sala
async function updateRoom(roomCode, updates) {
    try {
        await database.ref(`rooms/${roomCode}`).update(updates);
    } catch (error) {
        console.error('Erro ao atualizar sala:', error);
        throw error;
    }
}

// Atualizar dados de um jogador
async function updatePlayer(roomCode, playerId, updates) {
    try {
        await database.ref(`rooms/${roomCode}/players/${playerId}`).update(updates);
    } catch (error) {
        console.error('Erro ao atualizar jogador:', error);
        throw error;
    }
}

// Remover jogador da sala
async function removePlayer(roomCode, playerId) {
    try {
        await database.ref(`rooms/${roomCode}/players/${playerId}`).remove();
    } catch (error) {
        console.error('Erro ao remover jogador:', error);
        throw error;
    }
}

// Deletar sala
async function deleteRoom(roomCode) {
    try {
        await database.ref(`rooms/${roomCode}`).remove();
    } catch (error) {
        console.error('Erro ao deletar sala:', error);
        throw error;
    }
}

// Parar de escutar mudanças
function stopListening(listener) {
    if (listener) {
        database.ref().off('value', listener);
    }
}

// ===== EXPORTAÇÃO DAS FUNÇÕES =====
window.FirebaseUtils = {
    generateRoomCode,
    roomExists,
    createRoom,
    joinRoom,
    generatePlayerId,
    listenToRoom,
    listenToPlayer,
    updateRoom,
    updatePlayer,
    removePlayer,
    deleteRoom,
    stopListening,
    database
}; 
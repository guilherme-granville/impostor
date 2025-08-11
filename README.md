# 🎮 O Impostor - Jogo de Dedução Social

Um jogo de dedução social inspirado em "Among Us" onde jogadores devem descobrir quem são os impostores através de respostas a temas específicos.

## ✨ Novas Funcionalidades Implementadas

### 🔍 Script para Revelar Impostores
- **Botão "Ver Impostores"**: O host pode clicar para ver quem são os impostores em qualquer momento
- **Modal Informativo**: Exibe a lista de impostores em uma janela modal elegante
- **Acesso Restrito**: Apenas o host pode acessar esta funcionalidade

### ⚡ Respostas em Tempo Real
- **Exibição Imediata**: As respostas aparecem instantaneamente quando enviadas
- **Indicador Visual**: Respostas novas são destacadas com animação e indicador "🆕 Nova resposta!"
- **Confirmação de Envio**: Notificação visual quando a resposta é enviada com sucesso

### 👥 Gerenciamento de Jogadores
- **Botão Remover**: O host pode remover jogadores da sala com confirmação
- **Status Online/Offline**: Indicação visual do status de conexão dos jogadores
- **Remoção Automática**: Jogadores offline há mais de 1 minuto são removidos automaticamente
- **Verificação de Presença**: Sistema que monitora a atividade dos jogadores

### ⏱️ Tempos Aumentados
- **Votação**: Agora com opções de 30s, 60s, 90s, 120s, 180s e 240s (padrão: 120s)
- **Discussão**: Opções de 0s, 30s, 60s, 90s, 120s, 180s e 240s (padrão: 120s)
- **Mais Tempo para Decisões**: Jogadores têm mais tempo para analisar e discutir

## 🚀 Como Jogar

### Para o Host:
1. **Criar Sala**: Clique em "Criar Sala" e configure as opções
2. **Gerenciar Jogadores**: 
   - Veja o status online/offline de cada jogador
   - Remova jogadores se necessário usando o botão ❌
   - Use "Ver Impostores" para ver quem são os impostores
3. **Configurar Temas**: Defina os temas para inocentes e impostores
4. **Iniciar Jogo**: Clique em "Iniciar Jogo" quando todos estiverem prontos

### Para os Jogadores:
1. **Entrar na Sala**: Digite o código da sala e seu nome
2. **Receber Tema**: Veja seu tema (inocente ou impostor)
3. **Responder**: Digite uma resposta baseada no seu tema
4. **Analisar**: Veja as respostas de todos os jogadores
5. **Discutir**: Use o tempo de discussão para debater
6. **Votar**: Escolha quem você acha que é o impostor

## 🎯 Objetivo

- **Inocentes**: Descobrir e eliminar todos os impostores
- **Impostores**: Fazer os inocentes votarem em outros jogadores

## 🛠️ Tecnologias Utilizadas

- **Frontend**: HTML5, CSS3, JavaScript (Vanilla)
- **Backend**: Firebase Realtime Database
- **Design**: CSS Grid, Flexbox, Animações CSS
- **Responsividade**: Design mobile-first

## 📱 Funcionalidades Principais

### Sistema de Salas
- Códigos únicos de 6 caracteres
- Configurações personalizáveis
- Suporte a 3-12 jogadores

### Modos de Jogo
- **Automático**: Número de impostores calculado automaticamente
- **Manual**: Host define o número de impostores

### Configurações Avançadas
- Mostrar/ocultar nomes nas respostas
- Revelar papel ao eliminar (sempre/aleatório/nunca)
- Jogadores eliminados veem temas
- Critério de desempate (aleatório/host decide)

### Interface Moderna
- Design cyberpunk com efeitos neon
- Animações suaves e responsivas
- Indicadores visuais claros
- Modo escuro por padrão

## 🔧 Instalação

1. Clone o repositório
2. Configure o Firebase (veja `firebase-config-example.js`)
3. Abra `index.html` no navegador

## 📋 Requisitos

- Navegador moderno com suporte a ES6+
- Conexão com internet (para Firebase)
- Mínimo 3 jogadores para iniciar

## 🎨 Personalização

O jogo é altamente personalizável através do CSS. As variáveis CSS permitem fácil customização de cores, animações e layout.

## 🤝 Contribuição

Contribuições são bem-vindas! Sinta-se à vontade para abrir issues ou pull requests.

## 📄 Licença

Este projeto está sob a licença MIT. 
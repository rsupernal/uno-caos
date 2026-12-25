# UNO Caos

Jogo web inspirado em **Uno** com estética clássica vibrante, jogado contra **1 a 3 robôs** em **4 níveis de dificuldade 100% justos** (`Fácil`, `Médio`, `Difícil` e `Impossível / Mestre`), trazendo **7 cartas especiais inéditas**, compra contínua até encontrar carta jogável, empilhamento (`+2`/`+4`), Modo Torneio (300/500 pontos), efeitos sonoros sintetizados via Web Audio API, guia interativo e estatísticas salvas localmente.

## Jogar online
- **GitHub Pages:** https://rsupernal.github.io/uno-caos/

## Cartas Especiais Inéditas
1. **Escudo Refletor** — reação imediata contra `+2/+4`, `Bomba (+6)` ou `Presente de Grego`, devolvendo o ataque (com suporte a ping-pong).
2. **Bomba Relógio (+6)** — contador de 3 turnos; desarme apenas com `7`, `8` ou `9` da cor ativa ou qualquer Curinga.
3. **Tormenta de Cor** — descarta de uma vez todas as cartas daquela cor da sua mão.
4. **Vórtice (Caos Total)** — recolhe, embaralha e redistribui todas as mãos igualmente.
5. **Presente de Grego** — transfere 1 ou 2 cartas da sua mão para um adversário.
6. **Cadeado de Cor** — tranca a mesa na cor escolhida por 2 rodadas completas.
7. **Espelho (Clonar)** — copia o efeito da última carta especial ativa jogada na rodada.

## Desenvolvimento e Testes
```bash
# Rodar suíte de testes unitários e simulações da IA
node --test tests/engine.test.mjs

# Gerar arquivo HTML único autocontido (100% offline)
node scripts/build-standalone.mjs
```

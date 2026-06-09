'use strict';

// Cartas especiais sempre presentes: "?" (não sei) e "☕" (preciso de pausa)
const SPECIALS = ['?', '☕'];

const DECKS = [
  { id: 'fibonacci', name: 'Fibonacci', cards: ['0', '1', '2', '3', '5', '8', '13', '21', '34', '55', '89'] },
  { id: 'fib-mod', name: 'Fibonacci modificado', cards: ['0', '½', '1', '2', '3', '5', '8', '13', '20', '40', '100'] },
  { id: 'tshirt', name: 'Camisetas', cards: ['PP', 'P', 'M', 'G', 'GG', 'XG'] },
  { id: 'powers2', name: 'Potências de 2', cards: ['0', '1', '2', '4', '8', '16', '32', '64'] },
  { id: 'custom', name: 'Personalizado', cards: null },
];

const MAX_CUSTOM_CARDS = 25;
const MAX_CARD_LEN = 8;

class DeckError extends Error {
  constructor(message) {
    super(message);
    this.code = 'bad_deck';
  }
}

function sanitizeCustomCards(input) {
  if (!Array.isArray(input)) throw new DeckError('Baralho personalizado inválido');
  const seen = new Set();
  const cards = [];
  for (const raw of input) {
    const v = String(raw ?? '').trim().slice(0, MAX_CARD_LEN);
    if (!v || seen.has(v) || SPECIALS.includes(v)) continue;
    seen.add(v);
    cards.push(v);
    if (cards.length >= MAX_CUSTOM_CARDS) break;
  }
  if (cards.length < 2) throw new DeckError('O baralho precisa de pelo menos 2 cartas');
  return cards;
}

// Retorna { cards (com especiais), custom (cartas base se personalizado) }
function resolveDeck(deckId, customCards) {
  if (deckId === 'custom') {
    const custom = sanitizeCustomCards(customCards);
    return { cards: [...custom, ...SPECIALS], custom };
  }
  const deck = DECKS.find((d) => d.id === deckId);
  if (!deck) throw new DeckError('Baralho desconhecido');
  return { cards: [...deck.cards, ...SPECIALS], custom: null };
}

module.exports = { DECKS, SPECIALS, resolveDeck, DeckError };

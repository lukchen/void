// Item 3.31: how alike two names are by their letters alone — what
// resolve_entity uses when there is no embedding service, and alongside it
// for spellings an embedding ranks oddly. Language-neutral (rule 11): no
// word lists, no per-language rules.

export function normalizeName(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
}

function words(text: string): string[] {
  return normalizeName(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

// Adjacent character pairs, each word padded with a space, so scripts
// written without spaces compare by their characters.
function pairs(tokens: string[]): string[] {
  return tokens.flatMap((token) => {
    const characters = [' ', ...token, ' ']
    return characters.slice(1).map((character, i) => characters[i]! + character)
  })
}

// Dice coefficient over multisets: 1 when identical, 0 with nothing shared.
function overlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const remaining = new Map<string, number>()
  for (const item of a) remaining.set(item, (remaining.get(item) ?? 0) + 1)
  let shared = 0
  for (const item of b) {
    const left = remaining.get(item) ?? 0
    if (left > 0) {
      shared++
      remaining.set(item, left - 1)
    }
  }
  return (2 * shared) / (a.length + b.length)
}

export function textSimilarity(a: string, b: string): number {
  if (normalizeName(a) === normalizeName(b)) return 1
  const [wordsA, wordsB] = [words(a), words(b)]
  // Capped below 1: only the same name scores 1.
  return Math.min(0.99, Math.max(overlap(wordsA, wordsB), overlap(pairs(wordsA), pairs(wordsB))))
}

/** Nettoyage des textes avant enregistrement. Le journal ne s'efface pas : tout se joue à l'entrée. */

export const RESUME_MAX = 300
const MASQUE = '[masqué]'

// Formats publics de clés. Le filtre réduit le risque, il ne le supprime pas (§8.5).
const CLES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
]
const AFFECTATION = /((?:mot de passe|password|passwd|pwd|secret|api[_-]?key|cl[ée][_ -]?api|[a-z0-9_]*token|jeton)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi
const ADRESSE = /\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*):[^\s/@]+@/gi

export function masquer(texte: string): string {
  let t = texte
  for (const cle of CLES) t = t.replace(cle, MASQUE)
  t = t.replace(ADRESSE, `$1:${MASQUE}@`)
  // « tokens: 4500 » est un nombre de jetons, pas un secret.
  return t.replace(AFFECTATION, (tout, debut: string, valeur: string) => (/^["']?[\d\s.,]*["']?$/.test(valeur) && /tokens?|jeton/i.test(debut) ? tout : debut + MASQUE))
}

/** Une ligne, sans caractère invisible, de 300 caractères au plus. */
export function enResume(texte: string, max = RESUME_MAX): string {
  // Le zéro couperait la chaîne dans SQLite, les autres casseraient l'affichage.
  const propre = masquer(texte).toWellFormed().replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  const signes = [...propre] // par caractère, comme SQLite : un emoji ne compte pas double
  return signes.length <= max ? propre : signes.slice(0, max - 1).join('').trimEnd() + '…'
}

/** Texte de plusieurs lignes : on garde les retours à la ligne et les tabulations. */
export function enTexte(texte: string): string {
  return masquer(texte).toWellFormed().replaceAll('\r\n', '\n').replace(/[^\P{Cc}\n\t]/gu, '')
}

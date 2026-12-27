/**
 * Suit si l'utilisateur a commencé une phrase dans un terminal, d'après ses propres touches.
 * Tant qu'une phrase est commencée, l'app n'écrit rien : elle partirait mélangée à la sienne.
 *
 * Dans le doute, on répond « oui » : un réveil retardé se rattrape, une phrase gâchée non.
 */

const DEBUT_COLLAGE = '\x1b[200~'
const FIN_COLLAGE = '\x1b[201~'

// Réponses et mouvements que le terminal envoie seul : position, focus, souris, titres, couleurs.
// eslint-disable-next-line no-control-regex
const AUTOMATIQUE = /\x1b\](?:[^\x07\x1b]|\x1b(?!\\))*(?:\x07|\x1b\\)|\x1bP(?:[^\x1b]|\x1b(?!\\))*\x1b\\|\x1b\[(?:[IO]|<[\d;]*[Mm]|M[\s\S]{3}|[?>]?[\d;]*(?:[Rcnu]|\$y|t))/g
// Haut et bas rappellent une ancienne phrase dans la zone de saisie : c'est un brouillon.
// eslint-disable-next-line no-control-regex
const RAPPEL = /\x1b(?:\[|O)[AB]|\x10|\x0e/
// eslint-disable-next-line no-control-regex
const AUTRE_TOUCHE = /\x1b(?:\[[\d;?<>=]*[ -/]*[@-~]|O[@-~]|[^\r\n[O]?)/g

/**
 * Y a-t-il un brouillon après ces touches ? `avant` : la réponse précédente.
 * `ctrlCEfface` : vrai pour Claude Code et Codex. Antigravity garde la phrase (vérifié, 1.6.4) :
 * seul l'envoi, ou le début d'un tour, y termine un brouillon.
 */
export function brouillonApres(avant: boolean, touches: string, ctrlCEfface = true): boolean {
  let brouillon = avant
  let reste = touches
  while (reste !== '') {
    const debut = reste.indexOf(DEBUT_COLLAGE)
    const tape = debut < 0 ? reste : reste.slice(0, debut)
    brouillon = apresFrappe(brouillon, tape, ctrlCEfface)
    if (debut < 0) break
    // Dans un collage, un retour à la ligne est du texte, jamais un envoi.
    const suite = reste.slice(debut + DEBUT_COLLAGE.length)
    const fin = suite.indexOf(FIN_COLLAGE)
    const colle = fin < 0 ? suite : suite.slice(0, fin)
    if (colle !== '') brouillon = true
    reste = fin < 0 ? '' : suite.slice(fin + FIN_COLLAGE.length)
  }
  return brouillon
}

function apresFrappe(avant: boolean, tape: string, ctrlCEfface: boolean): boolean {
  let brouillon = avant
  const touches = tape.replace(AUTOMATIQUE, '')
  // Alt+Entrée et Ctrl+J ajoutent une ligne : Entrée seule envoie, Ctrl+C efface.
  for (const morceau of touches.split(/((?<!\x1b)\r|\x03)/)) {
    if (morceau === '\r' || (morceau === '\x03' && ctrlCEfface)) brouillon = false
    else if (RAPPEL.test(morceau)) brouillon = true
    else {
      const texte = morceau.replaceAll('\x1b\r', '\n').replace(AUTRE_TOUCHE, '')
      // eslint-disable-next-line no-control-regex
      if (/[^\x00-\x09\x0b-\x1f\x7f]/.test(texte)) brouillon = true
    }
  }
  return brouillon
}

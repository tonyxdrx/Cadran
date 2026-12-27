/**
 * « Le projet ne s'arrête jamais en silence » (§7).
 * Bloqué : il reste des étapes, et plus rien ni personne ne va les faire avancer.
 */
import { etatEtape, fenetresOuvertes, type Etape, type EtatProjet } from '../partage/etat.ts'

/** Ce qui bloque chaque étape, ou `null` si quelque chose avance encore ou si tout est fini. */
export function blocage(etat: EtatProjet, maintenant: number, reveilsEnAttente: boolean): string[] | null {
  if (reveilsEnAttente || etat.operations.size > 0 || etat.demandes.size > 0) return null
  const ouvertes = fenetresOuvertes(etat)
  // Un agent figé en plein tour ne fait plus rien avancer.
  if (ouvertes.some((f) => f.tour !== null && !f.muette)) return null
  // Un quota épuisé a une heure de reprise : l'app réveillera l'agent elle-même.
  if (ouvertes.some((f) => f.derniereFin === 'quota' && f.jusqua !== null && f.jusqua > maintenant)) return null
  const restantes = [...etat.etapes.values()].filter((e) => !e.terminee && !e.retiree)
  if (restantes.length === 0) return null
  return restantes.flatMap((e) => cause(etat, e) ?? [])
}

function cause(etat: EtatProjet, etape: Etape): string | null {
  const x = etatEtape(etat, etape.id)!
  const nom = nomEtape(etape)
  switch (x.nom) {
    case 'a_venir':
      if (x.cause?.type === 'prete') return `${nom} est prête : personne ne la fait`
      if (x.cause?.type === 'bloquee_par') return `${nom} dépend d'une étape retirée : relie-la avec modifier_etape`
      return null // elle suit une autre, qui est la vraie cause
    case 'echoue':
      return `${nom} : l'outil de l'agent a signalé une erreur`
    case 'interrompu':
      return etape.rendu?.commit != null && etape.verdict === null && etape.renvoi === null ? `${nom} : son contrôleur s'est arrêté, il en faut un autre` : `${nom} : son agent s'est arrêté, rouvre-la`
    case 'inconnu':
      return `${nom} : l'agent ne répond plus`
    case 'patiente':
      if (x.cause?.type === 'controle') return `${nom} est rendue : il manque un contrôle`
      if (x.cause?.type === 'fusion') return `${nom} est conforme : il reste à la fusionner`
      if (x.cause?.type === 'correction') return `${nom} attend une correction`
      if (x.cause?.type === 'quota') return `${nom} : quota épuisé`
      return `${nom} : l'agent est au repos sans avoir rendu`
    default:
      return null
  }
}

export function nomEtape(e: Pick<Etape, 'code' | 'titre'>): string {
  return e.code === '' ? `« ${e.titre} »` : `${e.code} « ${e.titre} »`
}

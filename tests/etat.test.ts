import { describe, expect, it } from 'vitest'
import { appliquer, ETAT_VIDE, etatEtape, fenetresOuvertes, rejouer, type EtatProjet } from '../src/partage/etat.ts'
import { TYPES_EVENEMENT, valider, type Evenement } from '../src/partage/evenements.ts'
import { chaineMaquette, hasard, Recit, sha } from './aide.ts'

const numeroter = (r: Recit): Evenement[] => r.faits.map((e, i) => ({ ...valider(e), seq: i + 1 }))
const jouer = (r: Recit): EtatProjet => rejouer(numeroter(r))
const nom = (r: Recit, id = 'e'): string => {
  const x = etatEtape(jouer(r), id)
  return x?.cause ? `${x.nom}:${x.cause.type}` : (x?.nom ?? 'absente')
}
const base = (): Recit => new Recit().projet().phase('p', 'P1').etape('p', 'avant', 'Avant').etape('p', 'e', 'Étape', ['avant'])

describe('la chaîne de la maquette', () => {
  const r = chaineMaquette()
  const etat = jouer(r)

  it('donne exactement ce que montre l’écran Canvas', () => {
    expect(etat.anomalies).toBe(0)
    const parPhase = (p: string): string[] => [...etat.etapes.values()].filter((e) => e.phaseId === p).map((e) => etatEtape(etat, e.id)!.nom)
    expect(parPhase('p7')).toEqual(Array(24).fill('termine'))
    expect(parPhase('p7b')).toEqual(Array(3).fill('termine'))
    expect(parPhase('p8')).toEqual(Array(5).fill('termine'))
    expect(parPhase('p9')).toEqual(['termine', 'termine', 'termine', 'attend_toi', 'travaille', 'travaille', ...Array(7).fill('a_venir')])
    expect(fenetresOuvertes(etat).filter((f) => f.role !== 'chef').map((f) => f.id)).toEqual(['@lynx', '@onyx', '@slate', '@raven'])
    expect(etatEtape(etat, 'p95')!.cause).toEqual({ type: 'attend_etapes', etapes: ['p91', 'p92', 'p94'] })
  })

  it('« Rejouer » arrive exactement à l’état en direct, à chaque pas', () => {
    const faits = numeroter(r)
    let direct = ETAT_VIDE
    faits.forEach((e, i) => {
      direct = appliquer(direct, e)
      if (i % 25 === 0) expect(rejouer(faits.slice(0, i + 1))).toEqual(direct)
    })
    expect(direct).toEqual(etat)
  })
})

describe('états d’une étape', () => {
  it.each<[string, Recit, string]>([
    ['attend la précédente', base(), 'a_venir:attend_etapes'],
    ['prête quand la précédente est fusionnée', base().accomplir('avant', '@a', '@b'), 'a_venir:prete'],
    ['pas prête si la précédente est seulement conforme', base().ouvrir('avant', '@a').rendre('avant', '@a').finTour('@a').ouvrir('avant', '@b', 'claude', 'controle').controler('avant', '@b', true), 'a_venir:attend_etapes'],
    ['bloquée si la précédente est retirée', base().dire('etape.retiree', 'toi', {}, { etapeId: 'avant' }), 'a_venir:bloquee_par'],
    ['travaille', base().ouvrir('e', '@a'), 'travaille'],
    ['au repos sans avoir rendu', base().ouvrir('e', '@a').finTour('@a'), 'patiente:repos'],
    ['rendue, attend un contrôle', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a'), 'patiente:controle'],
    ['à corriger', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', false).finTour('@b'), 'patiente:correction'],
    ['conforme, attend la fusion', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', true).finTour('@b'), 'patiente:fusion'],
    ['erreur de l’outil', base().ouvrir('e', '@a').finTour('@a', 'erreur'), 'echoue'],
    ['Échap', base().ouvrir('e', '@a').finTour('@a', 'echap'), 'interrompu'],
    ['quota', base().ouvrir('e', '@a').finTour('@a', 'quota', 99), 'patiente:quota'],
    ['fermée avant d’avoir rendu', base().ouvrir('e', '@a').finTour('@a').fermer('@a', 'morte'), 'interrompu'],
    ['fermée en plein tour', base().ouvrir('e', '@a').fermer('@a', 'app'), 'interrompu'],
    ['agent parti après avoir rendu : rien de cassé', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').fermer('@a', 'morte'), 'patiente:controle'],
    ['contrôleur parti au repos sans verdict', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').finTour('@b').fermer('@b'), 'patiente:controle'],
    ['contrôleur mort en plein contrôle', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').fermer('@b', 'morte'), 'interrompu'],
    ['agent remplacé : l’ancien ne compte plus', base().ouvrir('e', '@a').fermer('@a', 'morte').ouvrir('e', '@c'), 'travaille'],
    ['reprise après une coupure', base().ouvrir('e', '@a').fermer('@a', 'app').dire('reprise', 'toi', {}, { fenetreId: '@a' }), 'patiente:repos'],
    ['muette', base().ouvrir('e', '@a').finTour('@a').dire('fenetre.muette', 'app', {}, { fenetreId: '@a' }), 'inconnu'],
    ['muette, puis un signe de vie', base().ouvrir('e', '@a').finTour('@a').dire('fenetre.muette', 'app', {}, { fenetreId: '@a' }).tour('@a'), 'travaille'],
    ['terminée sans fichier', base().ouvrir('e', '@a').rendre('e', '@a', null), 'termine'],
    ['retirée', base().ouvrir('e', '@a').dire('etape.retiree', 'toi', {}, { etapeId: 'e' }), 'retiree'],
    ['fusion renvoyée par un conflit', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', true).finTour('@b').arreterFusion('e', 'conflit'), 'patiente:correction'],
    ['main a bougé : la fusion sera refaite', base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', true).finTour('@b').arreterFusion('e', 'main_a_bouge'), 'patiente:fusion'],
  ])('%s', (_n, r, attendu) => {
    expect(jouer(r).anomalies).toBe(0)
    expect(nom(r)).toBe(attendu)
  })

  it('un nouveau rendu annule le verdict précédent', () => {
    const r = base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', true).finTour('@b')
    expect(nom(r)).toBe('patiente:fusion')
    expect(nom(r.tour('@a').rendre('e', '@a', sha('autre')).finTour('@a'))).toBe('patiente:controle')
  })

  it('un verdict sur un ancien commit, ou venu de l’auteur, ne vaut rien', () => {
    const r = base().ouvrir('e', '@a').rendre('e', '@a', sha('v2')).finTour('@a')
    expect(jouer(r.controler('e', '@b', true, sha('v1'))).anomalies).toBe(1)
    expect(jouer(r.controler('e', '@a', true, sha('v2'))).anomalies).toBe(2)
    expect(nom(r)).toBe('patiente:controle')
  })

  it('compte ensemble contrôles négatifs, conflits et tests ratés ; Tony remet à zéro', () => {
    const r = base().ouvrir('e', '@a').rendre('e', '@a').finTour('@a').ouvrir('e', '@b', 'claude', 'controle').controler('e', '@b', false)
    r.arreterFusion('e', 'conflit').arreterFusion('e', 'fichiers_de_tony').arreterFusion('e', 'tests')
    expect(jouer(r).etapes.get('e')!.retours).toBe(3)
    r.dire('demande.ouverte', 'app', { demandeId: 'd', genre: 'trois_retours', texte: 't', choix: ['Relancer'] }, { etapeId: 'e' })
    expect(nom(r)).toBe('attend_toi:demande')
    r.dire('demande.repondue', 'toi', { demandeId: 'd', choix: 'Relancer' })
    expect(jouer(r).etapes.get('e')!.retours).toBe(0)
  })

  it('un accord refusé dans le terminal n’envoie rien : la fin du tour le ferme', () => {
    const r = base().ouvrir('e', '@a').dire('demande.ouverte', '@a', { demandeId: 'd', genre: 'accord', texte: 't', choix: ['Autoriser'] }, { fenetreId: '@a' })
    expect(nom(r)).toBe('attend_toi:demande')
    expect(nom(r.finTour('@a', 'echap'))).toBe('interrompu')
  })

  it('rattacher une fenêtre à la bonne étape', () => {
    const r = base().ouvrir('avant', '@a').dire('correction', 'toi', {}, { fenetreId: '@a', etapeId: 'e' })
    expect(nom(r)).toBe('travaille')
    expect(nom(r, 'avant')).toBe('a_venir:prete')
  })

  it('garde les opérations Git commencées, pour les finir au démarrage', () => {
    const r = base().ouvrir('e', '@a').rendre('e', '@a').prevoirFusion('e')
    expect([...jouer(r).operations.values()]).toMatchObject([{ id: 'f-e', nature: 'fusion', etapeId: 'e' }])
  })
})

describe('solidité', () => {
  it('ne modifie jamais un état déjà rendu, et partage ce qui n’a pas changé', () => {
    const faits = numeroter(chaineMaquette())
    const avant = rejouer(faits.slice(0, -1))
    const copie = structuredClone(avant)
    const apres = appliquer(avant, faits.at(-1)!)
    expect(avant).toEqual(copie)
    expect(apres.etapes).toBe(avant.etapes)
    expect(apres.demandes).not.toBe(avant.demandes)
  })

  it('un événement reçu deux fois ne compte qu’une fois', () => {
    const faits = numeroter(chaineMaquette())
    expect(rejouer([...faits, ...faits.slice(-5)])).toEqual(rejouer(faits))
  })

  it('faits au hasard : jamais d’erreur, et direct = rejoué, 300 histoires', () => {
    const modele = chaineMaquette().faits
    expect(new Set(TYPES_EVENEMENT).size).toBeGreaterThan(20)
    for (let g = 1; g <= 300; g++) {
      const h = hasard(g)
      const choisir = <T>(t: readonly T[]): T => t[Math.floor(h() * t.length)]!
      const faits = Array.from({ length: 120 }, (_, i): Evenement => {
        const e = choisir(modele)
        // Repères mélangés : fenêtres absentes, étapes jamais créées, ordre impossible.
        return { ...e, seq: i + 1, ...(e.fenetreId && h() < 0.5 ? { fenetreId: choisir(modele).fenetreId ?? 'x' } : {}), ...(e.etapeId && h() < 0.5 ? { etapeId: choisir(modele).etapeId ?? 'y' } : {}) } as Evenement
      })
      const direct = faits.reduce(appliquer, ETAT_VIDE)
      expect(rejouer(faits)).toEqual(direct)
      for (const id of direct.etapes.keys()) expect(etatEtape(direct, id)).not.toBeNull()
    }
  })
})

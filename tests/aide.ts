import { createHash } from 'node:crypto'
import type { Donnees, Ia, NouvelEvenement, Role, TypeEvenement } from '../src/partage/evenements.ts'

export const sha = (texte: string): string => createHash('sha1').update(texte).digest('hex')

type Reperes = Partial<Pick<NouvelEvenement, 'id' | 'phaseId' | 'etapeId' | 'fenetreId' | 'ia' | 'role' | 'source' | 'resume' | 'a'>>

/** Écrit une histoire de projet, fait par fait. */
export class Recit {
  readonly faits: NouvelEvenement[] = []
  readonly projetId: string
  #a = Date.UTC(2026, 11, 8, 8)
  #n = 0

  constructor(projetId = 'tdeck') {
    this.projetId = projetId
  }

  dire<T extends TypeEvenement>(type: T, acteur: string, donnees: Donnees<T>, r: Reperes = {}): this {
    this.#a += 60_000
    const source = r.source ?? (acteur === 'toi' ? 'toi' : 'constate')
    this.faits.push({ id: `${this.projetId}-${++this.#n}`, a: this.#a, projetId: this.projetId, type, acteur, donnees, ...r, source } as unknown as NouvelEvenement)
    return this
  }

  projet(): this {
    return this.dire('projet.cree', 'toi', { nom: 'TDeck', dossier: 'C:\\Projets\\tdeck', branche: 'main', chef: 'claude' })
  }
  phase(phaseId: string, nom: string): this {
    return this.dire('phase.creee', '@chef', { nom }, { phaseId, source: 'declare' })
  }
  etape(phaseId: string, etapeId: string, titre: string, apres: string[] = [], genre: Donnees<'etape.creee'>['genre'] = 'tache', code = ''): this {
    return this.dire('etape.creee', '@chef', { code, titre, genre, apres, zone: [] }, { phaseId, etapeId, source: 'declare' })
  }
  ouvrir(etapeId: string | undefined, nom: string, ia: Ia = 'codex', role: Role = 'realisation'): this {
    return this.dire('fenetre.ouverte', nom, { dossier: `C:\\t\\${nom.slice(1)}`, outil: ia === 'codex' || ia === 'antigravity' ? ia : 'claude' }, { ...(etapeId ? { etapeId } : {}), fenetreId: nom, ia, role }).tour(nom)
  }
  tour(nom: string): this {
    return this.dire('tour.commence', nom, {}, { fenetreId: nom })
  }
  finTour(nom: string, fin: Donnees<'tour.fini'>['fin'] = 'normale', jusqua?: number): this {
    return this.dire('tour.fini', nom, jusqua === undefined ? { fin } : { fin, jusqua }, { fenetreId: nom })
  }
  rendre(etapeId: string, nom: string, commit: string | null = sha(etapeId), resume = 'Fait'): this {
    return this.dire('etape.rendue', nom, { commit, fichiers: commit ? ['a.ts'] : [], nbFichiers: commit ? 1 : 0 }, { etapeId, fenetreId: nom, source: 'declare', resume })
  }
  controler(etapeId: string, nom: string, conforme: boolean, commit = sha(etapeId)): this {
    return this.dire('controle.rendu', nom, { commit, conforme, corrections: conforme ? [] : ['à revoir'] }, { etapeId, fenetreId: nom, source: 'declare' })
  }
  prevoirFusion(etapeId: string, source = sha(etapeId)): this {
    return this.dire('fusion.prevue', 'app', { operation: `f-${etapeId}`, source, base: sha('base') }, { etapeId })
  }
  arreterFusion(etapeId: string, cause: Donnees<'fusion.arretee'>['cause']): this {
    return this.prevoirFusion(etapeId).dire('fusion.arretee', 'app', { operation: `f-${etapeId}`, cause }, { etapeId })
  }
  fusionner(etapeId: string, source = sha(etapeId)): this {
    return this.prevoirFusion(etapeId, source)
      .dire('fusion.testee', 'app', { operation: `f-${etapeId}`, commit: sha(`m${etapeId}`), resultat: 'reussi' }, { etapeId })
      .dire('travail.fusionne', 'app', { operation: `f-${etapeId}`, source, commit: sha(`m${etapeId}`) }, { etapeId })
  }
  fermer(nom: string, raison: Donnees<'fenetre.fermee'>['raison'] = 'finie'): this {
    return this.dire('fenetre.fermee', raison === 'toi' ? 'toi' : 'app', { raison }, { fenetreId: nom })
  }
  /** Une étape menée jusqu'au bout. */
  accomplir(etapeId: string, realise: string, controle: string, iaR: Ia = 'codex', iaC: Ia = 'antigravity'): this {
    return this.ouvrir(etapeId, realise, iaR).rendre(etapeId, realise).finTour(realise)
      .ouvrir(etapeId, controle, iaC, 'controle').controler(etapeId, controle, true).finTour(controle)
      .fusionner(etapeId).fermer(realise).fermer(controle)
  }
}

/** La chaîne dessinée dans la maquette, de la P7 à la P9 en cours. */
export function chaineMaquette(): Recit {
  const r = new Recit().projet().ouvrir(undefined, '@chef', 'claude', 'chef')
  const suite = (phase: string, nom: string, vagues: string[][]): void => {
    r.phase(phase, nom)
    let avant: string[] = []
    let n = 0
    for (const vague of vagues) {
      const ids = vague.map((titre) => {
        const id = `${phase}-${++n}`
        r.etape(phase, id, titre, avant)
        return id
      })
      ids.forEach((id) => r.accomplir(id, `@r-${id}`, `@c-${id}`))
      avant = ids
    }
    r.dire('phase.terminee', '@chef', {}, { phaseId: phase, source: 'declare' })
  }
  suite('p7', 'P7 Refonte visuelle', [
    ['Polices', 'Palette Prisme'],
    ['Réglages communs', 'Palette Néon', 'Palette Atelier', 'Palette Bento', 'Palette Aurore', 'Animations', 'Logo', 'Bande lumineuse'],
    ['Accueil et Quotas', 'Thème par écran', 'Barre du haut', 'Liste des agents', 'Écran Accueil', 'Écran Grille', 'Écran Focus', 'Écran Canvas'],
    ['Compte à rebours', 'Suivi des jetons', 'Graphiques', 'Panneau Graphify'],
    ['Nom affiché', 'Documentation'],
  ])
  suite('p7b', '7B Finitions', [['Finitions des écrans'], ['Textes français', 'Contrôle visuel']])
  suite('p8', 'P8 Accueil et Full auto', [['Tarifs des modèles', 'Mode Full auto'], ['Accueil enrichi', 'Partage de la charge'], ['Correctif Full auto']])

  r.phase('p9', 'P9 Mise en ligne privée')
  const p9: [string, string, string, string[]][] = [
    ['p90', 'P9-0', 'Finitions restantes', []], ['p93', 'P9-3', 'Infos perso', ['p90']], ['dec', 'Toi', 'Historique neuf ?', ['p93']],
    ['p91', 'P9-1', 'Noms visibles', ['dec']], ['p92', 'P9-2', 'Liens et services', ['dec']], ['p94', 'P9-4', 'Fichiers du dépôt', ['dec']],
    ['p95', 'P9-5', 'README complet', ['p91', 'p92', 'p94']], ['p96', 'P9-6', 'Skills incluses', ['p94']], ['p97', 'P9-7', 'Tests complets', ['p95', 'p96']],
    ['p97b', 'P9-7b', 'Audit installeur', ['p96']], ['go', 'Toi', 'Ton accord final', ['p97', 'p97b']], ['p98', 'P9-8', 'Dépôt privé', ['go']], ['p99', 'P9-9', 'Ménage local', ['p98']],
  ]
  for (const [id, code, titre, apres] of p9) r.etape('p9', id, titre, apres, code === 'Toi' ? 'decision' : 'tache', code)
  r.accomplir('p90', '@dusk', '@koi').accomplir('p93', '@owl', '@moth', 'antigravity', 'codex')
  r.dire('demande.ouverte', '@chef', { demandeId: 'q1', genre: 'question', texte: 'Garder l’ancien historique ?', choix: ['Historique neuf', 'Tout garder'] }, { etapeId: 'dec', source: 'declare' })
  r.dire('demande.repondue', 'toi', { demandeId: 'q1', choix: 'Historique neuf' }, { etapeId: 'dec' })
  r.ouvrir('p91', '@lynx').ouvrir('p92', '@onyx', 'antigravity').ouvrir('p94', '@slate')
  r.rendre('p91', '@lynx', sha('v1')).finTour('@lynx').ouvrir('p91', '@raven', 'codex', 'controle').controler('p91', '@raven', false, sha('v1')).finTour('@raven')
  r.tour('@lynx').dire('demande.ouverte', '@lynx', { demandeId: 'a1', genre: 'accord', texte: 'Remplacer aussi l’ancien nom par « TDeck: » ?', choix: ['Autoriser', 'Toujours autoriser', 'Refuser'] }, { etapeId: 'p91', fenetreId: '@lynx' })
  return r
}

/** Hasard répétable. */
export function hasard(graine: number): () => number {
  let s = graine >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

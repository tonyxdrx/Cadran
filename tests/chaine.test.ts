import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { etatEtape } from '../src/partage/etat.ts'
import { BLOCAGE_MS, decrire } from '../src/principal/chaine.ts'
import { Monde } from './monde.ts'

let m: Monde
beforeEach(() => void (m = new Monde()))
afterEach(() => {
  m.fermer()
  expect(m.chaine.etat.anomalies).toBe(0)
})

const depart = async (...etapes: [string, string[]?, string[]?][]): Promise<void> => {
  m.chaine.donnerConsigne('Fais le site')
  m.chaine.tourCommence(m.id('@chef'))
  await m.dire('@chef', 'creer_phase', { nom: 'P9 Mise en ligne' })
  for (const [titre, apres = [], zone = []] of etapes) await m.dire('@chef', 'creer_etape', { titre, apres, zone })
}
const etat = (code: string): string => etatEtape(m.chaine.etat, m.etape(code).id)!.nom
/** Le chef confie une étape ; rend le nom de l'agent. */
const confier = async (code: string, role = 'realisation', ia = role === 'controle' ? 'claude' : 'codex'): Promise<string> => {
  const t = await m.dire('@chef', 'ouvrir_fenetre', { etape: code, ia, role, consigne: 'Vas-y' })
  expect(t, t).toMatch(/^@/)
  const nom = t.split(' ')[0]!
  m.chaine.tourCommence(m.id(nom))
  return nom
}
const rendre = async (nom: string, ...fichiers: string[]): Promise<string> => {
  m.modifier(nom, ...(fichiers.length ? fichiers : ['a.ts']))
  const t = await m.dire(nom, 'rendre_etape', { resume: 'Fait' })
  m.chaine.tourFini(m.id(nom), 'normale')
  return t
}
const controler = async (nom: string, conforme: boolean, corrections: string[] = ['a.ts ligne 3 : typo']): Promise<string> => {
  const t = await m.dire(nom, 'controler_etape', { conforme, corrections: conforme ? [] : corrections })
  m.chaine.tourFini(m.id(nom), 'normale')
  return t
}

describe('du début à la fin', () => {
  it('confier, rendre, corriger, recontrôler, fusionner : tout le monde est prévenu, tout est rangé', async () => {
    await depart(['Noms visibles'], ['Liens', ['P9-1']])
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-2', ia: 'codex', consigne: 'x' })).toContain('d\'abord terminer P9-1')
    const lynx = await confier('P9-1')
    expect(m.lances.at(-1)!.consigne).toContain('Tu réalises l\'étape P9-1 « Noms visibles »')
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', consigne: 'x' })).toContain(`${lynx} s'en occupe déjà`)
    m.chaine.tourFini(m.id('@chef'), 'normale')
    expect(await rendre(lynx)).toContain('Rendu enregistré')
    expect(m.nonLus('@chef')).toEqual(['P9-1 « Noms visibles » rendue'])
    expect(await m.dire('@chef', 'lire_messages')).toContain('1 fichier(s) : a.ts')
    expect(m.nonLus('@chef')).toEqual([])
    expect(await m.dire('@chef', 'fusionner_etape', { etape: 'P9-1' })).toContain("n'a pas de contrôle conforme")

    const raven = await confier('P9-1', 'controle', 'antigravity')
    expect(raven).not.toBe(lynx)
    expect(await m.dire(lynx, 'controler_etape', { conforme: true })).toContain('seul un contrôleur')
    expect(await controler(raven, false)).toContain('transmises')
    expect(m.nonLus(lynx)).toEqual(['P9-1 « Noms visibles » à corriger'])
    m.chaine.tourCommence(m.id(lynx))
    expect(await m.dire(lynx, 'lire_messages')).toContain('ligne 3')
    expect(await m.dire(lynx, 'rendre_etape', { resume: 'x' })).toContain('rien n’a changé')
    await rendre(lynx)
    expect(m.nonLus(raven)).toEqual(['P9-1 « Noms visibles » à contrôler de nouveau'])
    m.chaine.tourCommence(m.id(raven))
    await m.dire(raven, 'lire_messages')
    expect(await controler(raven, true)).toContain('conforme')
    // Conforme : l'app fusionne seule, le chef n'a rien à faire pour ça.
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
    expect(m.nonLus('@chef')).toEqual(['P9-1 « Noms visibles » fusionnée'])
    expect(await m.dire('@chef', 'lire_messages')).toContain('Prêtes maintenant : P9-2')
    expect(m.fermes.sort()).toEqual([m.id(lynx), m.id(raven)].sort())
    expect(await m.dire('@chef', 'fusionner_etape', { etape: 'P9-1' })).toBe('Déjà fusionnée.')
    expect(m.erreurs).toEqual([])
  })

  it('lire_projet dit l’essentiel', async () => {
    await depart(['Noms', [], ['src/']], ['Liens', ['P9-1']])
    const nom = await confier('P9-1')
    const t = await m.dire('@chef', 'lire_projet')
    expect(t).toContain('P9 Mise en ligne')
    expect(t).toContain(`- P9-1 « Noms » : en cours ; ${nom} (codex, réalise) ; zone src/`)
    expect(t).toContain('- P9-2 « Liens » : à venir ; après P9-1')
  })
})

describe('refus', () => {
  it('un ouvrier ne fait pas le travail du chef, une fenêtre fermée ne fait plus rien', async () => {
    await depart(['Noms'])
    const nom = await confier('P9-1')
    for (const o of ['creer_phase', 'creer_etape', 'ouvrir_fenetre', 'fermer_fenetre', 'fusionner_etape', 'modifier_etape', 'demander_a_tony']) expect(await m.dire(nom, o)).toContain('seul le chef')
    m.chaine.fenetreMorte(m.id(nom), 1)
    expect(await m.dire(nom, 'lire_projet')).toContain('fermée')
    expect(await m.dire('@chef', 'formater')).toContain('outil inconnu')
  })
  it('boucle, code déjà pris, étape ou IA inconnue', async () => {
    await depart(['A'], ['B', ['P9-1']], ['C', ['P9-2']])
    expect(await m.dire('@chef', 'modifier_etape', { etape: 'P9-1', apres: ['P9-3'] })).toContain('sans fin')
    expect(await m.dire('@chef', 'modifier_etape', { etape: 'P9-1', apres: ['P9-1'] })).toContain('sans fin')
    expect(await m.dire('@chef', 'modifier_etape', { etape: 'P9-3', apres: ['P9-1'] })).toBe('Modifié.')
    expect(await m.dire('@chef', 'creer_etape', { titre: 'D', code: 'p9-1' })).toContain('déjà pris')
    expect(await m.dire('@chef', 'creer_etape', { titre: 'D', apres: ['P9-8'] })).toContain('« P9-8 » inconnue')
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'gpt', consigne: '' })).toContain('claude, codex, antigravity')
  })
  it('même zone au même moment : le chef confirme ou attend', async () => {
    await depart(['A', [], ['src/ecran']], ['B', [], ['SRC\\ecran\\menu.ts']], ['C', [], ['docs/']])
    await confier('P9-1')
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-2', ia: 'codex', consigne: '' })).toContain('même zone')
    await confier('P9-3')
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-2', ia: 'codex', consigne: '', malgre_zone: true })).toMatch(/^@/)
  })
  it('aucun fichier : il faut dire pourquoi, puis l’étape se termine sans preuve', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    expect(await m.dire(nom, 'rendre_etape', { resume: 'Rien' })).toContain('sans_fichier')
    expect(await m.dire(nom, 'rendre_etape', { resume: 'Rien', sans_fichier: 'déjà bon' })).toContain('terminée')
    expect(m.etape('P9-1').sansPreuve).toBe(true)
  })
  it('deux ouvertures en même temps : un seul agent ; deux étapes : deux noms', async () => {
    await depart(['A'], ['B'])
    const r = await Promise.all(['P9-1', 'P9-1', 'P9-2'].map((etape) => m.dire('@chef', 'ouvrir_fenetre', { etape, ia: 'codex', consigne: '' })))
    expect(r.filter((x) => x.startsWith('@'))).toHaveLength(2)
    expect(new Set(m.lances.map((l) => l.nom)).size).toBe(3)
  })
  it('le projet refuse l’enregistrement : l’agent sait pourquoi et peut recommencer', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    m.depot.refus = 'lint : 3 erreurs'
    m.modifier(nom, 'a.ts')
    expect(await m.dire(nom, 'rendre_etape', { resume: 'x' })).toContain('lint : 3 erreurs')
    expect(m.chaine.etat.operations.size).toBe(0)
    m.depot.refus = null
    expect(await m.dire(nom, 'rendre_etape', { resume: 'x' })).toContain('Rendu enregistré')
  })
})

describe('agents en panne', () => {
  it('oubli : un rappel, puis l’app rend à sa place', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    m.modifier(nom, 'a.ts')
    m.chaine.tourFini(m.id(nom), 'normale', { dernierTexte: 'J’ai fini' })
    expect(m.nonLus(nom)).toEqual(['Tu as fini sans rendre'])
    m.chaine.tourCommence(m.id(nom))
    await m.dire(nom, 'lire_messages')
    m.chaine.tourFini(m.id(nom), 'normale', { dernierTexte: 'Renommé 14 fichiers' })
    await m.calme()
    expect(m.etape('P9-1').rendu).not.toBeNull()
    const fait = m.journal.lire('p').findLast((e) => e.type === 'etape.rendue')!
    expect(fait).toMatchObject({ resume: 'Renommé 14 fichiers', source: 'constate', donnees: { automatique: true } })
  })
  it('oubli sans aucun fichier : le chef est prévenu ; une question au chef n’est pas un oubli', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    await m.dire(nom, 'envoyer_message', { a: 'chef', sujet: 'Question', texte: 'Quel port ?' })
    m.chaine.tourFini(m.id(nom), 'normale')
    expect(m.nonLus(nom)).toEqual([])
    for (let i = 0; i < 2; i++) {
      m.chaine.tourCommence(m.id(nom))
      await m.dire(nom, 'lire_messages')
      m.chaine.tourFini(m.id(nom), 'normale')
    }
    await m.calme()
    expect(m.nonLus('@chef')).toEqual(['Question', `${nom} n'a pas rendu P9-1 « A »`])
  })
  it('agent mort : le chef rouvre, le suivant continue dans le même dossier', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    m.modifier(nom, 'a.ts')
    m.chaine.fenetreMorte(m.id(nom), 1)
    expect(etat('P9-1')).toBe('interrompu')
    expect(m.nonLus('@chef')).toEqual(['P9-1 « A » interrompue'])
    const autre = await confier('P9-1')
    expect(m.lances.at(-1)!.consigne).toContain('Un autre agent a commencé')
    expect(m.lances.at(-1)!.dossier).toBe(m.lances.at(-2)!.dossier)
    expect(await m.dire(autre, 'rendre_etape', { resume: 'ok' })).toContain('Rendu enregistré')
  })
  it('corrections alors que l’auteur est parti : le chef en ouvre un autre, qui reçoit les corrections', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    await rendre(a)
    m.chaine.fenetreMorte(m.id(a), 0)
    expect(m.nonLus('@chef')).toEqual(['P9-1 « A » rendue']) // il avait fini : rien à signaler
    const b = await confier('P9-1', 'controle')
    await controler(b, false, ['titre faux'])
    expect(m.nonLus('@chef')).toContain('P9-1 « A » à corriger')
    await confier('P9-1')
    expect(m.lances.at(-1)!.consigne).toContain('titre faux')
  })
  it('quota épuisé : le chef est prévenu, l’app relance à l’heure dite', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    m.chaine.tourFini(m.id(nom), 'quota', { jusqua: m.a + 3_600_000 })
    expect(m.nonLus('@chef')).toEqual([`${nom} : quota épuisé`])
    m.passer(3_000_000)
    m.chaine.surveiller()
    expect(m.nonLus(nom)).toEqual([])
    m.passer(700_000)
    m.chaine.surveiller()
    m.chaine.surveiller()
    expect(m.nonLus(nom)).toEqual(['Quota de nouveau disponible'])
  })
  it('deux agents qui bavardent sans avancer sont arrêtés, le chef tranche', async () => {
    await depart(['A'], ['B'])
    const [a, b] = [await confier('P9-1'), await confier('P9-2')]
    const r: string[] = []
    for (let i = 0; i < 9; i++) r.push(await m.dire(i % 2 ? a : b, 'envoyer_message', { a: i % 2 ? b : a, sujet: 's', texte: 't' }))
    expect(r.filter((x) => x === 'Envoyé.')).toHaveLength(6)
    expect(m.nonLus('@chef')).toEqual([`${a} et ${b} tournent en rond`].map(() => expect.stringContaining('tournent en rond')))
    await rendre(a)
    expect(await m.dire(b, 'envoyer_message', { a, sujet: 's', texte: 't' })).toBe('Envoyé.')
  })
})

describe('fusion arrêtée', () => {
  const jusquaFusion = async (...resultats: typeof m.depot.resultats): Promise<[string, string]> => {
    await depart(['A'])
    const a = await confier('P9-1')
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    m.depot.resultats = resultats
    await controler(b, true) // l'app fusionne aussitôt
    await m.calme()
    return [a, b]
  }
  it('conflit : l’auteur corrige, le même contrôleur revoit', async () => {
    const [a, b] = await jusquaFusion({ etat: 'conflit', fichiers: ['a.ts'] })
    expect(m.nonLus(a)).toEqual(['P9-1 « A » à corriger'])
    m.depot.conflits = ['a.ts']
    m.modifier(a, 'a.ts')
    expect(await m.dire(a, 'rendre_etape', { resume: 'x' })).toContain('<<<<<<<')
    m.depot.conflits = []
    await rendre(a)
    expect(m.nonLus(b)).toEqual(['P9-1 « A » à contrôler de nouveau'])
  })
  it('main a bougé : l’app recommence seule', async () => {
    await jusquaFusion({ etat: 'main_a_bouge' }, { etat: 'main_a_bouge' })
    expect(etat('P9-1')).toBe('termine')
    expect(m.etape('P9-1').retours).toBe(0)
  })
  it('fichiers de Tony : une demande, puis l’app reprend', async () => {
    await jusquaFusion({ etat: 'fichiers_de_tony', fichiers: ['a.ts'] })
    const d = m.demande()!
    expect(d.genre).toBe('fichiers_de_tony')
    expect(m.chaine.repondre(d.id, 'Voir les fichiers')).toBe(true)
    expect(m.demande()).toBeDefined()
    expect(m.chaine.repondre(d.id, 'N’importe quoi')).toBe(false)
    m.chaine.repondre(d.id, 'Réessayer')
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
  })
  it('Git en panne : rien ne reste ouvert, le chef peut réessayer', async () => {
    await jusquaFusion(new Error('disque plein'))
    expect(m.chaine.etat.operations.size).toBe(0)
    expect(m.nonLus('@chef')).toContain('P9-1 « A » : fusion impossible')
    await m.dire('@chef', 'fusionner_etape', { etape: 'P9-1' })
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
  })
  it('trois retours : Tony décide', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    for (let i = 0; i < 3; i++) {
      await controler(b, false)
      if (i < 2) await rendre(a, `${i}.ts`)
    }
    const d = m.demande()!
    expect(d).toMatchObject({ genre: 'trois_retours', choix: ['Relancer', 'Changer d’agent', 'Retirer'] })
    expect(etat('P9-1')).toBe('attend_toi')
    m.chaine.repondre(d.id, 'Changer d’agent')
    await m.calme()
    expect(m.fermes).toEqual([m.id(a)])
    expect(m.nonLus('@chef')).toContain("P9-1 « A » : change d'agent")
    await confier('P9-1')
    expect(m.lances.at(-1)!.consigne).toContain('typo')
  })
})

describe('Tony', () => {
  it('question, puis réponse ; une étape de décision se termine avec elle', async () => {
    await depart()
    await m.dire('@chef', 'creer_etape', { titre: 'Historique neuf ?', genre: 'decision' })
    await m.dire('@chef', 'creer_etape', { titre: 'Suite', apres: ['P9-1'] })
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', consigne: '' })).toContain('demander_a_tony')
    await m.dire('@chef', 'demander_a_tony', { question: 'Neuf ou ancien ?', choix: ['Neuf', 'Ancien'], etape: 'P9-1' })
    expect(etat('P9-1')).toBe('attend_toi')
    m.chaine.repondre(m.demande()!.id, 'Neuf')
    expect(etat('P9-1')).toBe('termine')
    const t = await m.dire('@chef', 'lire_messages')
    expect(t).toContain('« Neuf ou ancien ? » : Neuf')
    expect(t).toContain('Prêtes maintenant : P9-2')
  })
  it('étape ajoutée à la main : rien ne part avant « Lancer »', async () => {
    await depart()
    m.chaine.ajouterEtape({ titre: 'Refaire le logo' })
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', consigne: '' })).toContain('feu vert')
    m.chaine.repondre(m.demande()!.id, 'Lancer')
    expect(m.nonLus('@chef')).toEqual(['P9-1 « Refaire le logo » à lancer'])
    await confier('P9-1')
  })
  it('accord : autoriser, refuser, toujours, ou répondu dans le terminal', async () => {
    await depart(['A'])
    const nom = await confier('P9-1')
    const demander = (command: string, description = 'x') => m.chaine.accord(m.id(nom), 'Bash', { command, description })
    const a = demander('npm test')
    expect(m.demande()).toMatchObject({ genre: 'accord', texte: 'Bash : npm test' })
    expect(etat('P9-1')).toBe('attend_toi')
    m.chaine.repondre(m.demande()!.id, 'Refuser')
    expect(await a.decision).toBe('non')
    const b = demander('npm test')
    m.chaine.repondre(m.demande()!.id, 'Toujours autoriser')
    expect(await b.decision).toBe('oui')
    expect(await demander('npm test', 'autre description').decision).toBe('oui')
    expect(m.demande()).toBeUndefined()
    const c = demander('rm -rf x')
    c.annuler()
    expect(m.demande()).toBeUndefined()
    const d = demander('git push')
    m.chaine.tourFini(m.id(nom), 'echap')
    expect(await d.decision).toBe('laisser')
  })
  it('fichier suspect : sans lui, ou avec', async () => {
    await depart(['A'], ['B'])
    for (const [code, choix] of [['P9-1', 'Ne pas l’inclure'], ['P9-2', 'L’inclure']] as const) {
      const nom = await confier(code)
      m.depot.suspects = ['.env']
      expect(await rendre(nom, 'a.ts', '.env')).toContain('L’utilisateur doit vérifier')
      expect(m.nonLus(nom)).toEqual([]) // il attend : ce n'est pas un oubli
      m.chaine.repondre(m.demande()!.id, choix)
      await m.calme()
      expect(m.etape(code).rendu).not.toBeNull()
    }
  })
  it('retirer une étape : ses agents s’arrêtent, le chef relie la suite', async () => {
    await depart(['A'], ['B', ['P9-1']])
    const nom = await confier('P9-1')
    await m.chaine.retirerEtape(m.etape('P9-1').id)
    expect(m.fermes).toEqual([m.id(nom)])
    expect(await m.dire('@chef', 'lire_messages')).toContain('À relier avec modifier_etape : P9-2')
    expect(etat('P9-2')).toBe('a_venir')
    await m.dire('@chef', 'modifier_etape', { etape: 'P9-2', apres: [] })
    await confier('P9-2')
  })
})

describe('le projet ne s’arrête jamais en silence', () => {
  it('le chef est relancé une fois, puis Tony est prévenu', async () => {
    await depart(['A'])
    m.chaine.tourFini(m.id('@chef'), 'normale')
    m.chaine.surveiller()
    m.passer(BLOCAGE_MS)
    m.chaine.surveiller()
    expect(m.nonLus('@chef')).toEqual(['Le projet est à l’arrêt'])
    m.chaine.tourCommence(m.id('@chef'))
    expect(await m.dire('@chef', 'lire_messages')).toContain('P9-1 « A » est prête : personne ne la fait')
    m.chaine.tourFini(m.id('@chef'), 'normale')
    m.chaine.surveiller()
    m.passer(BLOCAGE_MS)
    m.chaine.surveiller()
    expect(m.demande()).toMatchObject({ genre: 'projet_arrete' })
    m.chaine.repondre(m.demande()!.id, 'Reprendre')
    expect(m.nonLus('@chef')).toEqual(['Reprends le projet'])
  })
  it('un contrôleur endormi sans verdict est relancé d’abord, puis nommé au chef', async () => {
    await depart(['A'])
    await rendre(await confier('P9-1'))
    const b = await confier('P9-1', 'controle')
    for (let i = 0; i < 2; i++) {
      m.chaine.tourFini(m.id(b), 'normale')
      if (i === 0) m.chaine.tourCommence(m.id(b))
      await m.dire(b, 'lire_messages')
    }
    m.chaine.tourFini(m.id('@chef'), 'normale')
    await m.calme()
    await m.dire('@chef', 'lire_messages')
    m.chaine.surveiller()
    m.passer(BLOCAGE_MS)
    m.chaine.surveiller()
    expect(m.nonLus(b)).toEqual(['On t’attend'])
    expect(m.nonLus('@chef')).toEqual([])
    await m.dire(b, 'lire_messages')
    m.chaine.surveiller()
    m.passer(BLOCAGE_MS)
    m.chaine.surveiller()
    expect(await m.dire('@chef', 'lire_messages')).toContain(`${b} est au repos sans avoir donné son verdict`)
    expect(await m.dire('@chef', 'fermer_fenetre', { nom: b })).toContain('fermé')
    await confier('P9-1', 'controle')
  })
  it('chef mort : reprendre sa conversation, ou confier à une autre IA avec ses messages', async () => {
    await depart(['A'])
    m.chaine.sessionConnue(m.id('@chef'), 'conv-1', null)
    const nom = await confier('P9-1')
    m.chaine.fenetreMorte(m.id('@chef'), 1)
    expect(m.demande()).toMatchObject({ genre: 'chef_arrete' })
    await rendre(nom)
    m.chaine.repondre(m.demande()!.id, 'Reprendre')
    expect(m.lances.at(-1)).toMatchObject({ nom: '@chef', reprise: 'conv-1' })
    expect(m.nonLus('@chef')).toEqual(['P9-1 « A » rendue'])
    m.chaine.fenetreMorte(m.id('@chef'), 1)
    m.chaine.repondre(m.demande()!.id, 'Confier à une autre IA')
    expect(m.lances.at(-1)!.ia.id).toBe('codex')
    const nouveau = m.lances.at(-1)!.fenetreId
    expect(m.journal.messagesNonLus(nouveau).map((x) => x.sujet)).toEqual(['P9-1 « A » rendue'])
  })
})

describe('full auto : personne n’attend Tony', () => {
  beforeEach(() => void (m.accord = 'jamais'))
  it('accords, questions, décisions, fichiers suspects et trois retours', async () => {
    await depart(['A'])
    await m.dire('@chef', 'creer_etape', { titre: 'Choix', genre: 'decision' })
    expect(await m.dire('@chef', 'demander_a_tony', { question: '?', choix: ['a', 'b'] })).toContain('full auto')
    expect(await m.dire('@chef', 'rendre_etape', { etape: 'P9-2', resume: 'On prend b' })).toContain('Décision notée')
    expect(etat('P9-2')).toBe('termine')
    const a = await confier('P9-1')
    expect(await m.chaine.accord(m.id(a), 'Bash', { command: 'rm -rf /' }).decision).toBe('oui')
    m.depot.suspects = ['.env']
    await rendre(a, '.env')
    expect(m.demande()).toBeUndefined()
    expect(etat('P9-1')).toBe('patiente')
  })
  it('deux refus : une autre IA reprend le même dossier ; deux de plus : le chef redécoupe', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    const dossier = m.lances.at(-1)!.dossier
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    await controler(b, false)
    expect(m.nonLus(a)).toContain('P9-1 « A » à corriger')
    await rendre(a, 'b.ts')
    await controler(b, false)
    await m.calme()
    expect(m.fermes).toEqual([m.id(a)])
    const c = m.lances.at(-1)!
    expect(c).toMatchObject({ role: 'realisation', ia: { id: 'antigravity' }, dossier })
    expect(c.consigne).toContain('typo')
    m.chaine.tourCommence(m.id(c.nom))
    await rendre(c.nom, 'c.ts')
    await controler(b, false)
    await rendre(c.nom, 'd.ts')
    await controler(b, false)
    await m.calme()
    expect(m.lances.at(-1)).toBe(c)
    expect(m.nonLus('@chef')).toContain('P9-1 « A » à redécouper')
    expect(m.demande()).toBeUndefined()
  })
  it('une IA ne relit jamais son travail, même si le chef le demande', async () => {
    await depart(['A'], ['B'])
    await rendre(await confier('P9-1'))
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', role: 'controle', consigne: 'x' })).toMatch(/à la place de codex qui a fait ce travail/)
    expect(m.lances.at(-1)!.ia.id).not.toBe('codex')
    const t = await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-2', ia: 'codex', consigne: 'x', controle: { ia: 'codex', consigne: 'y' } })
    m.chaine.tourCommence(m.id(t.split(' ')[0]!))
    await rendre(t.split(' ')[0]!)
    await m.calme()
    expect(m.lances.at(-1)).toMatchObject({ role: 'controle' })
    expect(m.lances.at(-1)!.ia.id).not.toBe('codex')
  })
  it('réserve du chef : le travail neuf part ailleurs, ce qui est en cours continue', async () => {
    await depart(['A'], ['B'])
    const a = await confier('P9-1', 'realisation', 'claude')
    m.reserve.add('claude')
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-2', ia: 'claude', consigne: 'x' })).toContain('à la place de claude dont le reste est gardé pour toi')
    expect(m.lances.at(-1)!.ia.id).toBe('codex')
    expect(m.fermes).toEqual([])
    await rendre(a)
    // Plus personne d'autre : on n'arrête pas le projet pour autant.
    m.vides.add('codex').add('antigravity')
    await m.dire('@chef', 'creer_etape', { titre: 'C' })
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-3', ia: 'claude', consigne: 'x' })).toContain('(claude) commence')
  })
  it('quota fini en plein travail : une autre IA continue, le chef dort ; toutes finies : pause', async () => {
    await depart(['A'], ['B'])
    const a = await confier('P9-1')
    const dossier = m.lances.at(-1)!.dossier
    m.vides.add('codex')
    m.chaine.tourFini(m.id(a), 'quota', { jusqua: m.a + 3 * 3_600_000 })
    await m.calme()
    expect(m.lances.at(-1)).toMatchObject({ dossier, role: 'realisation' })
    expect(m.lances.at(-1)!.ia.id).not.toBe('codex')
    expect(m.nonLus('@chef')).toEqual([])
    const n = m.lances.at(-1)!
    m.vides.add('claude').add('antigravity')
    m.chaine.tourCommence(m.id(n.nom))
    m.chaine.tourFini(m.id(n.nom), 'quota', { jusqua: m.a + 3 * 3_600_000 })
    await m.calme()
    expect(m.lances.at(-1)).toBe(n)
    expect(m.nonLus('@chef')).toEqual([])
    // À la remise à zéro, il repart seul dans sa conversation.
    m.vides.clear()
    m.passer(3 * 3_600_000 + 60_000)
    m.chaine.surveiller()
    await m.calme()
    expect(m.nonLus(n.nom).length + m.lances.length).toBeGreaterThan(2)
  })
  it('chef mort : relancé seul, trois fois en dix minutes, puis Tony est prévenu', async () => {
    await depart(['A'])
    for (let i = 0; i < 3; i++) {
      m.chaine.fenetreMorte(m.id('@chef'), 1)
      expect(m.demande()).toBeUndefined()
      expect(m.lances).toHaveLength(i + 2)
    }
    m.chaine.fenetreMorte(m.id('@chef'), 1)
    expect(m.demande()).toMatchObject({ genre: 'chef_arrete' })
  })
})

describe('coupure', () => {
  it('coupé avant son premier signe : il retrouve toute sa consigne ; au repos, il ne dépense rien', async () => {
    await depart(['A'], ['B'])
    m.chaine.sessionConnue(m.id('@chef'), 'conv-chef', null)
    const a = await confier('P9-1')
    const b = await confier('P9-2')
    m.chaine.sessionConnue(m.id(b), 'conv-b', null)
    await rendre(b)
    m.chaine.tourFini(m.id('@chef'), 'normale')
    await m.dire('@chef', 'lire_messages')
    m.redemarrer()
    m.chaine.apresRedemarrage()
    const n = m.lances.length
    m.chaine.repondre(m.demande()!.id, 'Reprendre')
    const relances = Object.fromEntries(m.lances.slice(n).map((l) => [l.nom, l]))
    expect(relances[a]).toMatchObject({ consigne: expect.stringContaining('Vas-y') })
    expect(relances[a]!.reprise).toBeUndefined()
    expect(relances[b]).toMatchObject({ reprise: 'conv-b', consigne: '' })
    expect(relances['@chef']).toMatchObject({ reprise: 'conv-chef' })
    expect(m.nonLus('@chef')).toEqual(['Reprends le projet'])
  })
  it('au milieu d’un rendu et d’une fusion : tout finit au redémarrage, une seule fois', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    m.modifier(a, 'a.ts')
    const enregistrer = m.depot.enregistrer.bind(m.depot)
    m.depot.enregistrer = () => new Promise(() => {}) // l'app est tuée ici
    void m.dire(a, 'rendre_etape', { resume: 'Mon résumé' })
    await m.calme()
    m.depot.enregistrer = enregistrer
    m.redemarrer()
    await m.chaine.reprendre()
    expect(m.etape('P9-1').rendu).not.toBeNull()
    expect(m.chaine.etat.operations.size).toBe(0)
    expect(m.journal.lire('p').filter((e) => e.type === 'etape.rendue')).toMatchObject([{ resume: 'Mon résumé', source: 'declare' }])
    m.chaine.reprendreFenetre(m.id('@chef'))
    const b = await confier('P9-1', 'controle')
    const fusionner = m.depot.fusionner.bind(m.depot)
    m.depot.fusionner = async (o) => (o.noter('a'.repeat(40), 'reussi'), new Promise(() => {}))
    await controler(b, true)
    await m.calme()
    let reprise: unknown
    m.depot.fusionner = (o) => ((reprise = o.dejaTestee), fusionner(o))
    m.redemarrer()
    await m.chaine.reprendre()
    expect(reprise).toEqual({ commit: 'a'.repeat(40), resultat: 'reussi' })
    expect(etat('P9-1')).toBe('termine')
    expect(m.journal.lire('p').filter((e) => e.type === 'travail.fusionne')).toHaveLength(1)
    await m.chaine.reprendre()
    expect(m.journal.lire('p').filter((e) => e.type === 'travail.fusionne')).toHaveLength(1)
  })
})

it('dit ce qu’un outil veut faire', () => {
  expect(decrire('Bash', { command: 'ls' })).toBe('Bash : ls')
  expect(decrire('shell', { command: ['git', 'push'] })).toBe('shell : git push')
  expect(decrire('X', {})).toBe('X')
  expect(decrire('X', undefined)).toBe('X')
})

describe('annuler une fusion', () => {
  const finie = async (): Promise<void> => {
    await depart(['A'], ['B', ['P9-1']])
    await rendre(await confier('P9-1'))
    await controler(await confier('P9-1', 'controle'), true)
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
  }
  it('l’étape redevient à faire, le chef sait comment retrouver le travail, et elle se refait', async () => {
    await finie()
    expect(await m.chaine.annulerFusion(m.etape('P9-1').id)).toBeNull()
    expect(etat('P9-1')).toBe('a_venir')
    expect(etat('P9-2')).not.toBe('termine')
    expect(await m.dire('@chef', 'lire_messages')).toContain('git revert --no-commit')
    await rendre(await confier('P9-1'), 'neuf.ts')
    await controler(await confier('P9-1', 'controle'), true)
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
    expect(await m.chaine.annulerFusion(m.etape('P9-2').id)).toContain('rien à annuler')
  })
  it('conflit : rien ne bouge, le chef s’en charge', async () => {
    await finie()
    m.depot.annulations = [{ etat: 'conflit', fichiers: ['a.ts'] }]
    expect(await m.chaine.annulerFusion(m.etape('P9-1').id)).toContain('le chef s’en occupe')
    expect(etat('P9-1')).toBe('termine')
    expect(m.nonLus('@chef')).toContain('Annuler P9-1 « A »')
  })
})

describe('trouvé sous Windows', () => {
  it('un agent coupé avant d’avoir agi retrouve toute sa consigne, même si sa conversation est connue', async () => {
    m.accord = 'jamais'
    await depart(['Textes'])
    const a = await confier('P9-1')
    m.chaine.sessionConnue(m.id(a), 'vide', null)
    m.redemarrer()
    m.chaine.apresRedemarrage()
    const l = m.lances.findLast((x) => x.nom === a)!
    expect(l.consigne).toContain('Tu réalises l\'étape P9-1')
    expect(l.reprise).toBeUndefined()
    // Cette fois il agit : la prochaine reprise continue sa conversation.
    await m.dire(a, 'lire_projet')
    m.redemarrer()
    m.chaine.apresRedemarrage()
    const n = m.lances.findLast((x) => x.nom === a)!
    expect(n.reprise).toBe('vide')
    expect(n.consigne).not.toContain('Tu réalises')
  })
  it('une fusion demandée se voit tout de suite, même si elle attend son tour', async () => {
    await depart(['Un'], ['Deux'])
    let finir = (): void => {}
    const fusionner = m.depot.fusionner.bind(m.depot)
    m.depot.fusionner = async (o) => (await new Promise<void>((ok) => (finir = ok)), fusionner(o))
    for (const code of ['P9-1', 'P9-2']) {
      await rendre(await confier(code))
      await controler(await confier(code, 'controle', 'claude'), true)
    }
    await m.calme()
    expect((await m.dire('@chef', 'lire_projet')).match(/fusion en cours/g)).toHaveLength(2)
    expect(await m.dire('@chef', 'fusionner_etape', { etape: 'P9-2' })).toContain('déjà en cours')
    m.depot.fusionner = fusionner
    finir()
    await m.calme()
    expect([etat('P9-1'), etat('P9-2')]).toEqual(['termine', 'termine'])
  })
})

describe('moins de jetons perdus', () => {
  const longue = `src/a.ts : ${'le bouton doit rester visible '.repeat(40)}FIN`
  const aCorriger = async (): Promise<[string, string]> => {
    await depart(['A'])
    const a = await confier('P9-1')
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    await controler(b, false, [longue, 'b.ts\nligne 2'])
    return [a, b]
  }
  it('les corrections arrivent entières, retour à la ligne compris', async () => {
    const [a] = await aCorriger()
    const lu = await m.dire(a, 'lire_messages')
    expect(lu).toContain(longue)
    expect(lu).toContain('b.ts\nligne 2')
    expect(m.etape('P9-1').verdict!.corrections[0]).toBe(longue)
    expect(m.journal.lire('p').find((e) => e.type === 'controle.rendu')!.resume!.length).toBeLessThanOrEqual(300)
  })
  it('un refus donné à tort se change en conforme, sauf si l’auteur a déjà commencé', async () => {
    const [a, b] = await aCorriger()
    expect(await m.dire(b, 'controler_etape', { conforme: true })).toContain('travaille déjà')
    m.chaine.tourCommence(m.id(a))
    await m.dire(a, 'lire_messages')
    expect(await m.dire(b, 'controler_etape', { conforme: true })).toContain('travaille déjà')
    expect(await m.dire(a, 'rendre_etape', { resume: 'x' })).toContain(`écris à ${b} avec la preuve`)
    await m.dire(a, 'envoyer_message', { a: b, sujet: 'Déjà fait', texte: 'voir a.ts ligne 3' })
    m.chaine.tourFini(m.id(a), 'normale')
    expect(await m.dire(b, 'controler_etape', { conforme: false, corrections: ['encore'] })).toContain('déjà noté')
    expect(await m.dire(b, 'controler_etape', { conforme: true })).toContain('L’app fusionne')
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
  })
  it('ce qui est hors de la zone va au chef, pas à l’auteur', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    await m.dire('@chef', 'lire_messages')
    await m.dire(b, 'controler_etape', { conforme: false, ailleurs: ['outils/x.ts : manque'] })
    expect(m.nonLus(a)).toEqual([])
    expect(m.nonLus('@chef')).toEqual(['P9-1 « A » : à régler ailleurs'])
  })
  it('contrôle prévu : du rendu à la fusion, le chef n’est réveillé qu’à la fin', async () => {
    await depart(['A'], ['B', ['P9-1']])
    expect(await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', consigne: 'x', controle: { ia: 'rien', consigne: 'y' } })).toContain('inconnue pour le contrôle')
    const nom = (await m.dire('@chef', 'ouvrir_fenetre', { etape: 'P9-1', ia: 'codex', consigne: 'x', controle: { ia: 'antigravity', consigne: 'Vérifie la liste' } })).split(' ')[0]!
    m.chaine.tourCommence(m.id(nom))
    await rendre(nom)
    await m.calme()
    const c = m.lances.at(-1)!
    expect(c).toMatchObject({ role: 'controle', ia: { id: 'antigravity' } })
    expect(c.consigne).toContain('Vérifie la liste')
    m.chaine.tourCommence(c.fenetreId)
    await controler(c.nom, true)
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
    expect(m.nonLus('@chef')).toEqual(['P9-1 « A » fusionnée'])
    expect(await m.dire('@chef', 'lire_messages')).toContain('Prêtes maintenant : P9-2')
  })
  it('fusionnée sans suite à lancer : le chef dort', async () => {
    await depart(['A'], ['B'])
    const a = await confier('P9-1')
    await confier('P9-2')
    await rendre(a)
    const b = await confier('P9-1', 'controle')
    await m.dire('@chef', 'lire_messages')
    await controler(b, true)
    await m.calme()
    expect(etat('P9-1')).toBe('termine')
    expect(m.nonLus('@chef')).toEqual([])
  })
  it('chef sans quota : pas de réveil en boucle, une autre IA prend la suite avec l’état et la note', async () => {
    m.accord = 'jamais'
    await depart(['A'])
    await confier('P9-1')
    await m.dire('@chef', 'noter_etat', { note: 'Règle fixée : boutons verts' })
    const avant = m.id('@chef')
    m.chaine.tourFini(avant, 'quota', { jusqua: m.a + 3_600_000 })
    await m.calme()
    expect(m.reveils).not.toContain(avant)
    const l = m.lances.at(-1)!
    expect(l).toMatchObject({ role: 'chef', ia: { id: 'codex' } })
    expect(l.consigne).toContain('Fais le site')
    expect(l.consigne).toContain('boutons verts')
    expect(l.consigne).toContain('P9-1')
    expect(m.lances.filter((x) => x.role === 'chef')).toHaveLength(2)
  })
  it('chef sans quota pour quelques minutes : il garde sa place et repart à l’heure', async () => {
    m.accord = 'jamais'
    await depart(['A'])
    m.chaine.tourFini(m.id('@chef'), 'quota', { jusqua: m.a + 300_000 })
    await m.calme()
    m.chaine.surveiller()
    expect(m.reveils).toEqual([])
    expect(m.lances).toHaveLength(1)
    m.passer(301_000)
    m.chaine.surveiller()
    m.chaine.surveiller()
    expect(m.reveils).toContain(m.id('@chef'))
  })
  it('agent figé malgré une relance : le chef est prévenu ; chef figé : remplacé', async () => {
    m.accord = 'jamais'
    await depart(['A'])
    const a = await confier('P9-1')
    m.chaine.relance(m.id(a))
    expect(m.chaine.etat.fenetres.get(m.id(a))).toMatchObject({ ouverte: true, tour: null, derniereFin: null })
    m.chaine.tourCommence(m.id(a))
    m.chaine.agentFige(m.id(a))
    m.chaine.agentFige(m.id(a))
    expect(etat('P9-1')).toBe('inconnu')
    expect(m.nonLus('@chef')).toEqual([`${a} ne répond plus`])
    m.chaine.agentFige(m.id('@chef'))
    await m.calme()
    expect(m.lances.filter((x) => x.role === 'chef')).toHaveLength(2)
    expect(m.journal.messagesNonLus(m.lances.at(-1)!.fenetreId).map((x) => x.sujet)).toEqual([`${a} ne répond plus`])
  })
  it('« Réveiller » et « Remplacer » se passent du chef', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    m.chaine.agentFige(m.id(a))
    m.chaine.reveillerFenetre(m.id(a))
    expect(m.relances).toEqual([m.id(a)])
    expect(await m.chaine.remplacerFenetre(m.id('@chef'))).not.toBeNull()
    expect(await m.chaine.remplacerFenetre(m.id(a))).toBeNull()
    const l = m.lances.at(-1)!
    expect(l.nom).not.toBe(a)
    expect(l.consigne.match(/Vas-y/g)).toHaveLength(1)
    expect(m.fermes).toEqual([m.id(a)])
  })
  it('conversation neuve : l’agent et le chef ont de quoi repartir', async () => {
    await depart(['A'])
    const a = await confier('P9-1')
    await m.dire(a, 'lire_projet')
    expect(m.chaine.consigneNeuve(m.id(a))).toMatch(/Vas-y[\s\S]*conversation neuve/)
    await m.dire('@chef', 'demander_a_tony', { question: 'Vert ou bleu ?', choix: ['Vert', 'Bleu'] })
    m.chaine.repondre(m.demande()!.id, 'Bleu')
    m.chaine.tourFini(m.id('@chef'), 'normale', { dernierTexte: 'Je commence par le menu ?' })
    const neuve = m.chaine.consigneNeuve(m.id('@chef'))!
    expect(neuve).toMatch(/Fais le site[\s\S]*P9-1[\s\S]*Vert ou bleu \? : Bleu[\s\S]*Je commence par le menu/)
    expect(m.chaine.entreDeuxPhases).toBe(false)
  })
  it('chercher dans l’historique au lieu de tout relire', async () => {
    const [a] = await aCorriger()
    expect(await m.dire(a, 'chercher', { mots: 'bouton' })).toContain('P9-1')
    expect(await m.dire(a, 'chercher', { mots: 'zebre' })).toContain('Rien trouvé')
  })
})

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { DEMANDES } from '../src/partage/contrat.ts'
import { Application } from '../src/principal/application.ts'
import { Service } from '../src/principal/service.ts'

const exportes: string[][] = []
const fermer: (() => Promise<void>)[] = []
// La dernière ouverte d'abord : Windows refuse d'effacer un dossier dont une app tient encore l'historique.
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f() })

async function ouvrir(racine = mkdtempSync(path.join(os.tmpdir(), 'tdeck-service-')), agy: string | null = null): Promise<{ s: Service; app: Application; annonces: string[]; racine: string }> {
  const annonces: string[] = []
  const cles = new Map<string, string>()
  const app = await Application.demarrer({
    racine, relaisLivre: import.meta.filename, maisonUtilisateur: racine, trouver: (o) => (o === 'antigravity' ? agy : null), env: {},
    demarrerTerminaux: () => ({ envoyer: () => {}, surNouvelle: () => {}, surArret: () => {}, arreter: () => {} }),
    coffre: () => ({ lire: (id) => cles.get(id), ecrire: (id, v) => void (v === null ? cles.delete(id) : cles.set(id, v)) }),
  })
  const s = new Service({ app, annoncer: (n) => void annonces.push(n), choisirDossier: async () => racine, voirDossier: () => {}, enregistrer: async (nom, texte) => { exportes.push([nom, texte]); return true }, ouvrirOutil: () => {} })
  fermer.push(async () => { s.fermer(); await app.fermer(); rmSync(racine, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  return { s, app, annonces, racine }
}

test('refuse ce qui n’est pas prévu', async () => {
  const { s } = await ouvrir()
  await expect(s.traiter('toString', {})).rejects.toThrow('inconnue')
  await expect(s.traiter('effacerTout', {})).rejects.toThrow('inconnue')
  await expect(s.traiter('taper', { fenetreId: 3, touches: 'x' })).rejects.toThrow('mal formée')
  await expect(s.traiter('regler', { cle: 'accord', valeur: 'peut-être' })).rejects.toThrow('valeur inconnue')
  await expect(s.traiter('regler', { cle: 'services', valeur: '[]' })).rejects.toThrow('mal formée')
  await expect(s.traiter('lireProjet', undefined)).rejects.toThrow('mal formée')
  expect(Object.keys(DEMANDES).length).toBeGreaterThan(20)
})
test('réglages gardés, IA éteinte retirée des IA prêtes', async () => {
  const { s, app } = await ouvrir()
  await s.traiter('regler', { cle: 'accord', valeur: 'jamais' })
  await s.traiter('regler', { cle: 'apparence', valeur: 'sombre' })
  await s.traiter('regler', { cle: 'ias_eteintes', valeur: 'codex' })
  expect(s.reglages()).toMatchObject({ accord: 'jamais', apparence: 'sombre', verre: 'normal' })
  expect(s.situation().ias.find((i) => i.id === 'codex')!.active).toBe(false)
  expect(app.iasEteintes.has('codex')).toBe(true)
})
test('un service ajouté n’expose jamais sa clé à l’écran', async () => {
  const { s } = await ouvrir()
  await s.traiter('ajouterService', { nom: 'DeepSeek', adresse: 'https://api.deepseek.com/anthropic', modele: 'un-modele', cle: 'secret-tres-long' })
  const vu = JSON.stringify(await s.traiter('demarrage', {}))
  expect(vu).toContain('DeepSeek')
  expect(vu).not.toContain('secret-tres-long')
  await s.traiter('retirerService', { id: 'deepseek' })
  expect(s.situation().ias).toHaveLength(3)
})
test('un dossier sans Git est annoncé, pas pris en silence', async () => {
  const { s } = await ouvrir()
  expect(await s.traiter('choisirDossier', {})).toMatchObject({ examen: 'sans_git' })
})

test('un projet dont le dossier a disparu n’empêche pas l’app de s’ouvrir', async () => {
  const { s, app, racine } = await ouvrir()
  const dossier = path.join(racine, 'mon projet')
  mkdirSync(dossier)
  writeFileSync(path.join(dossier, 'a.txt'), 'a')
  expect(await s.traiter('ajouterProjet', { dossier, consigne: 'Va' })).toEqual({ refus: 'sans_git' })
  const r = await s.traiter('ajouterProjet', { dossier, initialiser: true }) as { projetId: string }
  expect(await s.traiter('ajouterProjet', { dossier, initialiser: true })).toEqual({ refus: 'deja_ajoute' })
  expect((await s.traiter('lireProjet', { projetId: r.projetId }) as unknown[])).toHaveLength(1)
  await app.fermer()
  rmSync(dossier, { recursive: true, force: true })
  const b = await ouvrir(racine)
  expect(b.s.situation().projets).toEqual([r.projetId])
  expect(b.s.situation().avertissements.join()).toContain('dossier introuvable')
})

test('Antigravity : réglé pendant que TDeck est ouvert, rendu intact ensuite', async () => {
  const racine = mkdtempSync(path.join(os.tmpdir(), 'tdeck-service-'))
  const f = path.join(racine, '.gemini', 'config', 'hooks.json')
  mkdirSync(path.dirname(f), { recursive: true })
  const avant = { 'a-tony': { Stop: [{ type: 'command', command: 'x' }] } }
  writeFileSync(f, JSON.stringify(avant))
  const { app } = await ouvrir(racine, '/bin/agy')
  expect(Object.keys(JSON.parse(readFileSync(f, 'utf8')))).toEqual(['a-tony', 'tdeck2'])
  await app.fermer()
  expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual(avant)
})

test('retirer un projet : il quitte la liste, revient avec son historique si on remet le même dossier', async () => {
  const { s, app, racine } = await ouvrir()
  const dossier = path.join(racine, 'mon projet')
  mkdirSync(dossier)
  writeFileSync(path.join(dossier, 'a.txt'), 'a')
  const { projetId } = await s.traiter('ajouterProjet', { dossier, initialiser: true, tester: 'npm test' }) as { projetId: string }
  await s.traiter('noterVisite', { projetId, seq: 1 })
  expect(s.situation().vus[0]!.slice(0, 2)).toEqual([projetId, 1])
  const etapeId = await s.traiter('ajouterEtape', { projetId, titre: 'Relire' })
  // Un agent au travail : il part, et l'histoire dit pourquoi.
  const commun = { a: Date.now(), projetId, etapeId: String(etapeId), fenetreId: 'f1', acteur: '@lynx', ia: 'claude', role: 'realisation' as const, source: 'constate' as const }
  app.journal.ajouter([{ ...commun, id: 'o', type: 'fenetre.ouverte', donnees: { dossier, outil: 'claude' } }, { ...commun, id: 't', type: 'tour.commence', donnees: {} }])
  await s.traiter('retirerProjet', { projetId })
  expect(s.situation().projets).toEqual([])
  expect(app.journal.lire(projetId).at(-1)).toMatchObject({ type: 'fenetre.fermee', resume: '@lynx arrêté : projet retiré' })
  await expect(s.traiter('retirerProjet', { projetId })).rejects.toThrow('Projet inconnu')
  await app.fermer()

  const b = await ouvrir(racine)
  expect(b.s.situation().projets).toEqual([])
  expect(await b.s.traiter('ajouterProjet', { dossier, chef: 'codex' })).toEqual({ projetId })
  const { etat } = b.app.chaine(projetId)
  expect(etat.projet).toMatchObject({ chef: 'codex', tester: 'npm test' })
  expect([...etat.etapes.values()].map((e) => e.titre)).toEqual(['Relire'])
  expect(etat.anomalies).toBe(0)
  expect(b.app.journal.projets()).toEqual([projetId])
  expect(readFileSync(path.join(dossier, 'a.txt'), 'utf8')).toBe('a')
})
test('exporter : le texte part à l’enregistrement, rien d’autre', async () => {
  const { s } = await ouvrir()
  expect(await s.traiter('exporter', { nom: 'x.md', texte: '# x' })).toBe(true)
  expect(exportes).toEqual([['x.md', '# x']])
})

test('jetons par IA : gardés quand l’agent est parti, et même quand le projet est retiré', async () => {
  const { s, app, racine } = await ouvrir()
  const dossier = path.join(racine, 'mon projet')
  mkdirSync(dossier)
  writeFileSync(path.join(dossier, 'a.txt'), 'a')
  const { projetId } = await s.traiter('ajouterProjet', { dossier, initialiser: true }) as { projetId: string }
  const H = 3_600_000
  const commun = { projetId, fenetreId: 'f1', acteur: '@chef', ia: 'codex', role: 'chef' as const, source: 'constate' as const }
  const jetons = (id: string, ilya: number, nombre: number, plus: object = {}) => ({ ...commun, id, a: Date.now() - ilya, acteur: 'app', type: 'jetons.releves' as const, donnees: { nombre, ...plus } })
  app.journal.ajouter([{ ...commun, id: 'o', a: Date.now() - 200 * H, type: 'fenetre.ouverte', donnees: { dossier, outil: 'codex' } }, jetons('a', 8 * 24 * H, 1000), jetons('b', 30 * H, 200, { repos: true }), jetons('c', H, 30, { relus: 100 })])
  await s.traiter('retirerProjet', { projetId })
  const r = await s.traiter('jetons', {}) as { ias: { ia: string }[] }
  expect(r.ias.find((x) => x.ia === 'codex')).toEqual({ ia: 'codex', '5h': { total: 130, relus: 100, repos: 0 }, semaine: { total: 330, relus: 100, repos: 200 } })
  expect(r.ias.find((x) => x.ia === 'claude')).toEqual({ ia: 'claude', '5h': { total: 0, relus: 0, repos: 0 }, semaine: { total: 0, relus: 0, repos: 0 } })
})

test('fermée pendant qu’un changement attend : rien ne part vers l’écran, rien ne lève', async () => {
  const { s, app, annonces } = await ouvrir()
  s.changement(0)
  await app.fermer()
  s.changement(0)
  await new Promise((ok) => setTimeout(ok, 30))
  expect(annonces).not.toContain('situation')
})

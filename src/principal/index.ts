/** Point d'entrée de l'app installée : une fenêtre, une seule app à la fois, et le lien avec l'écran. */
import { appendFileSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, Notification, protocol, safeStorage, shell } from 'electron'
import type { Annonces } from '../partage/contrat.ts'
import type { Evenement } from '../partage/evenements.ts'
import { Application, type Coffre } from './application.ts'
import { ouvrirConsole } from './console.ts'
import { demarrerTerminaux } from './processus-electron.ts'
import { Service } from './service.ts'

const ICI = import.meta.dirname
const RELAIS = process.platform === 'win32' ? 'relais.exe' : 'relais'
const ECRAN = path.join(ICI, 'ecran')
const ADRESSE = 'tdeck://app/index.html'
const FONDS = { clair: '#e8edf2', sombre: '#11171d' } as const
const ENCRES = { clair: '#15202b', sombre: '#e9eef3' } as const

// Un autre dossier pour les essais : jamais les données utilisateur.
const racine = argument('--donnees') ?? path.join(process.env['LOCALAPPDATA'] ?? app.getPath('appData'), 'tdeck2')
app.setPath('userData', path.join(racine, 'ecran'))
app.setAppUserModelId('fr.cadran.app')
protocol.registerSchemesAsPrivileged([{ scheme: 'tdeck', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let fenetre: BrowserWindow | null = null
let noyau: Application | null = null
let service: Service | null = null
let sortie = false

process.on('uncaughtException', noterErreur)
process.on('unhandledRejection', noterErreur)

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', montrer)
  app.on('window-all-closed', () => void quitter())
  app.on('before-quit', (e) => {
    if (sortie) return
    e.preventDefault()
    void quitter()
  })
  void app.whenReady().then(demarrer).catch((e: unknown) => {
    noterErreur(e)
    dialog.showErrorBox('Cadran ne peut pas démarrer', (e as Error).message)
    sortie = true
    app.exit(1)
  })
}

async function demarrer(): Promise<void> {
  // L'écran ne lit que ses propres fichiers.
  protocol.handle('tdeck', (demande) => {
    const fichier = path.normalize(path.join(ECRAN, decodeURIComponent(new URL(demande.url).pathname)))
    if (!fichier.startsWith(ECRAN + path.sep)) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(fichier).href)
  })
  const n = await Application.demarrer({
    racine,
    relaisLivre: app.isPackaged ? path.join(process.resourcesPath, RELAIS) : path.join(app.getAppPath(), 'relais', RELAIS),
    skillsLivres: app.isPackaged ? path.join(process.resourcesPath, 'skills') : path.join(app.getAppPath(), 'skills'),
    demarrerTerminaux: () => demarrerTerminaux(path.join(ICI, 'terminaux.js')),
    coffre: (journal): Coffre => ({
      lire: (id) => {
        const v = journal.reglage(`cle:${id}`)
        return v ? safeStorage.decryptString(Buffer.from(v, 'base64')) : undefined
      },
      ecrire: (id, valeur) => journal.regler(`cle:${id}`, valeur === null ? '' : safeStorage.encryptString(valeur).toString('base64')),
    }),
    surFaits: (faits) => {
      annoncer('faits', faits)
      for (const f of faits) {
        if (f.type === 'demande.ouverte') alerter(f, f.acteur.startsWith('@') ? `${f.acteur} attend ta réponse` : 'Cadran attend ta réponse', f.donnees.texte)
        if (f.type === 'fenetre.muette') alerter(f, 'Un agent ne répond plus', `Cadran n’a pas réussi à le remettre en route. Regarde son terminal : il pose peut-être une question.`)
      }
    },
    surTexte: (id, texte, numero) => service?.texte(id, texte, numero),
    surChangement: () => service?.changement(),
    surActivite: () => service?.changement(400),
    surErreur: noterErreur,
  })
  noyau = n
  service = new Service({
    app: n, annoncer,
    choisirDossier: async () => {
      const r = await dialog.showOpenDialog(fenetre!, { properties: ['openDirectory', 'createDirectory'], title: 'Choisir un dossier' })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    voirDossier: (dossier) => void shell.openPath(dossier),
    enregistrer: async (nom, texte) => {
      const r = await dialog.showSaveDialog(fenetre!, { title: 'Exporter l’historique', defaultPath: path.join(app.getPath('documents'), nom.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').trim()), filters: [{ name: 'Texte', extensions: ['md'] }] })
      if (r.canceled || !r.filePath) return false
      writeFileSync(r.filePath, texte)
      return true
    },
    ouvrirOutil: (outil) => {
      const o = n.outilSeul(outil)
      if (o === null) return
      ouvrirConsole(n.relais, o)?.on('error', noterErreur)
    },
  })
  ipcMain.handle('demander', (e, nom: unknown, arguments_: unknown) => {
    if (e.senderFrame?.url.startsWith('tdeck://app/') !== true) throw new Error('Refusé')
    const reponse = service!.traiter(String(nom), arguments_)
    if (nom === 'regler') void reponse.then(habiller)
    return reponse
  })
  ouvrirFenetre()
  void n.releverQuotas()
}

function ouvrirFenetre(): void {
  const { apparence } = service!.reglages()
  nativeTheme.themeSource = apparence === 'sombre' ? 'dark' : 'light'
  const f = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1180, minHeight: 720, show: false, title: 'Cadran', backgroundColor: FONDS[apparence],
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: ENCRES[apparence], height: 32 },
    webPreferences: { preload: path.join(ICI, 'pont.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  })
  fenetre = f
  f.removeMenu()
  f.once('ready-to-show', () => {
    f.maximize()
    f.show()
  })
  // Aucun lien ne remplace l'app ; une adresse web s'ouvre dans le navigateur de l'utilisateur.
  f.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  f.webContents.on('will-navigate', (e) => e.preventDefault())
  f.webContents.session.setPermissionRequestHandler((_w, permission, suite) => suite(permission === 'clipboard-sanitized-write' || permission === 'fullscreen'))
  // L'écran tombe seul : les agents, eux, continuent. On le rouvre.
  let dernierArret = 0
  f.webContents.on('render-process-gone', (_e, d) => {
    noterErreur(new Error(`Écran arrêté : ${d.reason}`))
    // Deux fois de suite : le rouvrir encore ne servirait à rien.
    if (d.reason !== 'clean-exit' && Date.now() - dernierArret > 10_000) f.webContents.reload()
    dernierArret = Date.now()
  })
  f.on('close', (e) => {
    if (sortie) return
    e.preventDefault()
    void quitter()
  })
  // Windows s'éteint : ne pas le retenir avec une question. L'historique est déjà sur le disque.
  f.on('query-session-end', () => (sortie = true))
  f.on('session-end', () => void noyau?.fermer().catch(noterErreur))
  f.on('closed', () => (fenetre = null))
  void f.loadURL(ADRESSE)
}

/** La barre de titre suit l'apparence choisie. */
function habiller(): void {
  const { apparence } = service!.reglages()
  nativeTheme.themeSource = apparence === 'sombre' ? 'dark' : 'light'
  fenetre?.setBackgroundColor(FONDS[apparence])
  if (process.platform === 'win32') fenetre?.setTitleBarOverlay({ color: '#00000000', symbolColor: ENCRES[apparence], height: 32 })
}

function annoncer<N extends keyof Annonces>(nom: N, valeur: Annonces[N]): void {
  if (fenetre !== null && !fenetre.isDestroyed()) fenetre.webContents.send(nom, valeur)
}

function montrer(): void {
  if (fenetre === null) return
  if (fenetre.isMinimized()) fenetre.restore()
  fenetre.show()
  fenetre.focus()
}

/** Une alerte Windows quand un agent attend l'utilisateur, seulement s'il ne regarde pas déjà TDeck. */
function alerter(f: Evenement, title: string, body: string): void {
  if (fenetre?.isFocused() || service?.reglages().alerte !== 'oui' || !Notification.isSupported()) return
  const n = new Notification({ title, body: body.slice(0, 200) })
  n.on('click', () => {
    montrer()
    annoncer('montrer', { projetId: f.projetId, fenetreId: f.fenetreId ?? null, etapeId: f.etapeId ?? null })
  })
  n.show()
}

let quitte: Promise<void> | null = null
function quitter(): Promise<void> {
  quitte ??= (async () => {
    const n = noyau?.enTravail ?? 0
    if (n > 0 && fenetre !== null) {
      const { response } = await dialog.showMessageBox(fenetre, {
        type: 'question', message: n > 1 ? `${n} agents travaillent` : 'Un agent travaille', detail: 'Ils s’arrêtent avec Cadran et pourront reprendre au prochain démarrage.',
        buttons: ['Quitter', 'Rester'], defaultId: 0, cancelId: 1, noLink: true,
      })
      if (response === 1) {
        quitte = null
        return
      }
    }
    sortie = true
    service?.fermer()
    fenetre?.hide()
    // Un outil bloqué ne doit pas empêcher de quitter : le relais ferme tout quand l'app disparaît.
    await Promise.race([noyau?.fermer(), new Promise((ok) => setTimeout(ok, 15_000))]).catch(noterErreur)
    app.exit(0)
  })()
  return quitte
}

function noterErreur(e: unknown): void {
  try {
    const dossier = path.join(racine, 'journaux')
    const fichier = path.join(dossier, 'erreurs.log')
    mkdirSync(dossier, { recursive: true })
    if ((statSync(fichier, { throwIfNoEntry: false })?.size ?? 0) > 2_000_000) renameSync(fichier, `${fichier}.ancien`)
    appendFileSync(fichier, `${new Date().toISOString()} ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`)
  } catch {
    // Disque plein ou dossier interdit : rien de mieux à faire.
  }
}

function argument(nom: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`${nom}=`))?.slice(nom.length + 1)
}

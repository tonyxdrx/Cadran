/**
 * L'écoute locale : les alertes des outils et les outils donnés aux agents (protocole MCP).
 *
 * Seulement sur 127.0.0.1, et chaque fenêtre a son propre jeton : c'est lui qui dit qui parle.
 * Le serveur MCP est réduit à ce qui sert ici, sans état : une demande, une réponse.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const TAILLE_MAX = 16 << 20
const VERSIONS_MCP = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export interface ReponseOutil {
  readonly texte: string
  readonly refus?: true
  readonly apresEnvoi?: () => void
}

/** Une fenêtre vue par l'écoute. */
export interface Interlocuteur {
  outils: () => { name: string; description: string; inputSchema: unknown }[]
  appeler: (nom: string, arguments_: unknown) => Promise<ReponseOutil>
  /** Rend le corps de la réponse, tel que l'outil l'attend. `parti` : l'outil n'attend plus. */
  alerte: (outil: string, brut: unknown, parti: AbortSignal) => Promise<string>
}

interface Requete { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

export class Ecoute {
  readonly #serveur: http.Server
  readonly #trouver: (jeton: string) => Interlocuteur | undefined
  readonly #surErreur: (e: unknown) => void

  private constructor(trouver: (jeton: string) => Interlocuteur | undefined, surErreur: (e: unknown) => void) {
    this.#trouver = trouver
    this.#surErreur = surErreur
    this.#serveur = http.createServer((q, r) => void this.#traiter(q, r))
    // Un accord peut attendre l'utilisateur longtemps : pas de délai côté serveur.
    this.#serveur.requestTimeout = 0
    this.#serveur.timeout = 0
  }

  static async ouvrir(trouver: (jeton: string) => Interlocuteur | undefined, surErreur: (e: unknown) => void = console.error): Promise<Ecoute> {
    const e = new Ecoute(trouver, surErreur)
    await new Promise<void>((ok, non) => {
      e.#serveur.once('error', non)
      e.#serveur.listen(0, '127.0.0.1', ok)
    })
    e.#serveur.on('error', surErreur)
    return e
  }

  get port(): number {
    return (this.#serveur.address() as AddressInfo).port
  }

  fermer(): void {
    this.#serveur.close()
    this.#serveur.closeAllConnections()
  }

  async #traiter(q: http.IncomingMessage, r: http.ServerResponse): Promise<void> {
    const parti = new AbortController()
    r.on('close', () => parti.abort())
    r.on('error', () => {}) // l'outil est parti avant la fin de la réponse
    const repondre = (code: number, corps = ''): void => {
      if (r.destroyed || r.writableEnded) return
      r.writeHead(code, { 'content-type': 'application/json' }).end(corps)
    }
    try {
      // Une page web ouverte dans un navigateur ne peut pas se faire passer pour un outil.
      if (q.headers.origin !== undefined || q.headers.host !== `127.0.0.1:${this.port}`) return repondre(403)
      const qui = this.#trouver(/^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1] ?? '')
      if (qui === undefined) return repondre(401)
      if (q.method !== 'POST') return repondre(405)
      const brut = await lireCorps(q)
      if (brut === null) return repondre(413)
      let corps: unknown
      try {
        corps = JSON.parse(brut)
      } catch {
        return repondre(400)
      }
      const chemin = (q.url ?? '').split('?')[0]!
      if (chemin === '/mcp') return await this.#mcp(qui, corps, r, repondre)
      const outil = /^\/alerte\/([a-z-]{1,30})$/.exec(chemin)?.[1]
      if (outil === undefined) return repondre(404)
      repondre(200, await qui.alerte(outil, corps, parti.signal))
    } catch (e) {
      this.#surErreur(e)
      repondre(500)
    }
  }

  async #mcp(qui: Interlocuteur, corps: unknown, r: http.ServerResponse, repondre: (code: number, corps?: string) => void): Promise<void> {
    const lot = Array.isArray(corps)
    const apres: (() => void)[] = []
    const reponses = (await Promise.all((lot ? corps : [corps]).map((m) => repondreMcp(qui, m as Requete, apres)))).filter((x) => x !== null)
    // Un message n'est noté « lu » que si la réponse est partie.
    if (apres.length > 0) r.on('finish', () => { for (const f of apres) f() })
    if (reponses.length === 0) return repondre(202)
    repondre(200, JSON.stringify(lot ? reponses : reponses[0]))
  }
}

async function repondreMcp(qui: Interlocuteur, m: Requete, apres: (() => void)[]): Promise<object | null> {
  if (typeof m !== 'object' || m === null || typeof m.method !== 'string') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Demande invalide' } }
  if (m.id === undefined || m.id === null) return null // notification : rien à répondre
  const ok = (result: object): object => ({ jsonrpc: '2.0', id: m.id, result })
  switch (m.method) {
    case 'initialize': {
      const voulue = String(m.params?.['protocolVersion'] ?? '')
      return ok({ protocolVersion: VERSIONS_MCP.includes(voulue) ? voulue : VERSIONS_MCP[0], capabilities: { tools: {} }, serverInfo: { name: 'tdeck', version: '2' } })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: qui.outils() })
    case 'tools/call': {
      const x = await qui.appeler(String(m.params?.['name'] ?? ''), m.params?.['arguments'])
      if (x.apresEnvoi !== undefined) apres.push(x.apresEnvoi)
      return ok({ content: [{ type: 'text', text: x.texte }], ...(x.refus ? { isError: true } : {}) })
    }
    default:
      return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Méthode inconnue : ${m.method}` } }
  }
}

function lireCorps(q: http.IncomingMessage): Promise<string | null> {
  return new Promise((ok, non) => {
    const morceaux: Buffer[] = []
    let taille = 0
    q.on('data', (d: Buffer) => {
      taille += d.length
      if (taille <= TAILLE_MAX) morceaux.push(d)
    })
    q.on('end', () => ok(taille > TAILLE_MAX ? null : Buffer.concat(morceaux).toString('utf8')))
    q.on('error', non)
    q.on('aborted', () => non(new Error('Demande coupée')))
  })
}

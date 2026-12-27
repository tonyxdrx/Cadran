import http from 'node:http'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Ecoute } from '../src/principal/ecoute.ts'

let e: Ecoute
let lus = 0
beforeAll(async () => {
  e = await Ecoute.ouvrir((j) => (j === 'bon' ? {
    outils: () => [{ name: 'lire_messages', description: '', inputSchema: {} }],
    appeler: async (nom) => (nom === 'lire_messages' ? { texte: 'un message', apresEnvoi: () => void lus++ } : { texte: 'non', refus: true as const }),
    alerte: async (outil, brut) => JSON.stringify({ outil, brut }),
  } : undefined), () => {})
})
afterAll(() => e.fermer())

const envoyer = (chemin: string, corps: string, entetes: Record<string, string> = {}, method = 'POST'): Promise<{ code: number; corps: string }> => new Promise((ok, non) => {
  const q = http.request({ host: '127.0.0.1', port: e.port, path: chemin, method, headers: { authorization: 'Bearer bon', ...entetes } }, (r) => {
    let t = ''
    r.on('data', (d) => (t += d))
    r.on('end', () => ok({ code: r.statusCode!, corps: t }))
  })
  q.on('error', non)
  q.end(corps)
})
const mcp = async (method: string, params: object = {}) => JSON.parse((await envoyer('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))).corps)

test('sans le bon jeton, depuis une page web ou sous un autre nom : rien', async () => {
  expect((await envoyer('/mcp', '{}', { authorization: 'Bearer faux' })).code).toBe(401)
  expect((await envoyer('/mcp', '{}', { authorization: '' })).code).toBe(401)
  expect((await envoyer('/mcp', '{}', { origin: 'https://exemple.fr' })).code).toBe(403)
  expect((await envoyer('/mcp', '{}', { host: 'exemple.fr' })).code).toBe(403)
  expect((await envoyer('/mcp', '', {}, 'GET')).code).toBe(405)
  expect((await envoyer('/mcp', 'pas du json')).code).toBe(400)
  expect((await envoyer('/ailleurs', '{}')).code).toBe(404)
})
test('outils : liste, appel, refus, méthode inconnue, notification', async () => {
  expect((await mcp('tools/list')).result.tools[0].name).toBe('lire_messages')
  expect((await mcp('tools/call', { name: 'lire_messages' })).result).toEqual({ content: [{ type: 'text', text: 'un message' }] })
  await new Promise((r) => setTimeout(r, 20))
  expect(lus).toBe(1)
  expect((await mcp('tools/call', { name: 'x' })).result.isError).toBe(true)
  expect((await mcp('n/importe')).error.code).toBe(-32601)
  expect((await envoyer('/mcp', '{"jsonrpc":"2.0","method":"notifications/initialized"}')).code).toBe(202)
})
test('alerte', async () => {
  expect(JSON.parse((await envoyer('/alerte/claude', '{"a":1}')).corps)).toEqual({ outil: 'claude', brut: { a: 1 } })
})

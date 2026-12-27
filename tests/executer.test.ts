import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { executer } from '../src/principal/executer.ts'

const node = JSON.stringify(process.execPath)
it('rend le code, la sortie, et s’arrête au délai avec tout ce qui a été lancé', async () => {
  expect(await executer(`${node} -e "console.log('bon é');process.exit(3)"`, tmpdir(), 10_000, null)).toEqual({ code: 3, sortie: 'bon é\n', delaiDepasse: false })
  const debut = Date.now()
  const r = await executer(`echo debut && ${node} -e "setInterval(()=>{},1000)"`, tmpdir(), 700, null)
  expect(r.delaiDepasse).toBe(true)
  expect(r.sortie).toContain('debut')
  expect(Date.now() - debut).toBeLessThan(5000)
  expect((await executer('commande-qui-n-existe-pas', tmpdir(), 5000, null)).code).not.toBe(0)
}, 20_000)
it('un serveur laissé derrière n’empêche pas de finir', async () => {
  const debut = Date.now()
  const r = await executer(`${node} -e "require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}).unref();process.exit(0)"`, tmpdir(), 10_000, null)
  expect(r.code).toBe(0)
  expect(Date.now() - debut).toBeLessThan(5000)
}, 20_000)

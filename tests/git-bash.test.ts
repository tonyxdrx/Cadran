import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { cheminGitBash, gitBashMarche } from '../src/adaptateurs/git-bash.ts'

it('reconnaît un bash qui marche, un bash cassé et un bash absent', async () => {
  const d = mkdtempSync(path.join(tmpdir(), 'bash-'))
  const casse = path.join(d, 'casse')
  writeFileSync(casse, '#!/bin/sh\necho "Directory does not exist; exiting" >&2\nexit 1\n')
  chmodSync(casse, 0o755)
  // Le Git Bash d'un PC Windows peut être cassé (celui de l'utilisateur l'est) : un programme sûr joue le bash qui répond.
  expect(await gitBashMarche(process.execPath, 15_000, ['-e', "console.log('TDECK_OK')"])).toBe(true)
  expect(await gitBashMarche(process.execPath, 15_000, ['-e', "console.log('autre chose')"])).toBe(false)
  if (process.platform !== 'win32') expect(await gitBashMarche('/bin/bash')).toBe(true)
  expect(await gitBashMarche(casse)).toBe(false)
  expect(await gitBashMarche(path.join(d, 'absent'))).toBe(false)
  expect(cheminGitBash({ CLAUDE_CODE_GIT_BASH_PATH: casse })).toBe(casse)
  expect(cheminGitBash({ CLAUDE_CODE_GIT_BASH_PATH: path.join(d, 'absent') })).toBeNull()
  rmSync(d, { recursive: true, force: true })
})

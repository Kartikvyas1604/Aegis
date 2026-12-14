/**
 * Railway supervisor: runs aegis-proxy (public API) and aegis-agent (relay
 * worker) as ONE service. Both are real processes with real restart policy —
 * a crash in either restarts it with backoff while the other keeps serving.
 * The agent reaches the proxy over loopback (same container).
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const PROXY_CWD = 'aegis-proxy'
const AGENT_CWD = 'aegis-agent'

const DATABASE_URL = process.env.DATABASE_URL ?? '/data/aegis.sqlite'
mkdirSync(DATABASE_URL.replace(/\/[^/]*$/, ''), { recursive: true })

const procs = new Map()

function run(name, cwd, args) {
  const start = (attempt) => {
    const child = spawn('npx', ['tsx', ...args], {
      cwd,
      env: {
        ...process.env,
        // The agent talks to the proxy over the same container's loopback.
        PROXY_URL: name === 'agent' ? process.env.PROXY_URL ?? 'http://127.0.0.1:8080' : undefined,
        DATABASE_URL: name === 'proxy' ? DATABASE_URL : undefined,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    procs.set(name, child)
    console.log(`[supervisor] ${name} started (pid ${child.pid}, attempt ${attempt})`)
    child.on('exit', (code, signal) => {
      procs.delete(name)
      const delay = Math.min(1_000 * 2 ** Math.min(attempt, 5), 30_000)
      console.error(`[supervisor] ${name} exited (code=${code} signal=${signal}) — restart in ${delay}ms`)
      setTimeout(() => start(attempt + 1), delay)
    })
  }
  start(0)
}

run('proxy', PROXY_CWD, ['src/index.ts'])
run('agent', AGENT_CWD, ['src/cli.ts', 'bot'])

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const child of procs.values()) child.kill(sig)
    process.exit(0)
  })
}

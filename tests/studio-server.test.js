import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startStudio } from '../src/studio-server.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const name of ['index.html', 'studio.js', 'main.css', 'THREE-LICENSE.txt']) {
    writeFileSync(join(directory, name), '<head></head>')
  }
  const server = await startStudio({ port: 0, directory, dist: directory })
  t.after(() => server.close())
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  const origin = 'http://' + address + ':' + port
  function send(body, headers = {}, path = '/api/spark', method = body ? 'POST' : 'GET') {
    return new Promise((resolve, reject) => {
      const req = request({ host: address, port, path, method,
        headers: { origin, 'content-type': 'application/json', ...headers }
      }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
      })
      req.on('error', reject)
      req.end(typeof body === 'object' ? JSON.stringify(body) : body)
    })
  }
  return { send, directory, port, file: join(directory, 'spark-' + port + '.json') }
}

const start = { action: 'start', runId: null, controlVersion: 0 }

test('static allowlist and runtime marker confined to served HTML', async t => {
  const { send } = await fixture(t)
  for (const path of ['/', '/index.html?preview=1', '/studio.js', '/main.css', '/THREE-LICENSE.txt']) {
    const response = await send(undefined, {}, path)
    assert.equal(response.status, 200)
    if (path === '/' || path.startsWith('/index')) {
      assert.match(response.text, /<meta name="self-os-runtime" content="spark-v1">/)
    }
  }
  for (const path of ['/package.json', '/../src/entry.js', '/.local/spark-5174.json', '/toString']) {
    assert.equal((await send(undefined, {}, path)).status, 404)
  }
})

test('rejects foreign origins, host, non-JSON, excessive or invalid commands', async t => {
  const { send } = await fixture(t)
  assert.equal((await send(undefined, { host: 'evil.local' })).status, 403)
  assert.equal((await send(start, { origin: '' })).status, 403)
  assert.equal((await send(start, { origin: 'http://127.0.0.1:1' })).status, 403)
  assert.equal((await send(start, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send(' '.repeat(5000))).status, 413)
  assert.equal((await send(undefined, {}, '/api/spark', 'OPTIONS')).status, 405)
  for (const body of ['{', 'null', [], { ...start, path: 'x' }, { action: 'start' },
    { ...start, action: 'exec' }, { ...start, runId: 12 }, { ...start, controlVersion: -1 }]) {
    assert.equal((await send(body)).status, 400)
  }
  const response = await send()
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['access-control-allow-origin'], undefined)
  assert.equal(JSON.parse(response.text).status, 'idle')
})

test('concurrent starts conflict, pause uses prior control version, binding is exclusive', async t => {
  const { send, file, port, directory } = await fixture(t)
  const responses = await Promise.all([send(start), send(start)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const { runId, controlVersion } = JSON.parse(responses.find(r => r.status === 200).text)
  const paused = await send({ action: 'pause', runId, controlVersion })
  assert.equal(JSON.parse(paused.text).status, 'paused')
  assert.equal(JSON.parse(readFileSync(file)).status, 'paused')
  await assert.rejects(startStudio({ port, directory }), { code: 'EADDRINUSE' })
})

test('write error is visible without leaking a path', async t => {
  const { send, file, directory } = await fixture(t)
  mkdirSync(file)
  const response = await send(start)
  assert.equal(response.status, 500)
  const failed = JSON.parse(response.text)
  assert.equal(failed.revision, 0)
  assert.equal(failed.controlVersion, 0)
  assert.equal(failed.storageBlocked, true)
  assert.equal((await send(start)).status, 409)
  assert.deepEqual(JSON.parse((await send()).text), failed)
  assert.match(JSON.parse(response.text).error, /写入/)
  assert.ok(!response.text.includes(directory))
})

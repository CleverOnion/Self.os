import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { createRuntime } from './task-runtime.js'

const host = '127.0.0.1'
const root = fileURLToPath(new URL('../', import.meta.url))
const assets = {
  '/index.html': 'text/html',
  '/studio.js': 'text/javascript',
  '/main.css': 'text/css',
  '/THREE-LICENSE.txt': 'text/plain'
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function validCommand(body) {
  return body && Object.keys(body).length === 3 &&
    ['start', 'pause', 'resume', 'cancel'].includes(body.action) &&
    (body.runId === null || (typeof body.runId === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.runId))) &&
    Number.isSafeInteger(body.controlVersion) && body.controlVersion >= 0
}

async function handle(req, res, runtime, dist) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const reject = (status, error) => json(res, status, { error })
  const authority = host + (req.socket.localPort === 80 ? '' : ':' + req.socket.localPort)
  if (req.headers.host !== authority || req.headersDistinct.host?.length !== 1) {
    return reject(403, '主机不匹配。')
  }
  const [path] = req.url.split('?')
  if (path !== '/api/spark') {
    const asset = path === '/' ? '/index.html' : path
    if (!Object.hasOwn(assets, asset)) return reject(404, '未找到资源。')
    if (req.method !== 'GET') return reject(405, '不支持此方法。')
    let content = await readFile(join(dist, asset.slice(1)), 'utf8')
    if (asset === '/index.html') {
      content = content.replace('<head>', '<head><meta name="self-os-runtime" content="spark-v1">')
    }
    res.writeHead(200, { 'Content-Type': assets[asset] + '; charset=utf-8' })
    return res.end(content)
  }

  if (req.method === 'GET') return json(res, 200, runtime.snapshot())
  if (req.method !== 'POST') return reject(405, '不支持此方法。')
  if (req.headers.origin !== 'http://' + authority) return reject(403, '请求来源不匹配。')
  if (req.headersDistinct['content-type']?.length !== 1 ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'])) {
    return reject(415, '仅接受 JSON。')
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024) return reject(413, '请求过大。')
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    return reject(400, '无效 JSON。')
  }
  if (!validCommand(body)) return reject(400, '无效操作参数。')
  const snapshot = runtime.control(body)
  if (!snapshot) return reject(409, '当前状态不允许此操作，请刷新任务状态。')
  return json(res, snapshot.status === 'failed' ? 500 : 200, snapshot)
}

export async function startStudio({
  port = 5174, directory = join(root, '.local'), dist = join(root, 'dist')
} = {}) {
  let runtime
  const server = createServer((req, res) => {
    handle(req, res, runtime, dist).catch(() => {
      if (!res.headersSent) json(res, 500, { error: '本地服务错误。' })
      else res.destroy()
    })
  })
  server.listen({ host, port, exclusive: true })
  await once(server, 'listening')
  const file = join(directory, 'spark-' + server.address().port + '.json')
  runtime = createRuntime({ file })
  return {
    address: () => server.address(),
    close() {
      runtime.close()
      return new Promise(resolve => server.close(resolve))
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--port' ||
      !/^[1-9]\d{0,4}$/.test(args[1]) || Number(args[1]) > 65535)) {
    throw Error('用法：node src/studio-server.js [--port 5174]')
  }
  const studio = await startStudio({ port: args.length ? Number(args[1]) : 5174 })
  console.log('Self.os http://' + host + ':' + studio.address().port)
}

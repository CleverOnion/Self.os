import { BlockList, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'

const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const reserved = new BlockList()
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'
]) {
  const [ip, prefix] = cidr.split('/')
  reserved.addSubnet(ip, Number(prefix), isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}

export function isPublicIp(ip) {
  if (typeof ip !== 'string' || ip.includes('%')) return false
  if (isIP(ip) === 4) return !reserved.check(ip)
  // Only global unicast 2000::/3, excluding special allocations above.
  return isIP(ip) === 6 && globalV6.check(ip, 'ipv6') && !reserved.check(ip, 'ipv6')
}

function policyError() {
  return Object.assign(Error('连接被安全策略拒绝'), { code: 'POLICY' })
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
const unbracket = host => host.replace(/^\[|\]$/g, '')

function checkedUrl(raw, blockedLoopbackPort) {
  if (typeof raw !== 'string' || /[\x00-\x1f\x7f\\@?#]|%(?:2f|5c|00|2e)/i.test(raw)) throw policyError()
  const text = raw.trim()
  const match = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(text)
  if (!match || text.length > 512 || /\/\/|\/\.{1,2}(?:\/|$)/.test(match[2] || '')) throw policyError()
  let url
  try { url = new URL(text) } catch { throw policyError() }
  if (url.username || url.password || url.search || url.hash || url.href.length > 512) throw policyError()
  const host = url.hostname
  if (loopback.has(host)) {
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    if (match[1].toLowerCase().replace(/:\d+$/, '') !== host || port === Number(blockedLoopbackPort)) throw policyError()
  } else {
    const ip = unbracket(host)
    if (url.protocol !== 'https:' || (isIP(ip) && !isPublicIp(ip))) throw policyError()
  }
  return url
}

// Legacy complete endpoints must pass the same policy without acquiring a new path.
export function validateCompleteEndpoint(raw, { blockedLoopbackPort } = {}) {
  return checkedUrl(raw, blockedLoopbackPort).href
}

export function normalizeOpenAiEndpoint(raw, { blockedLoopbackPort } = {}) {
  const url = checkedUrl(raw, blockedLoopbackPort)
  const origin = url.origin
  const path = url.pathname.replace(/\/$/, '')
  url.pathname = path.endsWith('/completions') ? path : (path || '/v1') + '/chat/completions'
  if (url.origin !== origin || url.href.length > 512) throw policyError()
  return url.href
}

async function resolveTarget(host, lookupImpl) {
  if (host === 'localhost') return { address: '127.0.0.1', family: 4 }
  if (isIP(host)) return { address: host, family: isIP(host) }
  const answers = await lookupImpl(host, { all: true, verbatim: true })
  if (!Array.isArray(answers) || !answers.length ||
      answers.some(a => !isPublicIp(a?.address) || isIP(a.address) !== a.family)) throw policyError()
  return { ...answers[0] }
}

async function readResponse(response, limit) {
  const status = response.statusCode ?? response.status ?? (response.ok ? 200 : 502)
  const stream = response.statusCode === undefined ? response.body : response
  function abort() {
    stream?.destroy?.()
    if (stream?.cancel && !stream.locked) stream.cancel().catch(() => {})
  }
  if (status < 200 || status >= 300) {
    abort()
    if (status >= 300 && status < 400) throw Object.assign(policyError(), { message: '禁止重定向', status })
    throw Object.assign(Error('上游返回异常'), { status })
  }
  if (!stream && response.status === undefined && response.json) {
    // Compatibility for injected, already-decoded U0 test doubles only.
    const data = await response.json()
    if (Buffer.byteLength(JSON.stringify(data)) > limit) throw Error('响应体过大')
    return data
  }
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += Buffer.byteLength(chunk)
    if (size > limit) {
      abort()
      throw Error('响应体过大')
    }
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function safePostJson({
  url, headers = {}, body, timeoutMs = 30000, maxResponseBytes = 262144,
  blockedLoopbackPort, lookupImpl, requestImpl, fetchImpl
}) {
  const target = checkedUrl(url, blockedLoopbackPort)
  const hostname = unbracket(target.hostname)
  const payload = JSON.stringify(body)
  const controller = new AbortController()
  const { signal } = controller
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(Error('超时'), { code: 'TIMEOUT' }))
      controller.abort()
    }, timeoutMs)
  })
  async function send() {
    const pinned = (!fetchImpl || lookupImpl) && await resolveTarget(hostname, lookupImpl || lookup)
    signal.throwIfAborted()
    const common = { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers, Host: target.host }, signal }
    if (fetchImpl) {
      const response = await fetchImpl(target.href, { ...common, body: payload, redirect: 'error' })
      return readResponse(response, maxResponseBytes)
    }
    const request = requestImpl || (target.protocol === 'https:' ? https.request : http.request)
    return new Promise((resolve, reject) => {
      const req = request({
        ...common, protocol: target.protocol, hostname, port: target.port || undefined,
        path: target.pathname, agent: false, family: pinned.family,
        servername: isIP(hostname) ? '' : hostname,
        lookup(_host, options, callback) {
          if (options.all) callback(null, [pinned])
          else callback(null, pinned.address, pinned.family)
        }
      }, response => resolve(readResponse(response, maxResponseBytes)))
      req.on('error', reject)
      req.end(payload)
    })
  }
  try { return await Promise.race([send(), timeout]) }
  finally { clearTimeout(timer) }
}
